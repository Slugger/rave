//! Matrix chat routes (feature `matrix`, spike): `/api/chat/*`. See
//! [`crate::matrix`].

use axum::extract::{Path, Query};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use matrix_sdk::ruma::RoomId;
use matrix_sdk_ui::timeline::TimelineItemContent;
use serde::Deserialize;
use serde_json::json;

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::matrix::bridges::{BridgeLogins, LoginError};
use crate::matrix::{self, MatrixManager, UserClient};

/// A bridge refused a login step or could not be reached.
const CHAT_BRIDGE_FAILED: &str = "CHAT_BRIDGE_FAILED";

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
    let networks = futures::future::join_all(joined.iter().map(|r| c.network(r))).await;
    let mut rooms = Vec::new();
    for (room, network) in joined.into_iter().zip(networks) {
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
            // The bridged network (`whatsapp`, `signal`, ...), null for Matrix.
            "network": network,
            "unread": room.num_unread_messages(),
            "notifications": room.num_unread_notifications(),
            "ts": room.latest_event_timestamp().map(|t| u64::from(t.0)),
            "last": last,
        }));
    }
    rooms.sort_by_key(|r| std::cmp::Reverse(r["ts"].as_u64().unwrap_or(0)));
    let invites = c.client.invited_rooms().len();
    Ok(Json(json!({ "rooms": rooms, "invites": invites })).into_response())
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
                        "network": w["network"],
                        "login_flows": flows,
                        "logins": w["logins"],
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
/// step (for a client without the WebSocket).
pub async fn bridge_login_current(
    Extension(session): Extension<SessionState>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let (bridges, _) = bridge_ctx(&session.user_hash).await?;
    let (login_id, step) = bridges
        .current(&session.user_hash, &id)
        .ok_or_else(|| AppError::NotFound("No login in progress".to_string()))?;
    Ok(Json(json!({ "login_id": login_id, "step": step })).into_response())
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
