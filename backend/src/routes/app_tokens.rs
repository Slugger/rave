//! Settings → Security → App tokens (session auth + CSRF):
//!
//! - `GET /api/tokens`: the signed-in user's tokens (never a secret), each
//!   with `expired` (an agent token unused for 90 days no longer works).
//! - `POST /api/tokens` `{name, scope?}`: make a badge token, or
//!   `{name, scopes: [...]}` an MCP token for AI agents (`crate::mcp`; scopes
//!   from `app_tokens::MCP_SCOPES`, refused when `MCP_ENABLED` is off). The
//!   token is in this response only (`Cache-Control: no-store`).
//! - `DELETE /api/tokens/{id}`: revoke one; an open badge stream with it ends.
//!
//! Tokens are also revoked when an administrator disables the user, resets
//! their password or deletes their data (`users::shutdown`). Not when the
//! user changes their own password: a badge token reads only the unread
//! count, is listed and revoked on the same page, and a password change would
//! otherwise silently break the badge script on every desktop. MCP tokens do
//! read mail, so a password change revokes those (`routes::auth`).

use std::sync::Arc;

use axum::extract::Path;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;

use crate::auth::app_tokens::{self, AppTokenState};
use crate::auth::session::SessionState;
use crate::db::app_tokens as store;
use crate::db::server::{ServerDb, with_server_db};
use crate::error::{AppError, codes};

const MAX_NAME_CHARS: usize = 64;

fn db_error(e: String) -> AppError {
    AppError::InternalError(format!("Database error: {e}"))
}

pub async fn list_tokens(
    Extension(session): Extension<SessionState>,
    Extension(server_db): Extension<Arc<ServerDb>>,
) -> Result<Response, AppError> {
    let user_hash = session.user_hash.clone();
    let tokens = with_server_db(&server_db, move |c| store::list(c, &user_hash)).await.map_err(db_error)?;
    Ok(Json(serde_json::json!({ "tokens": tokens })).into_response())
}

#[derive(Deserialize)]
pub struct CreateTokenRequest {
    pub name: String,
    #[serde(default)]
    pub scope: Option<String>,
    /// MCP scopes: makes an MCP token instead of a badge token.
    #[serde(default)]
    pub scopes: Option<Vec<String>>,
}

pub async fn create_token(
    Extension(session): Extension<SessionState>,
    Extension(server_db): Extension<Arc<ServerDb>>,
    Extension(config): Extension<Arc<crate::config::AppConfig>>,
    Json(req): Json<CreateTokenRequest>,
) -> Result<Response, AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::BadRequest("Enter a name".into()).with_code(codes::NAME_REQUIRED));
    }
    if name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(AppError::BadRequest("The name is too long".into()).with_code(codes::NAME_TOO_LONG));
    }
    let scope = match req.scopes {
        Some(scopes) => {
            if !config.mcp_enabled {
                return Err(AppError::NotFound("AI agents (MCP) are turned off on this server".into()).with_code(codes::MCP_DISABLED));
            }
            if req.scope.is_some() {
                return Err(AppError::BadRequest("Give either scope or scopes".into()));
            }
            let list = app_tokens::mcp_scope_list(&scopes).map_err(AppError::BadRequest)?;
            // Chat scopes only where the user is offered chat.
            #[cfg(feature = "matrix")]
            if list.split(' ').any(|s| s.starts_with("chat."))
                && !crate::routes::chat::chat_available(&session.user_hash).await
            {
                return Err(AppError::BadRequest("Chat is not set up on this server".into()));
            }
            list
        }
        None => {
            let scope = req.scope.unwrap_or_else(|| app_tokens::SCOPE_UNREAD.to_string());
            if scope != app_tokens::SCOPE_UNREAD {
                return Err(AppError::BadRequest(format!("Unknown scope; only {} is offered", app_tokens::SCOPE_UNREAD)));
            }
            scope
        }
    };

    let minted = app_tokens::mint();
    let now = chrono::Utc::now().timestamp();
    let (id, user_hash, login, hash) =
        (minted.id.clone(), session.user_hash.clone(), session.email.clone(), minted.secret_sha256.clone());
    let (n, s) = (name.clone(), scope.clone());
    let created = with_server_db(&server_db, move |c| {
        let row = store::NewToken {
            id: &id,
            user_hash: &user_hash,
            login: &login,
            name: &n,
            scope: &s,
            secret_sha256: &hash,
            created_at: now,
        };
        store::create(c, &row, app_tokens::MAX_PER_USER)
    })
    .await
    .map_err(db_error)?;
    if !created {
        return Err(AppError::BadRequest(format!(
            "At most {} app tokens; revoke one first",
            app_tokens::MAX_PER_USER
        ))
        .with_code(codes::TOKEN_LIMIT));
    }
    // The id is public; the token itself is never logged.
    tracing::info!(token = %minted.id, "App token created");
    let body = serde_json::json!({
        "id": minted.id,
        "name": name,
        "scope": scope,
        "created_at": now,
        "last_used_at": null,
        "token": minted.token,
    });
    let mut resp = (StatusCode::CREATED, Json(body)).into_response();
    resp.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(resp)
}

pub async fn revoke_token(
    Extension(session): Extension<SessionState>,
    Extension(server_db): Extension<Arc<ServerDb>>,
    Extension(state): Extension<Arc<AppTokenState>>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let (user_hash, token_id) = (session.user_hash.clone(), id.clone());
    let revoked = with_server_db(&server_db, move |c| store::revoke(c, &user_hash, &token_id)).await.map_err(db_error)?;
    if !revoked {
        return Err(AppError::NotFound("No such token".into()));
    }
    state.announce_revoked(&id);
    tracing::info!(token = %id, "App token revoked");
    Ok(Json(serde_json::json!({ "revoked": true })).into_response())
}
