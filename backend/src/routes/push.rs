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

#[derive(Deserialize)]
pub struct TestBody {
    /// Seconds to wait before sending (time to lock the phone), at most 10 min.
    #[serde(default)]
    pub delay_secs: u64,
}

/// `POST /api/push/test` — send a test notification to all your devices,
/// after `delay_secs`.
pub async fn test_handler(
    Extension(session): Extension<SessionState>,
    Json(body): Json<TestBody>,
) -> Result<Response, AppError> {
    let push = service()?.clone();
    let delay = body.delay_secs.min(600);
    let user_hash = session.user_hash.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
        if let Err(e) = push.push_test(&user_hash).await {
            tracing::warn!(error = %e, "Test push failed");
        }
    });
    Ok(Json(serde_json::json!({ "status": "scheduled", "delay_secs": delay })).into_response())
}
