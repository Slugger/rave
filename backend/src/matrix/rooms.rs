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
/// Back-pagination for a room's last message (see `RoomMeta::last`): events
/// per page, pages, how long in all, how many rooms at once, and how soon a
/// room that showed nothing is tried again.
const LAST_PAGE: u16 = 30;
const LAST_PAGES: usize = 3;
const LAST_PAGINATION_TIMEOUT: Duration = Duration::from_secs(8);
const LAST_PARALLEL: usize = 4;
const LAST_RETRY: Duration = Duration::from_secs(600);

/// A showable event: its sender and type, what it shows as, and when it was
/// sent (`origin_server_ts`, ms).
type Found = (((String, Value), Shown), u64);
type PaginatedSlot = std::sync::Arc<tokio::sync::Mutex<Option<(Instant, Option<Found>)>>>;

/// A loaded event as [`Found`], or `None` if it shows nothing.
fn found(ev: &matrix_sdk::deserialized_responses::TimelineEvent) -> Option<Found> {
    let v: Value = ev.raw().deserialize_as().ok()?;
    let shown = event_shown(&v, ev.kind.is_utd())?;
    let ts = v["origin_server_ts"].as_u64()?;
    Some((((v["sender"].as_str()?.to_string(), v["type"].clone()), shown), ts))
}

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

/// The network id Rave uses (the bridges' own ids in the stack, `slack`,
/// `facebook`, ...) for a room's `m.bridge` protocol id: the Go rewrites of
/// some mautrix bridges mark their rooms `slackgo`, `facebookgo` and so on.
pub fn canonical_network(protocol: &str) -> &str {
    match protocol {
        "slackgo" => "slack",
        "facebookgo" => "facebook",
        "instagramgo" => "instagram",
        "discordgo" => "discord",
        "telegramgo" => "telegram",
        "twittergo" => "twitter",
        "linkedingo" => "linkedin",
        other => other,
    }
}

/// Parse a bridge state event (`m.bridge`, content `protocol.id`).
pub fn bridge_info(event_json: &str) -> Option<BridgeInfo> {
    let v: Value = serde_json::from_str(event_json).ok()?;
    let t = v["type"].as_str()?;
    if !BRIDGE_STATE_TYPES.contains(&t) {
        return None;
    }
    let c = &v["content"];
    let network = canonical_network(c["protocol"]["id"].as_str().filter(|s| !s.is_empty())?).to_string();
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
/// else not when the room is marked direct, else when it has a name of its
/// own (a Matrix room with an `m.room.name`; the member count can be unknown
/// before members are loaded) or more than two joined members besides the
/// bridge bots.
pub fn is_group(room_type: Option<&str>, direct: bool, named: bool, joined: u64, bots_joined: u64) -> bool {
    match room_type {
        Some("dm") => return false,
        Some("group_dm") | Some("group") => return true,
        _ => {}
    }
    !direct && (named || joined.saturating_sub(bots_joined) > 2)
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

/// Message types that carry a file.
pub const MEDIA_TYPES: [&str; 4] = ["m.image", "m.file", "m.video", "m.audio"];
/// Longest file name passed to the browser, in bytes.
const MAX_FILENAME: usize = 1024;

/// What an event shows as in the chat list and the timeline. `kind`:
/// `message` (text, notice, emote, location: `body`), `media` (`msgtype`
/// m.image/m.file/m.video/m.audio, `filename`, `body` the caption or null),
/// `sticker`, `poll`, `call` or `utd` (an `m.room.encrypted` event that
/// could not be decrypted).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Shown {
    pub kind: &'static str,
    pub body: Option<String>,
    pub formatted: Option<String>,
    pub msgtype: Option<String>,
    pub filename: Option<String>,
}

impl Shown {
    fn kind(kind: &'static str, body: Option<String>) -> Self {
        Self { kind, body, ..Default::default() }
    }

    /// `{kind, body, formatted, msgtype, filename}`.
    pub fn to_json(&self) -> Value {
        json!({
            "kind": self.kind,
            "body": self.body,
            "formatted": self.formatted,
            "msgtype": self.msgtype,
            "filename": self.filename,
        })
    }
}

/// An `m.room.message` content as shown; `None` without a `msgtype` (a
/// redacted message) and for verification requests.
pub fn message_shown(content: &Value) -> Option<Shown> {
    let msgtype = content["msgtype"].as_str().filter(|t| !t.is_empty())?;
    if msgtype == "m.key.verification.request" {
        return None;
    }
    let (body, _, formatted) = content_fields(content);
    if MEDIA_TYPES.contains(&msgtype) {
        // With a separate `filename`, a different `body` is a caption;
        // without one, `body` is the file name.
        let filename = content["filename"].as_str().filter(|f| !f.is_empty()).map(|f| cap(f, MAX_FILENAME));
        let (filename, caption, formatted) = match filename {
            Some(f) if body.as_deref().is_some_and(|b| !b.is_empty() && b != f) => (Some(f), body, formatted),
            Some(f) => (Some(f), None, None),
            None => (body.filter(|b| !b.is_empty()).map(|b| cap(&b, MAX_FILENAME)), None, None),
        };
        return Some(Shown { kind: "media", body: caption, formatted, msgtype: Some(msgtype.to_string()), filename });
    }
    Some(Shown { kind: "message", body: Some(body.unwrap_or_default()), formatted, msgtype: Some(msgtype.to_string()), filename: None })
}

/// A timeline event (`{type, content, ...}`) as shown, or `None` for one
/// with nothing to show: reactions, member and other state, redactions,
/// redacted messages, edits (the edited message keeps its place), and an
/// `m.room.encrypted` event unless `utd` says it could not be decrypted.
pub fn event_shown(event: &Value, utd: bool) -> Option<Shown> {
    let content = &event["content"];
    let text = |v: &Value| v.as_str().filter(|b| !b.is_empty()).map(|b| cap(b, MAX_BODY));
    match event["type"].as_str()? {
        "m.room.message" if content["m.relates_to"]["rel_type"] == "m.replace" => None,
        "m.room.message" => message_shown(content),
        "m.sticker" => Some(Shown::kind("sticker", text(&content["body"]))),
        "m.poll.start" | "org.matrix.msc3381.poll.start" => {
            let q = &content["org.matrix.msc3381.poll.start"]["question"];
            let question = text(&q["org.matrix.msc1767.text"]).or_else(|| text(&q["body"])).or_else(|| text(&content["org.matrix.msc1767.text"]));
            Some(Shown::kind("poll", question))
        }
        "m.call.invite" | "m.rtc.notification" | "org.matrix.msc4075.rtc.notification" | "m.call.notify" | "org.matrix.msc4075.call.notify" => {
            Some(Shown::kind("call", None))
        }
        "m.room.encrypted" if utd => Some(Shown::kind("utd", None)),
        _ => None,
    }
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
    /// Global display names of senders whose room membership has none (a
    /// bridge ghost that joined before the bridge named it), for the run.
    profiles: Mutex<HashMap<String, Option<String>>>,
    /// The user's contacts, for names that are phone numbers.
    names: Option<std::sync::Arc<super::names::ContactNames>>,
    /// An external account: its homeserver's name (shown with its rooms).
    external: Option<String>,
    /// Rooms paged back for their last message: when, and what was found.
    paginated: Mutex<HashMap<OwnedRoomId, PaginatedSlot>>,
    /// How many rooms page back at once.
    paginating: tokio::sync::Semaphore,
}

impl RoomMeta {
    pub fn new(client: Client, fetch_bridge_state: bool, bots: Vec<String>, names: Option<std::sync::Arc<super::names::ContactNames>>) -> Self {
        Self {
            client,
            fetch_bridge_state,
            bots,
            bridged: Mutex::new(HashMap::new()),
            own_ghosts: Mutex::new(HashSet::new()),
            profiles: Mutex::new(HashMap::new()),
            names,
            external: None,
            paginated: Mutex::new(HashMap::new()),
            paginating: tokio::sync::Semaphore::new(LAST_PARALLEL),
        }
    }

    /// The rooms of an external account on `server`: network `matrix` unless
    /// bridged, and the account and server in each summary.
    pub fn external(mut self, server: String) -> Self {
        self.external = Some(server);
        self
    }

    /// A person's or room's name, or the user's contact name for it when it
    /// is a phone number (see [`super::names`]). WhatsApp's " (WA)" suffix
    /// goes: ghosts named before the stack dropped it keep it until the
    /// bridge syncs them again.
    pub async fn contact_name(&self, name: String) -> String {
        let name = match name.strip_suffix(" (WA)") {
            Some(n) if !n.trim().is_empty() => n.to_string(),
            _ => name,
        };
        match &self.names {
            Some(n) => n.resolve(name).await,
            None => name,
        }
    }

    /// The room's name as the chat list shows it.
    pub async fn room_name(&self, room: &Room) -> Option<String> {
        let name = room.cached_display_name()?.to_string();
        Some(self.contact_name(name).await)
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
        let name = match member.and_then(|m| m.display_name().map(str::to_string)) {
            Some(n) => n,
            None => self.profile_name(id).await.unwrap_or_else(|| sender.to_string()),
        };
        self.contact_name(name).await
    }

    /// The sender's global display name, asked once per run: a bridge ghost
    /// can join a room before the bridge sets its name, and the homeserver
    /// need not copy the later name into the room.
    async fn profile_name(&self, id: &UserId) -> Option<String> {
        if let Some(known) = self.profiles.lock().unwrap().get(id.as_str()) {
            return known.clone();
        }
        let name = match self.client.account().fetch_user_profile_of(id).await {
            Ok(p) => p.get("displayname").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(str::to_string),
            Err(_) => return None,
        };
        self.profiles.lock().unwrap().insert(id.as_str().to_string(), name.clone());
        name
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

    /// The bridge's `com.beeper.room_features` content for a room, or `None`.
    pub async fn features(&self, room: &Room) -> Option<Value> {
        self.bridge(room).await.features
    }

    /// The network a room is bridged to (`whatsapp`, ...); `matrix` for a
    /// plain room of an external account, else `None`.
    pub async fn network(&self, room: &Room) -> Option<String> {
        let bridged = self.bridge(room).await.info.map(|i| i.network);
        bridged.or_else(|| self.external.as_ref().map(|_| "matrix".to_string()))
    }

    /// The last event the chat list can show (see [`event_shown`]) and when
    /// it was sent: the SDK's latest event when it is one, else the newest
    /// such event in the room's loaded events (the SDK's choice can be the
    /// user's own join), else one found by a short back-pagination. The time
    /// is the event's `origin_server_ts` (for bridged history the time on the
    /// network), never that of state events after it; `None` for a room with
    /// no message, which goes to the end of the list without a time.
    async fn last(&self, room: &Room) -> Option<(Value, u64)> {
        let latest = match room.latest_event() {
            LatestEventValue::Remote(ev) => {
                let v: Value = ev.raw().deserialize_as().unwrap_or_default();
                let shown = event_shown(&v, ev.kind.is_utd());
                let ts = v["origin_server_ts"].as_u64();
                v["sender"].as_str().map(|s| (s.to_string(), v["type"].clone())).zip(shown).zip(ts)
            }
            LatestEventValue::LocalIsSending(l) | LatestEventValue::LocalCannotBeSent(l) | LatestEventValue::LocalHasBeenSent { value: l, .. } => {
                let (raw, t) = l.content.raw();
                let content: Value = raw.deserialize_as().unwrap_or_default();
                let shown = event_shown(&json!({ "type": t, "content": content }), false);
                self.client.user_id().map(|u| (u.to_string(), json!(t))).zip(shown).zip(Some(u64::from(l.timestamp.0)))
            }
            _ => None,
        };
        let (((sender, etype), shown), ts) = match latest {
            Some(l) => l,
            None => match self.last_loaded(room).await {
                Some(l) => l,
                None => self.last_paginated(room).await?,
            },
        };
        let mut v = shown.to_json();
        v["sender_name"] = json!(self.sender_name(room, &sender).await);
        v["own"] = json!(self.is_own(&sender));
        v["type"] = etype;
        v["sender"] = json!(sender);
        Some((v, ts))
    }

    /// The newest showable event among the room's events in memory.
    async fn last_loaded(&self, room: &Room) -> Option<Found> {
        let (cache, _handles) = self.client.event_cache()?.room(room.room_id()).await.ok()?;
        cache.rfind_map_event_in_memory_by(found).await.ok().flatten()
    }

    /// A room whose loaded events show nothing (the room list syncs only its
    /// last event, often a bridge's state change after the history it
    /// copied): page back a little, at most [`LAST_PAGES`] pages of
    /// [`LAST_PAGE`] events, a few rooms at a time. What it finds is kept
    /// (the event cache may drop loaded events again); a room where nothing
    /// was found is tried again after [`LAST_RETRY`]. A second caller for the
    /// same room waits for the first, so no summary goes out without it.
    async fn last_paginated(&self, room: &Room) -> Option<Found> {
        let slot = self.paginated.lock().unwrap().entry(room.room_id().to_owned()).or_default().clone();
        let mut slot = slot.lock().await;
        match &*slot {
            Some((_, Some(f))) => return Some(f.clone()),
            Some((t, None)) if t.elapsed() < LAST_RETRY => return None,
            _ => {}
        }
        let f = self.paginate_for_last(room).await;
        *slot = Some((Instant::now(), f.clone()));
        f
    }

    async fn paginate_for_last(&self, room: &Room) -> Option<Found> {
        let _permit = self.paginating.acquire().await.ok()?;
        let (cache, _handles) = self.client.event_cache()?.room(room.room_id()).await.ok()?;
        let pagination = cache.pagination();
        let pages = async {
            for _ in 0..LAST_PAGES {
                let outcome = match pagination.run_backwards_once(LAST_PAGE).await {
                    Ok(o) => o,
                    Err(e) => {
                        tracing::debug!(error = %e, "Matrix: back-pagination for the last message");
                        return None;
                    }
                };
                // Newest first.
                if let Some(f) = outcome.events.iter().find_map(found) {
                    return Some(f);
                }
                if outcome.reached_start {
                    return None;
                }
            }
            None
        };
        tokio::time::timeout(LAST_PAGINATION_TIMEOUT, pages).await.ok().flatten()
    }

    /// The bridge bots that may be in a room: the configured ones and the
    /// room's own bridge's.
    pub async fn bots_of(&self, room: &Room) -> Vec<String> {
        let mut bots = self.bots.clone();
        if let Some(b) = self.bridge(room).await.info.and_then(|i| i.bot)
            && !bots.contains(&b)
        {
            bots.push(b);
        }
        bots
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
        let (last, ts) = self.last(room).await.unzip();
        json!({
            "id": room.room_id().as_str(),
            "name": self.room_name(room).await,
            "encrypted": room.latest_encryption_state().await.map(|s| s.is_encrypted()).unwrap_or(false),
            "direct": direct,
            "is_group": is_group(room_type, direct, room.name().is_some_and(|n| !n.is_empty()), room.joined_members_count(), bots_joined),
            // The bridged network (`whatsapp`, `signal`, ...); `matrix` for an
            // external account's own rooms, null for the internal account's.
            "network": bridge.info.as_ref().map(|i| i.network.as_str()).or(self.external.as_ref().map(|_| "matrix")),
            "account": if self.external.is_some() { "external" } else { "main" },
            "homeserver": self.external,
            "unread": room.num_unread_messages(),
            "notifications": room.num_unread_notifications(),
            // Muted in Matrix (push rules), or tagged low priority: left out
            // of the Chat icon's count (`crate::unread_badge::chat_room_counts`).
            "muted": matches!(room.user_defined_notification_mode().await, Some(matrix_sdk::notification_settings::RoomNotificationMode::Mute)),
            "low_priority": room.is_low_priority(),
            // When the last message was sent (see `last`); null without one.
            "ts": ts,
            "last": last,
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
        let slack = r#"{"type":"m.bridge","content":{"protocol":{"id":"slackgo","displayname":"Slack"}}}"#;
        assert_eq!(bridge_info(slack).map(|i| i.network).as_deref(), Some("slack"));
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
        assert!(!is_group(Some("dm"), false, false, 5, 1));
        assert!(is_group(Some("group_dm"), true, false, 2, 0));
        // A room marked direct is not a group, even with the user's own
        // ghost and the bot joined.
        assert!(!is_group(None, true, false, 4, 1));
        // Otherwise: more than two members besides the bots.
        assert!(!is_group(None, false, false, 3, 1));
        assert!(is_group(None, false, false, 4, 1));
        assert!(is_group(None, false, false, 3, 0));
        assert!(!is_group(Some("default"), false, false, 2, 0));
        assert!(!is_group(None, false, false, 0, 1));
        // A named Matrix room is a group even before its members are counted.
        assert!(is_group(None, false, true, 0, 0));
        assert!(!is_group(None, true, true, 2, 0));
        assert!(!is_group(Some("dm"), false, true, 2, 1));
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
    fn what_events_show_as() {
        let ev = |t: &str, c: Value| json!({"type": t, "sender": "@bob:chat.example.com", "content": c});
        let text = event_shown(&ev("m.room.message", json!({"msgtype": "m.text", "body": "hi"})), false).unwrap();
        assert_eq!((text.kind, text.body.as_deref()), ("message", Some("hi")));
        // Media: the file name, and a caption only when it differs from it.
        let photo = event_shown(&ev("m.room.message", json!({"msgtype": "m.image", "body": "IMG_1.jpg", "url": "mxc://x/y"})), false).unwrap();
        assert_eq!(photo, Shown { kind: "media", body: None, formatted: None, msgtype: Some("m.image".into()), filename: Some("IMG_1.jpg".into()) });
        let captioned = event_shown(&ev("m.room.message", json!({"msgtype": "m.file", "body": "the report", "filename": "report.pdf"})), false).unwrap();
        assert_eq!((captioned.body.as_deref(), captioned.filename.as_deref()), (Some("the report"), Some("report.pdf")));
        let same = message_shown(&json!({"msgtype": "m.video", "body": "v.mp4", "filename": "v.mp4"})).unwrap();
        assert_eq!((same.body, same.filename.as_deref()), (None, Some("v.mp4")));
        let sticker = event_shown(&ev("m.sticker", json!({"body": "thumbs up", "url": "mxc://x/z"})), false).unwrap();
        assert_eq!((sticker.kind, sticker.body.as_deref()), ("sticker", Some("thumbs up")));
        assert_eq!(event_shown(&ev("m.call.invite", json!({})), false).unwrap().kind, "call");
        let poll = json!({"org.matrix.msc3381.poll.start": {"question": {"org.matrix.msc1767.text": "Lunch?"}}});
        assert_eq!(event_shown(&ev("org.matrix.msc3381.poll.start", poll), false).unwrap().body.as_deref(), Some("Lunch?"));
        // Only an encrypted event that failed counts as unreadable.
        assert_eq!(event_shown(&ev("m.room.encrypted", json!({"algorithm": "m.megolm.v1.aes-sha2"})), true).unwrap().kind, "utd");
        assert_eq!(event_shown(&ev("m.room.encrypted", json!({})), false), None);
        // Nothing to show: reactions, state, redactions, redacted messages, edits.
        let edit = json!({"msgtype": "m.text", "body": "* hi", "m.new_content": {"msgtype": "m.text", "body": "hi"}, "m.relates_to": {"rel_type": "m.replace", "event_id": "$e"}});
        for (t, c) in [
            ("m.reaction", json!({"m.relates_to": {"rel_type": "m.annotation", "event_id": "$e", "key": "+1"}})),
            ("m.room.member", json!({"membership": "join"})),
            ("m.room.redaction", json!({"redacts": "$e"})),
            ("m.room.message", json!({})),
            ("m.room.message", edit),
            ("m.room.message", json!({"msgtype": "m.key.verification.request", "body": "x"})),
            ("m.receipt", json!({})),
        ] {
            assert_eq!(event_shown(&ev(t, c), false), None, "{t}");
        }
        assert_eq!(event_shown(&json!({"content": {"body": "x"}}), false), None);
    }

    #[test]
    fn last_message_time_is_its_own() {
        use matrix_sdk::deserialized_responses::TimelineEvent;
        use matrix_sdk::ruma::serde::Raw;
        let ev = |v: Value| TimelineEvent::from_plaintext(Raw::from_json(serde_json::value::to_raw_value(&v).unwrap()));
        // History a bridge copied keeps the time it was sent on the network.
        let old = ev(json!({"type": "m.room.message", "event_id": "$m", "sender": "@whatsapp_1:chat.example.com", "origin_server_ts": 1_600_000_000_000u64, "content": {"msgtype": "m.text", "body": "hi"}}));
        let (((sender, etype), shown), ts) = found(&old).unwrap();
        assert_eq!((sender.as_str(), etype, shown.body.as_deref(), ts), ("@whatsapp_1:chat.example.com", json!("m.room.message"), Some("hi"), 1_600_000_000_000));
        // Joins, bridge setup and other state give no time.
        let join = ev(json!({"type": "m.room.member", "event_id": "$j", "state_key": "@anna:chat.example.com", "sender": "@anna:chat.example.com", "origin_server_ts": 1_700_000_000_000u64, "content": {"membership": "join"}}));
        assert!(found(&join).is_none());
        let bridge = ev(json!({"type": "m.bridge", "event_id": "$b", "state_key": "x", "sender": "@whatsappbot:chat.example.com", "origin_server_ts": 1_700_000_000_000u64, "content": {"protocol": {"id": "whatsapp"}}}));
        assert!(found(&bridge).is_none());
        // Without a time the event is not used for the list.
        let no_ts = ev(json!({"type": "m.room.message", "event_id": "$n", "sender": "@bob:chat.example.com", "content": {"msgtype": "m.text", "body": "x"}}));
        assert!(found(&no_ts).is_none());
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
