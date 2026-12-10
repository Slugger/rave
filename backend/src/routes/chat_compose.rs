//! The chat composer (feature `matrix`): formatted text with mentions,
//! replies and threads, and a room's members for @-mentions.
//!
//! - `POST /rooms/{id}/messages` `{body, formatted?, plain?, mentions?,
//!   room_mention?, reply_to?, thread?, also_in_room?}` → `{status:
//!   "queued"}`. With `formatted` (the web app's `org.matrix.custom.html`)
//!   `body` is its plain fallback; with `plain` the text goes as typed;
//!   without either (older web apps) `body` is Markdown. `mentions` are user
//!   IDs (`m.mentions`). `reply_to` answers a message; `thread` (the root's
//!   event ID) puts it in that thread, `reply_to` then being the thread's
//!   latest message (the fallback); `also_in_room` sends it to the room as
//!   well, as a reply to the root.
//! - `GET /rooms/{id}/members` → `{members: [{user_id, name}]}`: joined
//!   members but the user and the bridge bots, by name.

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use matrix_sdk::room::reply::{EnforceThread, Reply};
use matrix_sdk::ruma::events::room::message::{AddMentions, ReplyWithinThread, RoomMessageEventContentWithoutRelation};
use matrix_sdk::ruma::events::Mentions;
use matrix_sdk::ruma::{OwnedEventId, OwnedUserId};
use matrix_sdk::{Room, RoomMemberships};
use matrix_sdk_ui::timeline::{EventTimelineItem, MsgLikeKind, TimelineDetails, TimelineItemContent};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::matrix::rooms::{cap, message_shown, Shown, MAX_BODY};
use crate::matrix::UserClient;

use super::chat::joined;

/// Most users one message mentions.
const MAX_MENTIONS: usize = 100;
/// Most members listed for the mention picker.
const MAX_MEMBERS: usize = 2000;
/// Longest reply preview, in bytes.
const MAX_PREVIEW: usize = 300;

#[derive(Deserialize)]
pub struct SendBody {
    pub body: String,
    /// The composer's HTML; `body` is then its plain-text fallback.
    #[serde(default)]
    pub formatted: Option<String>,
    /// Send `body` as typed (no Markdown).
    #[serde(default)]
    pub plain: bool,
    #[serde(default)]
    pub mentions: Vec<String>,
    #[serde(default)]
    pub room_mention: bool,
    #[serde(default)]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub thread: Option<String>,
    #[serde(default)]
    pub also_in_room: bool,
}

fn event_id(id: &str) -> Result<OwnedEventId, AppError> {
    OwnedEventId::try_from(id).map_err(|_| AppError::BadRequest("bad event id".to_string()))
}

/// The message as typed, without a relation yet.
pub fn content(b: &SendBody) -> Result<RoomMessageEventContentWithoutRelation, AppError> {
    if b.body.len() > MAX_BODY || b.formatted.as_ref().is_some_and(|f| f.len() > MAX_BODY) {
        return Err(AppError::BadRequest("message too long".to_string()));
    }
    if b.mentions.len() > MAX_MENTIONS {
        return Err(AppError::BadRequest("too many mentions".to_string()));
    }
    let users = b
        .mentions
        .iter()
        .map(|u| OwnedUserId::try_from(u.as_str()).map_err(|_| AppError::BadRequest("bad user id".to_string())))
        .collect::<Result<Vec<_>, _>>()?;
    let mut content = match b.formatted.as_deref().filter(|f| !f.trim().is_empty()) {
        Some(html) => RoomMessageEventContentWithoutRelation::text_html(b.body.as_str(), html),
        None if b.plain => RoomMessageEventContentWithoutRelation::text_plain(b.body.as_str()),
        None => RoomMessageEventContentWithoutRelation::text_markdown(b.body.as_str()),
    };
    // Older web apps send Markdown without mentions: leave `m.mentions` out
    // for them, as before.
    if b.formatted.is_some() || b.plain || !users.is_empty() || b.room_mention {
        let mut mentions = Mentions::with_user_ids(users);
        mentions.room = b.room_mention;
        content.mentions = Some(mentions);
    }
    Ok(content)
}

/// The relation a message gets: a reply, a message in a thread, or none.
pub fn reply_for(reply_to: Option<&str>, thread: Option<&str>) -> Result<Option<Reply>, AppError> {
    Ok(match (thread, reply_to) {
        // In a thread: after its latest message (or the root, for the
        // first answer), not as a quote.
        (Some(root), latest) => Some(Reply {
            event_id: event_id(latest.unwrap_or(root))?,
            enforce_thread: EnforceThread::Threaded(ReplyWithinThread::No),
            add_mentions: AddMentions::No,
        }),
        (None, Some(target)) => Some(Reply { event_id: event_id(target)?, enforce_thread: EnforceThread::MaybeThreaded, add_mentions: AddMentions::Yes }),
        (None, None) => None,
    })
}

fn reply_failed(e: impl std::fmt::Display) -> AppError {
    tracing::debug!(error = %e, "Matrix: reply target");
    AppError::NotFound("The message to answer was not found".to_string())
}

/// Send what the composer made, through the SDK's send queue.
pub async fn send_message(c: &UserClient, room: &Room, b: SendBody) -> Result<(), AppError> {
    let content = content(&b)?;
    let t = c.timeline(room.room_id()).await.map_err(AppError::InternalError)?;
    let send = |e: matrix_sdk_ui::timeline::Error| AppError::InternalError(e.to_string());
    match reply_for(b.reply_to.as_deref(), b.thread.as_deref())? {
        None => {
            t.send(content.with_relation(None).into()).await.map_err(send)?;
        }
        Some(reply) => {
            let root = b.thread.as_deref().map(event_id).transpose()?;
            let first = room.make_reply_event(content.clone(), reply).await.map_err(reply_failed)?;
            t.send(first.into()).await.map_err(send)?;
            if let (Some(root), true) = (root, b.also_in_room) {
                let copy = Reply { event_id: root, enforce_thread: EnforceThread::Unthreaded, add_mentions: AddMentions::No };
                let copy = room.make_reply_event(content, copy).await.map_err(reply_failed)?;
                t.send(copy.into()).await.map_err(send)?;
            }
        }
    }
    Ok(())
}

/// How an answered (or thread) message shows in a quote: its kind and text.
pub fn embedded_shown(content: &TimelineItemContent) -> Shown {
    let other = |kind: &'static str| Shown { kind, ..Default::default() };
    let mut shown = match content {
        TimelineItemContent::MsgLike(m) => match &m.kind {
            MsgLikeKind::Message(msg) => {
                let content = serde_json::to_value(msg.msgtype()).unwrap_or_default();
                message_shown(&content).unwrap_or_else(|| other("other"))
            }
            MsgLikeKind::Sticker(_) => other("sticker"),
            MsgLikeKind::Poll(p) => Shown { kind: "poll", body: p.fallback_text(), ..Default::default() },
            MsgLikeKind::Redacted => other("redacted"),
            MsgLikeKind::UnableToDecrypt(_) => other("utd"),
            _ => other("other"),
        },
        _ => other("other"),
    };
    shown.body = shown.body.map(|b| cap(&b, MAX_PREVIEW));
    shown.formatted = None;
    shown
}

/// Whether a thread message's `m.in_reply_to` is only the fallback for
/// clients without threads (not an answer the sender chose).
fn falling_back(ev: &EventTimelineItem) -> bool {
    ev.original_json()
        .and_then(|r| r.get_field::<Value>("content").ok().flatten())
        .is_some_and(|c| c["m.relates_to"]["is_falling_back"] == true)
}

/// A message's `in_reply_to`, `thread_root` and `thread_replies` for the
/// timeline: the answered message as `{event_id, sender, sender_name, kind,
/// body, msgtype, filename}` (sender and text null while not loaded); none
/// for a thread's fallback.
pub async fn relations_json(c: &UserClient, room: &Room, ev: &EventTimelineItem) -> (Value, Value, Value) {
    let TimelineItemContent::MsgLike(m) = ev.content() else { return (Value::Null, Value::Null, Value::Null) };
    let reply = match &m.in_reply_to {
        None => Value::Null,
        Some(_) if m.thread_root.is_some() && falling_back(ev) => Value::Null,
        Some(r) => match &r.event {
            TimelineDetails::Ready(e) => {
                let shown = embedded_shown(&e.content);
                let sender = e.sender.as_str();
                let name = match &e.sender_profile {
                    TimelineDetails::Ready(p) if p.display_name.is_some() => c.meta.contact_name(p.display_name.clone().unwrap_or_default()).await,
                    _ => c.meta.sender_name(room, sender).await,
                };
                json!({
                    "event_id": r.event_id.as_str(),
                    "sender": sender,
                    "sender_name": name,
                    "own": c.meta.is_own(sender),
                    "kind": shown.kind,
                    "body": shown.body,
                    "msgtype": shown.msgtype,
                    "filename": shown.filename,
                })
            }
            _ => json!({ "event_id": r.event_id.as_str(), "sender": null, "sender_name": null, "kind": null, "body": null }),
        },
    };
    let root = m.thread_root.as_ref().map_or(Value::Null, |r| json!(r.as_str()));
    let replies = m.thread_summary.as_ref().map_or(Value::Null, |s| json!(s.num_replies));
    (reply, root, replies)
}

/// Answered messages the timeline has not loaded yet (at most a few, in the
/// background of a timeline request): fetched so the quotes can show them.
pub fn missing_replies<'a>(items: impl IntoIterator<Item = &'a std::sync::Arc<matrix_sdk_ui::timeline::TimelineItem>>) -> Vec<OwnedEventId> {
    let mut out = Vec::new();
    for i in items {
        let Some(ev) = i.as_event() else { continue };
        let TimelineItemContent::MsgLike(m) = ev.content() else { continue };
        if let Some(r) = &m.in_reply_to
            && matches!(r.event, TimelineDetails::Unavailable | TimelineDetails::Error(_))
            && !out.contains(&r.event_id)
        {
            out.push(r.event_id.clone());
        }
    }
    out
}

/// `GET /api/chat/rooms/{id}/members`: who can be mentioned.
pub async fn members(Extension(session): Extension<SessionState>, Path(id): Path<String>) -> Result<Response, AppError> {
    let (c, room) = joined(&session.user_hash, &id).await?;
    let list = room.members(RoomMemberships::JOIN).await.map_err(|e| AppError::InternalError(format!("members: {e}")))?;
    let bots = c.meta.bots_of(&room).await;
    let mut out = Vec::new();
    for m in list.iter().take(MAX_MEMBERS) {
        let uid = m.user_id().as_str();
        if c.meta.is_own(uid) || bots.iter().any(|b| b == uid) {
            continue;
        }
        let name = match m.display_name() {
            Some(n) if !n.trim().is_empty() => c.meta.contact_name(n.to_string()).await,
            _ => uid.to_string(),
        };
        out.push((name, uid.to_string()));
    }
    out.sort_by_key(|(n, _)| n.to_lowercase());
    let members: Vec<Value> = out.into_iter().map(|(name, user_id)| json!({ "user_id": user_id, "name": name })).collect();
    Ok(Json(json!({ "members": members })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(v: Value) -> SendBody {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn formatted_text_with_mentions() {
        let b = body(json!({
            "body": "Hi Bob *now*",
            "formatted": "Hi <a href=\"https://matrix.to/#/@bob:example.com\">Bob</a> <strong>now</strong>",
            "mentions": ["@bob:example.com"],
        }));
        let v = serde_json::to_value(content(&b).unwrap()).unwrap();
        assert_eq!(v["msgtype"], "m.text");
        assert_eq!(v["body"], "Hi Bob *now*");
        assert_eq!(v["format"], "org.matrix.custom.html");
        assert!(v["formatted_body"].as_str().unwrap().contains("<strong>now</strong>"));
        assert_eq!(v["m.mentions"]["user_ids"], json!(["@bob:example.com"]));
    }

    #[test]
    fn plain_and_markdown() {
        let v = serde_json::to_value(content(&body(json!({ "body": "*as typed*", "plain": true }))).unwrap()).unwrap();
        assert_eq!(v["body"], "*as typed*");
        assert!(v.get("formatted_body").is_none());
        assert_eq!(v["m.mentions"], json!({}));
        // Older web apps: Markdown, no m.mentions.
        let v = serde_json::to_value(content(&body(json!({ "body": "**bold**" }))).unwrap()).unwrap();
        assert_eq!(v["formatted_body"], "<strong>bold</strong>");
        assert!(v.get("m.mentions").is_none());
    }

    #[test]
    fn refuses_bad_input() {
        assert!(content(&body(json!({ "body": "x", "mentions": ["not a user"] }))).is_err());
        assert!(content(&body(json!({ "body": "x".repeat(MAX_BODY + 1) }))).is_err());
        assert!(reply_for(Some("nope"), None).is_err());
    }

    #[test]
    fn replies_and_threads() {
        assert!(reply_for(None, None).unwrap().is_none());
        let r = reply_for(Some("$a:example.com"), None).unwrap().unwrap();
        assert_eq!(r.event_id.as_str(), "$a:example.com");
        assert!(matches!(r.enforce_thread, EnforceThread::MaybeThreaded));
        // In a thread: after its latest message, else the root.
        let r = reply_for(Some("$latest:example.com"), Some("$root:example.com")).unwrap().unwrap();
        assert_eq!(r.event_id.as_str(), "$latest:example.com");
        assert!(matches!(r.enforce_thread, EnforceThread::Threaded(ReplyWithinThread::No)));
        let r = reply_for(None, Some("$root:example.com")).unwrap().unwrap();
        assert_eq!(r.event_id.as_str(), "$root:example.com");
    }
}
