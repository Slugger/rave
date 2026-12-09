//! Room summaries for the chat list (`GET /api/chat/rooms`) and its
//! WebSocket updates (`ChatRoomUpdate`): what a room is bridged to, whether
//! it is a group, its last message, and which senders are the user (their own
//! Matrix ID, or the bridge ghost of their own phone when they write there).

use std::collections::{HashMap, HashSet};
use std::hash::Hash;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
use matrix_sdk::latest_events::LatestEventValue;
use matrix_sdk::ruma::api::client::state::get_state_events;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::events::room::member::MembershipState;
use matrix_sdk::ruma::{OwnedRoomId, UserId};
use matrix_sdk::{Client, Room};
use serde_json::{json, Value};

/// State event types that say which network a bridged room is on.
const BRIDGE_STATE_TYPES: [&str; 2] = ["m.bridge", "uk.half-shot.bridge"];
/// What the bridge can do in a room (mautrix bridgev2), passed on as it is.
const FEATURES_STATE_TYPE: &str = "com.beeper.room_features";
/// Longest `body` / `formatted` passed to the browser, in bytes.
pub const MAX_BODY: usize = 64 * 1024;

/// A bridge state event: the network and, if the bridge says, the room type
/// (`dm`, `group_dm`, ...) and its bot.
#[derive(Debug, Clone, PartialEq)]
pub struct BridgeInfo {
    pub network: String,
    pub room_type: Option<String>,
    pub bot: Option<String>,
}

/// What is looked up once per room and run.
#[derive(Debug, Clone, Default)]
struct RoomBridge {
    info: Option<BridgeInfo>,
    features: Option<Value>,
}

/// Parse a bridge state event (`m.bridge`, content `protocol.id`).
pub fn bridge_info(event_json: &str) -> Option<BridgeInfo> {
    let v: Value = serde_json::from_str(event_json).ok()?;
    let t = v["type"].as_str()?;
    if !BRIDGE_STATE_TYPES.contains(&t) {
        return None;
    }
    let c = &v["content"];
    let network = c["protocol"]["id"].as_str().filter(|s| !s.is_empty())?.to_string();
    let s = |k: &str| c[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
    Some(BridgeInfo {
        network,
        room_type: s("com.beeper.room_type.v2").or_else(|| s("com.beeper.room_type")),
        bot: s("bridgebot"),
    })
}

fn features(event_json: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(event_json).ok()?;
    (v["type"] == FEATURES_STATE_TYPE).then(|| v["content"].clone()).filter(|c| c.is_object())
}

/// Whether a room is a group chat: the bridge's room type when it gives one,
/// else not when the room is marked direct, else more than two joined
/// members besides the bridge bots.
pub fn is_group(room_type: Option<&str>, direct: bool, joined: u64, bots_joined: u64) -> bool {
    match room_type {
        Some("dm") => return false,
        Some("group_dm") | Some("group") => return true,
        _ => {}
    }
    !direct && joined.saturating_sub(bots_joined) > 2
}

/// `s` cut to at most `max` bytes on a character boundary.
pub fn cap(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

/// From a message's content: plain `body`, `msgtype` and the HTML
/// `formatted` body (only for `org.matrix.custom.html`, not sanitized here:
/// the browser does that), both capped.
pub fn content_fields(content: &Value) -> (Option<String>, Option<String>, Option<String>) {
    let body = content["body"].as_str().map(|b| cap(b, MAX_BODY));
    let msgtype = content["msgtype"].as_str().map(str::to_string);
    let formatted = match (content["format"].as_str(), content["formatted_body"].as_str()) {
        (Some("org.matrix.custom.html"), Some(f)) => Some(cap(f, MAX_BODY)),
        _ => None,
    };
    (body, msgtype, formatted)
}

/// Per-client room facts shared by the routes and the sync handlers.
pub struct RoomMeta {
    client: Client,
    /// Internal mode: fetch room state from the homeserver when the synced
    /// state has no bridge event (sliding sync does not ask for it).
    fetch_bridge_state: bool,
    /// The configured bridges' bots.
    bots: Vec<String>,
    bridged: Mutex<HashMap<OwnedRoomId, RoomBridge>>,
    /// The bridge ghosts of the user's own network accounts: messages they
    /// send from the phone come from these.
    own_ghosts: Mutex<HashSet<String>>,
}

impl RoomMeta {
    pub fn new(client: Client, fetch_bridge_state: bool, bots: Vec<String>) -> Self {
        Self { client, fetch_bridge_state, bots, bridged: Mutex::new(HashMap::new()), own_ghosts: Mutex::new(HashSet::new()) }
    }

    pub fn set_own_ghosts(&self, ghosts: HashSet<String>) {
        *self.own_ghosts.lock().unwrap() = ghosts;
    }

    /// Whether a sender is the user: their Matrix ID or one of their ghosts.
    pub fn is_own(&self, sender: &str) -> bool {
        self.client.user_id().is_some_and(|u| u.as_str() == sender) || self.own_ghosts.lock().unwrap().contains(sender)
    }

    /// The sender's display name in the room, else their Matrix ID. Members
    /// are loaded lazily: a sender the store does not know yet makes the
    /// room's member list load once.
    pub async fn sender_name(&self, room: &Room, sender: &str) -> String {
        let Ok(id) = <&UserId>::try_from(sender) else { return sender.to_string() };
        let member = match room.get_member_no_sync(id).await {
            Ok(Some(m)) => Some(m),
            _ => room.get_member(id).await.ok().flatten(),
        };
        member.and_then(|m| m.display_name().map(str::to_string)).unwrap_or_else(|| sender.to_string())
    }

    /// The room's bridge state, from the synced state, else (internal mode)
    /// from the homeserver; remembered for the run.
    async fn bridge(&self, room: &Room) -> RoomBridge {
        if let Some(b) = self.bridged.lock().unwrap().get(room.room_id()) {
            return b.clone();
        }
        let mut found = RoomBridge::default();
        let types = BRIDGE_STATE_TYPES.iter().chain(std::iter::once(&FEATURES_STATE_TYPE));
        for t in types {
            for raw in room.get_state_events(StateEventType::from(*t)).await.unwrap_or_default() {
                let json = match &raw {
                    RawAnySyncOrStrippedState::Sync(r) => r.json().get(),
                    RawAnySyncOrStrippedState::Stripped(r) => r.json().get(),
                };
                found.info = found.info.or_else(|| bridge_info(json));
                found.features = found.features.or_else(|| features(json));
            }
        }
        let mut known = found.info.is_some() || !self.fetch_bridge_state;
        if found.info.is_none() && self.fetch_bridge_state {
            match self.client.send(get_state_events::v3::Request::new(room.room_id().to_owned())).await {
                Ok(resp) => {
                    for r in &resp.room_state {
                        found.info = found.info.or_else(|| bridge_info(r.json().get()));
                        found.features = found.features.or_else(|| features(r.json().get()));
                    }
                    known = true;
                }
                Err(e) => tracing::debug!(error = %e, "Matrix: room state for the network"),
            }
        }
        if known {
            self.bridged.lock().unwrap().insert(room.room_id().to_owned(), found.clone());
        }
        found
    }

    /// The network a room is bridged to (`whatsapp`, ...), or `None`.
    pub async fn network(&self, room: &Room) -> Option<String> {
        self.bridge(room).await.info.map(|i| i.network)
    }

    /// The last message as the chat list shows it.
    async fn last(&self, room: &Room) -> Option<Value> {
        let (sender, content, kind) = match room.latest_event() {
            LatestEventValue::Remote(ev) => {
                let v: Value = ev.raw().deserialize_as().unwrap_or_default();
                (v["sender"].as_str()?.to_string(), v["content"].clone(), v["type"].clone())
            }
            LatestEventValue::LocalIsSending(l) | LatestEventValue::LocalCannotBeSent(l) | LatestEventValue::LocalHasBeenSent { value: l, .. } => {
                let (raw, t) = l.content.raw();
                let content: Value = raw.deserialize_as().unwrap_or_default();
                (self.client.user_id()?.to_string(), content, json!(t))
            }
            _ => return None,
        };
        let (body, msgtype, formatted) = content_fields(&content);
        Some(json!({
            "sender": sender,
            "sender_name": self.sender_name(room, &sender).await,
            "own": self.is_own(&sender),
            "body": body,
            "formatted": formatted,
            "msgtype": msgtype,
            "type": kind,
        }))
    }

    /// The room as `/api/chat/rooms` and `ChatRoomUpdate` give it.
    pub async fn summary(&self, room: &Room) -> Value {
        let bridge = self.bridge(room).await;
        let direct = room.is_direct().await.unwrap_or(false);
        let mut bots: Vec<&str> = self.bots.iter().map(String::as_str).collect();
        if let Some(b) = bridge.info.as_ref().and_then(|i| i.bot.as_deref())
            && !bots.contains(&b)
        {
            bots.push(b);
        }
        let mut bots_joined = 0;
        let mut bot_known = false;
        for b in bots {
            let Ok(id) = <&UserId>::try_from(b) else { continue };
            if let Ok(Some(m)) = room.get_member_no_sync(id).await {
                bot_known = true;
                if *m.membership() == MembershipState::Join {
                    bots_joined += 1;
                }
            }
        }
        // Members are loaded lazily: a bridged room whose bot is not known
        // here has it joined all the same.
        if !bot_known && bridge.info.is_some() {
            bots_joined = 1;
        }
        let room_type = bridge.info.as_ref().and_then(|i| i.room_type.as_deref());
        json!({
            "id": room.room_id().as_str(),
            "name": room.cached_display_name().map(|n| n.to_string()),
            "encrypted": room.latest_encryption_state().await.map(|s| s.is_encrypted()).unwrap_or(false),
            "direct": direct,
            "is_group": is_group(room_type, direct, room.joined_members_count(), bots_joined),
            // The bridged network (`whatsapp`, `signal`, ...), null for Matrix.
            "network": bridge.info.as_ref().map(|i| i.network.as_str()),
            "unread": room.num_unread_messages(),
            "notifications": room.num_unread_notifications(),
            "ts": room.latest_event_timestamp().map(|t| u64::from(t.0)),
            "last": self.last(room).await,
            "avatar": Value::Null,
            "features": bridge.features,
        })
    }
}

/// At most one emission per key and `gap`: keys marked meanwhile wait until
/// their gap has passed (trailing edge, so the last change is never lost).
pub struct Throttle<K> {
    gap: Duration,
    dirty: HashSet<K>,
    last: HashMap<K, Instant>,
}

impl<K: Hash + Eq + Clone> Throttle<K> {
    pub fn new(gap: Duration) -> Self {
        Self { gap, dirty: HashSet::new(), last: HashMap::new() }
    }

    pub fn mark(&mut self, key: K) {
        self.dirty.insert(key);
    }

    /// The keys to emit now; they count as emitted at `now`.
    pub fn due(&mut self, now: Instant) -> Vec<K> {
        let ready: Vec<K> = self
            .dirty
            .iter()
            .filter(|k| self.last.get(*k).is_none_or(|t| now.saturating_duration_since(*t) >= self.gap))
            .cloned()
            .collect();
        for k in &ready {
            self.dirty.remove(k);
            self.last.insert(k.clone(), now);
        }
        ready
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_state_events() {
        let ev = r#"{"type":"m.bridge","state_key":"net.example://whatsapp/1","content":{"bridgebot":"@whatsappbot:chat.example.com","protocol":{"id":"whatsapp","displayname":"WhatsApp"},"com.beeper.room_type":"dm"}}"#;
        assert_eq!(
            bridge_info(ev),
            Some(BridgeInfo { network: "whatsapp".into(), room_type: Some("dm".into()), bot: Some("@whatsappbot:chat.example.com".into()) })
        );
        let v2 = r#"{"type":"m.bridge","content":{"protocol":{"id":"signal"},"com.beeper.room_type":"dm","com.beeper.room_type.v2":"group_dm"}}"#;
        assert_eq!(bridge_info(v2).unwrap().room_type.as_deref(), Some("group_dm"));
        let old = r#"{"type":"uk.half-shot.bridge","content":{"protocol":{"id":"signal"}}}"#;
        assert_eq!(bridge_info(old).map(|i| i.network).as_deref(), Some("signal"));
        assert_eq!(bridge_info(r#"{"type":"m.room.name","content":{"protocol":{"id":"x"}}}"#), None);
        assert_eq!(bridge_info(r#"{"type":"m.bridge","content":{}}"#), None);
        assert_eq!(bridge_info("nope"), None);
        let f = r#"{"type":"com.beeper.room_features","content":{"reply":2,"edit":2}}"#;
        assert_eq!(features(f), Some(json!({"reply": 2, "edit": 2})));
        assert_eq!(features(r#"{"type":"m.bridge","content":{"reply":2}}"#), None);
    }

    #[test]
    fn group_or_not() {
        // The bridge's room type wins.
        assert!(!is_group(Some("dm"), false, 5, 1));
        assert!(is_group(Some("group_dm"), true, 2, 0));
        // A room marked direct is not a group, even with the user's own
        // ghost and the bot joined.
        assert!(!is_group(None, true, 4, 1));
        // Otherwise: more than two members besides the bots.
        assert!(!is_group(None, false, 3, 1));
        assert!(is_group(None, false, 4, 1));
        assert!(is_group(None, false, 3, 0));
        assert!(!is_group(Some("default"), false, 2, 0));
        assert!(!is_group(None, false, 0, 1));
    }

    #[test]
    fn bodies_are_capped_and_html_only_when_html() {
        let c = json!({"msgtype": "m.text", "body": "hi *you*", "format": "org.matrix.custom.html", "formatted_body": "hi <em>you</em>"});
        assert_eq!(content_fields(&c), (Some("hi *you*".into()), Some("m.text".into()), Some("hi <em>you</em>".into())));
        let other = json!({"msgtype": "m.text", "body": "x", "format": "text/x-other", "formatted_body": "<b>x</b>"});
        assert_eq!(content_fields(&other).2, None);
        let long = "å".repeat(MAX_BODY);
        let (b, _, _) = content_fields(&json!({"body": long}));
        let b = b.unwrap();
        assert!(b.len() <= MAX_BODY && b.len() > MAX_BODY - 2);
        assert!(b.chars().all(|c| c == 'å'));
    }

    #[test]
    fn throttle_one_per_gap_and_never_drops_the_last() {
        let gap = Duration::from_secs(1);
        let mut t = Throttle::new(gap);
        let t0 = Instant::now();
        t.mark("a");
        t.mark("b");
        let mut first = t.due(t0);
        first.sort();
        assert_eq!(first, vec!["a", "b"]);
        assert!(t.due(t0).is_empty());
        // Marked again within the gap: held, then sent once.
        t.mark("a");
        t.mark("a");
        assert!(t.due(t0 + Duration::from_millis(500)).is_empty());
        assert_eq!(t.due(t0 + gap), vec!["a"]);
        assert!(t.due(t0 + gap * 3).is_empty());
        // After a quiet spell a change goes out at once.
        t.mark("b");
        assert_eq!(t.due(t0 + gap * 3), vec!["b"]);
    }
}
