//! Matrix chat routes (feature `matrix`, spike): `/api/chat/*`. See
//! [`crate::matrix`].

use axum::extract::{Path, Query};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use matrix_sdk::ruma::RoomId;
use matrix_sdk_ui::timeline::TimelineItemContent;
use serde::Deserialize;
use serde_json::json;

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::matrix::{self, MatrixManager, UserClient};

fn manager() -> Result<&'static std::sync::Arc<MatrixManager>, AppError> {
    matrix::global().ok_or_else(|| AppError::ServiceUnavailable("Chat is not set up".to_string()))
}

async fn client(user: &str) -> Result<std::sync::Arc<UserClient>, AppError> {
    manager()?.get(user).await.ok_or_else(|| AppError::NotFound("Matrix is not connected".to_string()))
}

fn room_id(id: &str) -> Result<&RoomId, AppError> {
    <&RoomId>::try_from(id).map_err(|_| AppError::BadRequest("bad room id".to_string()))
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
    let mut rooms = Vec::new();
    for room in c.client.joined_rooms() {
        let last = match room.latest_event() {
            matrix_sdk::latest_events::LatestEventValue::Remote(ev) => {
                let v: serde_json::Value = ev.raw().deserialize_as().unwrap_or_default();
                Some(json!({
                    "sender": v["sender"],
                    "body": v["content"]["body"],
                    "type": v["type"],
                }))
            }
            _ => None,
        };
        rooms.push(json!({
            "id": room.room_id().as_str(),
            "name": room.cached_display_name().map(|n| n.to_string()),
            "encrypted": room.latest_encryption_state().await.map(|s| s.is_encrypted()).unwrap_or(false),
            "direct": room.is_direct().await.unwrap_or(false),
            "unread": room.num_unread_messages(),
            "notifications": room.num_unread_notifications(),
            "ts": room.latest_event_timestamp().map(|t| u64::from(t.0)),
            "last": last,
        }));
    }
    rooms.sort_by_key(|r| std::cmp::Reverse(r["ts"].as_u64().unwrap_or(0)));
    Ok(Json(json!({ "rooms": rooms })).into_response())
}

#[derive(Deserialize)]
pub struct TimelineQuery {
    /// Paginate back this many events first (0: what is loaded).
    #[serde(default)]
    pub back: u16,
}

/// `GET /api/chat/rooms/{id}/timeline?back=N`: the loaded timeline, messages
/// only, oldest first, with why a message cannot be read.
pub async fn timeline(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
    Query(q): Query<TimelineQuery>,
) -> Result<Response, AppError> {
    let c = client(&session.user_hash).await?;
    let t = c.timeline(room_id(&id)?).await.map_err(AppError::InternalError)?;
    if q.back > 0 {
        t.paginate_backwards(q.back.min(500)).await.map_err(|e| AppError::InternalError(e.to_string()))?;
    }
    let (mut messages, mut utd) = (Vec::new(), 0);
    for item in t.items().await {
        let Some(ev) = item.as_event() else { continue };
        let content = ev.content();
        let (body, kind) = match content {
            c if c.as_message().is_some() => (Some(c.as_message().unwrap().body().to_string()), "message".to_string()),
            c if c.is_unable_to_decrypt() => {
                utd += 1;
                (None, format!("utd:{:?}", c.as_unable_to_decrypt()))
            }
            TimelineItemContent::MsgLike(_) => (None, "other".to_string()),
            _ => continue,
        };
        messages.push(json!({
            "event_id": ev.event_id().map(|e| e.to_string()),
            "sender": ev.sender().as_str(),
            "ts": u64::from(ev.timestamp().0),
            "body": body,
            "kind": kind,
        }));
    }
    Ok(Json(json!({ "messages": messages, "utd": utd })).into_response())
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
    c.send_text(room_id(&id)?, &b.body).await.map_err(AppError::InternalError)?;
    Ok(Json(json!({ "status": "queued" })).into_response())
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
