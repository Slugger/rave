//! Matrix chat routes (feature `matrix`, spike): `/api/chat/*`. See
//! [`crate::matrix`].
//!
//! Contract (the web app codes against it):
//!
//! - `GET /state` → `{mode: "internal"|"external", server_name, connected,
//!   user_id, bridges_available}`.
//! - `GET /rooms` → `{rooms: [Room], invites}`, newest first. `Room` =
//!   `{id, name, encrypted, direct, is_group, network (null for plain
//!   Matrix), unread, notifications, ts, last, avatar (null for now),
//!   features (the bridge's `com.beeper.room_features` content or null)}`;
//!   `last` = `{sender, sender_name, own, kind, body, formatted, msgtype,
//!   filename, type}` for the newest event with something to show (kinds as
//!   in the timeline: `message`, `media`, `sticker`, `poll`, `call`, `utd`;
//!   not reactions, state or redactions), or null. `is_group`: the
//!   bridge's room type, else not when direct, else more than two joined
//!   members besides bridge bots.
//! - `GET /rooms/{id}/timeline?back=N` (older events loaded until there
//!   are at least N messages or the room's start; a total, not a step) →
//!   `{messages: [{event_id, sender, sender_name, own, ts, body, formatted,
//!   msgtype, filename, kind}], utd, prev_available}`, oldest first. `kind`:
//!   `message` (`body` the text), `media` (`msgtype` m.image/m.file/m.video/
//!   m.audio, `filename`, `body` the caption or null), `sticker`, `poll`
//!   (`body` the question or null), `call`, `redacted`, `other` (not shown
//!   yet) or `utd:…` (could not be decrypted; the only kind that means so).
//!   `formatted` HTML (`org.matrix.custom.html`, unsanitized: the browser
//!   sanitizes) or null; `body` and `formatted` capped at 64 KiB. `media`
//!   for media and stickers (else null): `{msgtype (m.image/m.video/m.audio/
//!   m.file/m.sticker), mimetype, size, width, height, duration (ms), mxc,
//!   encrypted, thumbnail: {mimetype, width, height} | null}`; the bytes come
//!   from `GET /rooms/{id}/media/{event_id}` (`?thumbnail=1`, `?download=1`),
//!   never the file's key.
//! - `POST /rooms/{id}/attachments` (multipart: `file`, optional `caption`,
//!   `width`, `height`, `duration` (ms), `thumbnail` + `thumbnail_width` +
//!   `thumbnail_height`) → `{status: "sent"}` once uploaded and sent; 413
//!   `CHAT_FILE_TOO_LARGE` / 415 `CHAT_FILE_NOT_ALLOWED` when the room's
//!   network (`features.file`) or the homeserver does not take it.
//!   `sender_name` falls back to the Matrix ID. `own`: sent by the user, here
//!   or from their phone through a bridge (double puppeting, else the ghost
//!   of their own network account).
//! - `POST /rooms/{id}/messages` `{body}` (Markdown) → `{status: "queued"}`.
//! - `POST /rooms/{id}/read` `{event_id}` → `{status: "ok"}`: read receipt
//!   and read marker up to that event.
//! - `POST /viewing` `{room, open}` → `{status: "ok"}`: a window shows the
//!   room in front (repeated at least every minute) or stopped; no push for
//!   its messages while it does.
//! - Unknown or not joined room → 404 `NOT_FOUND`; a malformed room ID → 400.
//! - `GET /bridges/{id}/login` → while running `{login_id, step}`; for 10
//!   minutes after it ended `{login_id, finished: {result: "complete" |
//!   "error" | "cancelled", step (the last step, or `{type: "error",
//!   errcode, error}`), at (ms)}}`; 404 when there was none.
//! - WebSocket: `ChatMessage {room, room_name, sender, sender_name, own,
//!   network, body, formatted, msgtype, kind, filename, event_id, ts}` for
//!   new messages (`kind`: `message`, `media`, `edit` or `other`);
//!   `ChatRoomUpdate {room: Room}` when what the list shows of a room changed
//!   (at most one per room and second); `ChatBridgeLogin {bridge, login_id,
//!   step}`.

use axum::extract::{Path, Query};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use matrix_sdk::event_cache::PaginationStatus;
use matrix_sdk::ruma::{OwnedEventId, RoomId};
use matrix_sdk::room::Receipts;
use matrix_sdk::{Client, Room};
use matrix_sdk_ui::timeline::{MsgLikeKind, TimelineDetails, TimelineItemContent};
use serde::Deserialize;
use serde_json::json;

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::matrix::bridges::{BridgeLogins, LoginError};
use crate::matrix::media::media_info;
use crate::matrix::rooms::{cap, message_shown, Shown, MAX_BODY, MEDIA_TYPES};
use crate::matrix::{self, MatrixManager, UserClient};

/// A bridge refused a login step or could not be reached.
const CHAT_BRIDGE_FAILED: &str = "CHAT_BRIDGE_FAILED";

fn manager() -> Result<&'static std::sync::Arc<MatrixManager>, AppError> {
    matrix::global().ok_or_else(|| AppError::ServiceUnavailable("Chat is not set up".to_string()))
}

pub(crate) async fn client(user: &str) -> Result<std::sync::Arc<UserClient>, AppError> {
    manager()?.get(user).await.ok_or_else(|| AppError::NotFound("Matrix is not connected".to_string()))
}

fn room_id(id: &str) -> Result<&RoomId, AppError> {
    <&RoomId>::try_from(id).map_err(|_| AppError::BadRequest("bad room id".to_string()))
}

/// A room the user has joined; 404 for one unknown, invited or left.
pub(crate) fn joined_room(client: &Client, id: &str) -> Result<Room, AppError> {
    client
        .get_room(room_id(id)?)
        .filter(|r| r.state() == matrix_sdk::RoomState::Joined)
        .ok_or_else(|| AppError::NotFound("No such chat".to_string()))
}

#[derive(Deserialize)]
pub struct PasswordBody {
    pub homeserver: String,
    pub user: String,
    pub password: String,
}

/// `POST /api/chat/connect/password`: legacy password login; the password is
/// used once and not kept.
pub async fn connect_password(
    Extension(session): Extension<SessionState>,
    Json(b): Json<PasswordBody>,
) -> Result<Response, AppError> {
    let device = manager()?
        .connect_password(&session.user_hash, &b.homeserver, &b.user, &b.password)
        .await
        .map_err(AppError::BadRequest)?;
    Ok(Json(json!({ "device_id": device })).into_response())
}

/// `POST /api/chat/connect/internal`: internal mode, turn chat on. Rave
/// registers (or signs in to) this user's account on its own chat server.
pub async fn connect_internal(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let user_id = manager()?
        .connect_internal(&session.user_hash, &session.email)
        .await
        .map_err(AppError::BadRequest)?;
    Ok(Json(json!({ "user_id": user_id })).into_response())
}

/// `GET /api/chat/state`: which mode this server runs and whether chat is on.
pub async fn state(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let m = manager()?;
    let c = m.get(&session.user_hash).await;
    Ok(Json(json!({
        "mode": if m.internal().is_some() { "internal" } else { "external" },
        "server_name": m.internal().map(|i| i.server_name.as_str()),
        "connected": c.is_some(),
        "user_id": c.as_ref().and_then(|c| c.client.user_id().map(|u| u.to_string())),
        "bridges_available": m.bridges().is_some_and(|b| b.configs().next().is_some()),
    }))
    .into_response())
}

/// `DELETE /api/chat/connect`: log the device out and forget it.
pub async fn disconnect(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    manager()?.disconnect(&session.user_hash).await.map_err(AppError::InternalError)?;
    Ok(Json(json!({ "status": "ok" })).into_response())
}

#[derive(Deserialize)]
pub struct RecoverBody {
    pub recovery_key: String,
}

/// `POST /api/chat/crypto/recover`: open secret storage with the recovery key
/// (not kept): the device signs itself and key backup opens.
pub async fn recover(Extension(session): Extension<SessionState>, Json(b): Json<RecoverBody>) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let started = std::time::Instant::now();
    c.client
        .encryption()
        .recovery()
        .recover(b.recovery_key.trim())
        .await
        .map_err(|e| AppError::BadRequest(format!("recovery: {e}")))?;
    let ms = started.elapsed().as_millis() as u64;
    tracing::info!(ms, "Matrix: recovered from secret storage");
    Ok(Json(json!({ "status": "ok", "ms": ms })).into_response())
}

/// `GET /api/chat/crypto/state`.
pub async fn crypto_state(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let enc = c.client.encryption();
    let own = enc.get_own_device().await.ok().flatten();
    let backups = enc.backups();
    let keys = c.client.encryption().backups().fetch_exists_on_server().await.ok();
    Ok(Json(json!({
        "recovery": format!("{:?}", enc.recovery().state()),
        "cross_signing": enc.cross_signing_status().await.map(|s| json!({
            "has_master": s.has_master, "has_self_signing": s.has_self_signing, "has_user_signing": s.has_user_signing,
        })),
        "device_verified": own.as_ref().map(|d| d.is_verified()),
        "device_cross_signed_by_owner": own.as_ref().map(|d| d.is_cross_signed_by_owner()),
        "backup_state": format!("{:?}", backups.state()),
        "backup_on_server": keys,
    }))
    .into_response())
}

/// `GET /api/chat/rooms`: joined rooms, newest first.
pub async fn rooms(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let joined = c.client.joined_rooms();
    let mut rooms = futures::future::join_all(joined.iter().map(|r| c.meta.summary(r))).await;
    rooms.sort_by_key(|r| std::cmp::Reverse(r["ts"].as_u64().unwrap_or(0)));
    let invites = c.client.invited_rooms().len();
    Ok(Json(json!({ "rooms": rooms, "invites": invites })).into_response())
}

#[derive(Deserialize)]
pub struct TimelineQuery {
    /// Load older events until at least this many messages are there, or
    /// the room's start (0: what is loaded).
    #[serde(default)]
    pub back: u16,
}

/// Most messages `back` asks for.
const MAX_BACK: usize = 2000;
/// Events per back-pagination request.
const PAGE_EVENTS: u16 = 50;
/// Longest wait for the timeline to show what a pagination brought.
const SETTLE: std::time::Duration = std::time::Duration::from_millis(500);
/// Back-pagination requests per timeline call at most (a room of
/// reactions and state events does not keep it busy).
const MAX_PAGES: usize = 20;

/// Whether a timeline item is listed (the timeline route skips the rest).
fn listed(content: &TimelineItemContent) -> bool {
    matches!(content, TimelineItemContent::MsgLike(_) | TimelineItemContent::CallInvite | TimelineItemContent::RtcNotification { .. })
}

/// `GET /api/chat/rooms/{id}/timeline?back=N`: the loaded timeline, messages
/// only, oldest first, with why a message cannot be read. `back` is a total,
/// not a step: asking for the same number again (a refetch after a new
/// message) loads nothing more.
pub async fn timeline(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
    Query(q): Query<TimelineQuery>,
) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let room = joined_room(&c.client, &id)?;
    let t = c.timeline(room.room_id()).await.map_err(AppError::InternalError)?;
    let want = usize::from(q.back).min(MAX_BACK);
    let mut hit_start = match t.live_back_pagination_status().await {
        Some((PaginationStatus::Idle { hit_timeline_start }, _)) => hit_timeline_start,
        _ => false,
    };
    // A pagination can come back with nothing new (the SDK first shows what
    // it held back, or the server sent only state): go on until there are
    // enough messages, the start or the page limit.
    let listed_count = |items: &matrix_sdk_ui::eyeball_im::Vector<std::sync::Arc<matrix_sdk_ui::timeline::TimelineItem>>| {
        items.iter().filter(|i| i.as_event().is_some_and(|e| listed(e.content()))).count()
    };
    for _ in 0..MAX_PAGES {
        if hit_start {
            break;
        }
        let before = t.items().await;
        if listed_count(&before) >= want {
            break;
        }
        hit_start = t.paginate_backwards(PAGE_EVENTS).await.map_err(|e| AppError::InternalError(e.to_string()))?;
        // The timeline takes the new events in a moment after the
        // pagination returns: wait for them (briefly), or the next round
        // would count too few and page further than asked.
        let settle = std::time::Instant::now() + SETTLE;
        while t.items().await.len() == before.len() && std::time::Instant::now() < settle {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    }
    if hit_start {
        // The last page, too.
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let (mut messages, mut utd) = (Vec::new(), 0);
    let other = |kind: &'static str| Shown { kind, ..Default::default() };
    let mut names: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for item in t.items().await {
        let Some(ev) = item.as_event() else { continue };
        // The UTD reason goes into `kind` (`utd:…`).
        let mut utd_kind = None;
        // A file's details (crate::matrix::media::media_info), else null.
        let mut media = serde_json::Value::Null;
        let shown = match ev.content() {
            TimelineItemContent::MsgLike(m) => match &m.kind {
                MsgLikeKind::Message(msg) => {
                    let content = serde_json::to_value(msg.msgtype()).unwrap_or_default();
                    if let Some(t) = content["msgtype"].as_str().filter(|t| MEDIA_TYPES.contains(t)) {
                        media = media_info(t, &content).unwrap_or_default();
                    }
                    message_shown(&content).unwrap_or_else(|| other("other"))
                }
                MsgLikeKind::Sticker(st) => {
                    media = serde_json::to_value(st.content()).ok().and_then(|c| media_info("m.sticker", &c)).unwrap_or_default();
                    Shown { kind: "sticker", body: Some(cap(&st.content().body, MAX_BODY)), ..Default::default() }
                }
                MsgLikeKind::Poll(p) => Shown { kind: "poll", body: p.fallback_text().map(|t| cap(&t, MAX_BODY)), ..Default::default() },
                MsgLikeKind::Redacted => other("redacted"),
                MsgLikeKind::UnableToDecrypt(e) => {
                    utd += 1;
                    utd_kind = Some(format!("utd:{e:?}"));
                    other("utd")
                }
                _ => other("other"),
            },
            TimelineItemContent::CallInvite | TimelineItemContent::RtcNotification { .. } => other("call"),
            _ => continue,
        };
        let kind = utd_kind.unwrap_or_else(|| shown.kind.to_string());
        let sender = ev.sender().as_str();
        let sender_name = match (names.get(sender), ev.sender_profile()) {
            (Some(n), _) => n.clone(),
            (None, TimelineDetails::Ready(p)) if p.display_name.is_some() => c.meta.contact_name(p.display_name.clone().unwrap_or_default()).await,
            (None, _) => c.meta.sender_name(&room, sender).await,
        };
        names.insert(sender.to_string(), sender_name.clone());
        messages.push(json!({
            "event_id": ev.event_id().map(|e| e.to_string()),
            "sender": sender,
            "sender_name": sender_name,
            "own": ev.is_own() || c.meta.is_own(sender),
            "ts": u64::from(ev.timestamp().0),
            "body": shown.body,
            "formatted": shown.formatted,
            "msgtype": shown.msgtype,
            "filename": shown.filename,
            "kind": kind,
            "media": media,
        }));
    }
    Ok(Json(json!({ "messages": messages, "utd": utd, "prev_available": !hit_start })).into_response())
}

#[derive(Deserialize)]
pub struct SendBody {
    pub body: String,
}

/// `POST /api/chat/rooms/{id}/messages`: send text (Markdown) through the
/// SDK's send queue.
pub async fn send(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
    Json(b): Json<SendBody>,
) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let room = joined_room(&c.client, &id)?;
    c.send_text(room.room_id(), &b.body).await.map_err(AppError::InternalError)?;
    Ok(Json(json!({ "status": "queued" })).into_response())
}

#[derive(Deserialize)]
pub struct ReadBody {
    pub event_id: String,
}

/// `POST /api/chat/rooms/{id}/read` `{event_id}`: the user has read up to
/// this event (public read receipt and read marker), which clears the room's
/// unread count at the next sync.
pub async fn read(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
    Json(b): Json<ReadBody>,
) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let room = joined_room(&c.client, &id)?;
    let event_id = OwnedEventId::try_from(b.event_id.as_str()).map_err(|_| AppError::BadRequest("bad event id".to_string()))?;
    let receipts = Receipts::new().fully_read_marker(event_id.clone()).public_read_receipt(event_id);
    room.send_multiple_receipts(receipts).await.map_err(|e| AppError::InternalError(format!("read receipt: {e}")))?;
    Ok(Json(json!({ "status": "ok" })).into_response())
}

#[derive(Deserialize)]
pub struct ViewingBody {
    pub room: String,
    pub open: bool,
}

/// `POST /api/chat/viewing` `{room, open}`: a window shows the room in front
/// (`open`, repeated at least every minute while it does) or no longer does.
/// No push for that room's messages meanwhile.
pub async fn viewing(Extension(session): Extension<SessionState>, Json(b): Json<ViewingBody>) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    c.viewing.set(room_id(&b.room)?, b.open, std::time::Instant::now());
    Ok(Json(json!({ "status": "ok" })).into_response())
}

/// `GET /api/chat/debug`: the spike's numbers for this user.
pub async fn debug(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let m = manager()?;
    let c = client(&session.user_hash).await?;
    let stats = c.stats.lock().unwrap().clone();
    Ok(Json(json!({
        "running_clients": m.running().await,
        "joined_rooms": c.client.joined_rooms().len(),
        "store_bytes": m.store_bytes(&session.user_hash),
        "stats": stats,
    }))
    .into_response())
}

/// Internal mode with the user's chat on: the bridges and the user's Matrix id.
async fn bridge_ctx(user: &str) -> Result<(&'static std::sync::Arc<BridgeLogins>, String), AppError> {
    let m = manager()?;
    let bridges = m.bridges().ok_or_else(|| AppError::NotFound("This server has no bridges".to_string()))?;
    let c = client(user).await?;
    let mxid = c.client.user_id().map(|u| u.to_string()).ok_or_else(|| AppError::NotFound("Chat is not on".to_string()))?;
    Ok((bridges, mxid))
}

fn login_error(e: LoginError) -> AppError {
    match e {
        LoginError::UnknownBridge => AppError::NotFound("No such bridge".to_string()),
        LoginError::NoLogin => AppError::NotFound("No such login in progress".to_string()),
        LoginError::WrongStep => AppError::BadRequest("This login step takes no input".to_string()),
        LoginError::Bridge(p) if p.is_client_error() => AppError::Status {
            status: StatusCode::BAD_REQUEST,
            code: CHAT_BRIDGE_FAILED,
            message: p.message,
        },
        LoginError::Bridge(p) => {
            tracing::warn!(error = %p, "Bridge call failed");
            AppError::Status { status: StatusCode::BAD_GATEWAY, code: CHAT_BRIDGE_FAILED, message: p.message }
        }
    }
}

/// `GET /api/chat/bridges`: the bridges this server runs, each with the
/// user's network logins (from the bridge's whoami), its login flows and a
/// login in progress.
pub async fn bridges(Extension(session): Extension<SessionState>) -> Result<Response, AppError> {
    let (bridges, mxid) = bridge_ctx(&session.user_hash).await?;
    let user = session.user_hash.as_str();
    let out = futures::future::join_all(bridges.configs().map(|b| {
        let mxid = mxid.clone();
        async move {
            let prov = bridges.provisioner(&b.id);
            let whoami = match prov {
                Some(p) => p.whoami(&mxid).await,
                None => return json!({ "id": b.id, "name": b.name, "error": "not set up" }),
            };
            let active = bridges.current(user, &b.id).map(|(login_id, step)| json!({ "login_id": login_id, "step": step }));
            match whoami {
                Ok(w) => {
                    // Older bridges leave the flows out of whoami.
                    let flows = match (&w["login_flows"], prov) {
                        (serde_json::Value::Null, Some(p)) => p.flows(&mxid).await.map(|f| f["flows"].clone()).unwrap_or_default(),
                        (f, _) => f.clone(),
                    };
                    json!({
                        "id": b.id,
                        "name": b.name,
                        // The bridge's id (`whatsapp`, `signal`): a string, as in /rooms;
                        // whoami's `network` is an object (name, icon, id), kept as `network_info`.
                        "network": w["network"]["network_id"].as_str().unwrap_or(&b.id),
                        "network_info": w["network"],
                        "login_flows": flows,
                        // Flattened: `state` is the bridge's state_event string
                        // (CONNECTED, BAD_CREDENTIALS, ...), not its state object.
                        "logins": login_list(&w["logins"]),
                        "active_login": active,
                    })
                }
                Err(e) => {
                    tracing::warn!(bridge = %b.id, error = %e, "Bridge whoami failed");
                    json!({ "id": b.id, "name": b.name, "error": e.message, "active_login": active })
                }
            }
        }
    }))
    .await;
    Ok(Json(json!({ "user_id": mxid, "bridges": out })).into_response())
}

#[derive(Deserialize)]
pub struct LoginStartBody {
    pub flow: String,
}

/// `POST /api/chat/bridges/{id}/login` `{flow}`: start a login (cancelling
/// one in progress); returns the first step. Later steps of a QR or code
/// come over the WebSocket as `ChatBridgeLogin`.
pub async fn bridge_login_start(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
    Json(b): Json<LoginStartBody>,
) -> Result<Response, AppError> {
    let (bridges, mxid) = bridge_ctx(&session.user_hash).await?;
    if b.flow.is_empty() || b.flow.len() > 64 {
        return Err(AppError::BadRequest("bad flow".to_string()));
    }
    let step = bridges.start(&session.user_hash, &mxid, &id, &b.flow).await.map_err(login_error)?;
    Ok(Json(step).into_response())
}

/// `GET /api/chat/bridges/{id}/login`: the login in progress and its last
/// step, else how the last one ended (kept 10 minutes), for a client that
/// missed the WebSocket.
pub async fn bridge_login_current(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let (bridges, _) = bridge_ctx(&session.user_hash).await?;
    if bridges.provisioner(&id).is_none() {
        return Err(AppError::NotFound("No such bridge".to_string()));
    }
    let status = bridges
        .status(&session.user_hash, &id)
        .ok_or_else(|| AppError::NotFound("No login in progress".to_string()))?;
    Ok(Json(status.to_json()).into_response())
}

/// `POST /api/chat/bridges/{id}/login/{login_id}/input`: the answer to a
/// `user_input` or `cookies` step (field id → value), passed to the bridge.
pub async fn bridge_login_input(
    Extension(session): Extension<SessionState>,
    Path((id, login_id)): Path<(String, String)>,
    Json(body): Json<serde_json::Map<String, serde_json::Value>>,
) -> Result<Response, AppError> {
    let (bridges, _) = bridge_ctx(&session.user_hash).await?;
    if body.values().any(|v| !v.is_string()) {
        return Err(AppError::BadRequest("input values must be strings".to_string()));
    }
    let step = bridges
        .input(&session.user_hash, &id, &login_id, &serde_json::Value::Object(body))
        .await
        .map_err(login_error)?;
    Ok(Json(step).into_response())
}

/// `DELETE /api/chat/bridges/{id}/login/{login_id}`: cancel a login in
/// progress.
pub async fn bridge_login_cancel(
    Extension(session): Extension<SessionState>,
    Path((id, login_id)): Path<(String, String)>,
) -> Result<Response, AppError> {
    let (bridges, _) = bridge_ctx(&session.user_hash).await?;
    bridges.cancel(&session.user_hash, &id, &login_id).await.map_err(login_error)?;
    Ok(Json(json!({ "status": "ok" })).into_response())
}

/// `DELETE /api/chat/bridges/{id}/logins/{user_login_id}`: log a linked
/// network account out of the bridge.
pub async fn bridge_logout(
    Extension(session): Extension<SessionState>,
    Path((id, user_login_id)): Path<(String, String)>,
) -> Result<Response, AppError> {
    let (bridges, mxid) = bridge_ctx(&session.user_hash).await?;
    let prov = bridges.provisioner(&id).ok_or_else(|| AppError::NotFound("No such bridge".to_string()))?;
    prov.logout(&mxid, &user_login_id).await.map_err(|e| login_error(LoginError::Bridge(e)))?;
    Ok(Json(json!({ "status": "ok" })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unknown_rooms_are_not_found() {
        // Never contacted: no room is known.
        let client = Client::builder().homeserver_url("http://127.0.0.1:9").build().await.unwrap();
        assert!(matches!(joined_room(&client, "!nope:chat.example.com"), Err(AppError::NotFound(_))));
        assert!(matches!(joined_room(&client, "not a room"), Err(AppError::BadRequest(_))));
        let resp = joined_room(&client, "!nope:chat.example.com").err().unwrap().into_response();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }
}

/// whoami's logins as the web app reads them: `{id, name, state, phone}`.
fn login_list(v: &serde_json::Value) -> serde_json::Value {
    let list = v.as_array().map(|a| a.as_slice()).unwrap_or_default();
    serde_json::Value::Array(
        list.iter()
            .map(|l| {
                let state = l["state_event"].as_str().or_else(|| l["state"]["state_event"].as_str()).or_else(|| l["state"].as_str());
                json!({
                    "id": l["id"],
                    "name": l["name"].as_str().or_else(|| l["profile"]["name"].as_str()),
                    "state": state.unwrap_or("UNKNOWN"),
                    "phone": l["profile"]["phone"],
                })
            })
            .collect(),
    )
}

#[cfg(test)]
mod login_list_tests {
    use super::login_list;
    use serde_json::json;

    #[test]
    fn flattens_the_bridge_state_object() {
        let w = json!([{
            "state_event": "CONNECTED", "state_ts": 1,
            "state": {"state_event": "CONNECTED", "timestamp": 1, "ttl": 3600, "source": "bridge"},
            "id": "123", "name": "+1 555 0100", "profile": {"phone": "+15550100", "name": "Alice", "avatar": ""}
        }]);
        assert_eq!(login_list(&w), json!([{"id": "123", "name": "+1 555 0100", "state": "CONNECTED", "phone": "+15550100"}]));
    }

    #[test]
    fn copes_with_missing_fields() {
        assert_eq!(login_list(&json!(null)), json!([]));
        assert_eq!(login_list(&json!([{"id": "1", "state": {"state_event": "LOGGED_OUT"}}]))[0]["state"], "LOGGED_OUT");
        assert_eq!(login_list(&json!([{"id": "1"}]))[0]["state"], "UNKNOWN");
    }
}

