//! Web Push subscriptions: `GET /api/push/key`, `POST /api/push/subscribe`,
//! `POST /api/push/unsubscribe`. See [`crate::web_push`].

use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;

use crate::auth::session::SessionState;
use crate::error::AppError;
use crate::web_push::{self, Subscription};

fn service() -> Result<&'static std::sync::Arc<web_push::WebPush>, AppError> {
    web_push::global().ok_or_else(|| AppError::ServiceUnavailable("Web Push is not set up".to_string()))
}

/// The server's VAPID public key, for `pushManager.subscribe`.
pub async fn key_handler() -> Result<Response, AppError> {
    Ok(Json(serde_json::json!({ "key": service()?.public_key() })).into_response())
}

pub async fn subscribe_handler(
    Extension(session): Extension<SessionState>,
    Json(sub): Json<Subscription>,
) -> Result<Response, AppError> {
    service()?
        .subscribe(&session.user_hash, sub)
        .await
        .map_err(AppError::BadRequest)?;
    Ok(Json(serde_json::json!({ "status": "ok" })).into_response())
}

#[derive(Deserialize)]
pub struct UnsubscribeBody {
    pub endpoint: String,
}

pub async fn unsubscribe_handler(
    Extension(session): Extension<SessionState>,
    Json(body): Json<UnsubscribeBody>,
) -> Result<Response, AppError> {
    service()?
        .unsubscribe(&session.user_hash, &body.endpoint)
        .await
        .map_err(AppError::InternalError)?;
    Ok(Json(serde_json::json!({ "status": "ok" })).into_response())
}
