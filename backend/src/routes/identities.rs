use std::sync::Arc;

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};

use crate::auth::session::SessionState;
use crate::db;
use crate::db::identities::{CreateIdentity, UpdateIdentity};
use crate::error::AppError;

/// `GET /api/identities` — list all sender identities.
pub async fn list_identities_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let (identities, smtp) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        Ok((db::identities::list_identities(conn)?, crate::smtp::identity::all(conn)?))
    })
    .await
    .map_err(AppError::InternalError)?;

    let identities = super::identity_smtp::with_smtp(identities, &smtp);
    Ok(Json(serde_json::json!({ "identities": identities })).into_response())
}

/// `GET /api/identities/:id` — get a single identity.
pub async fn get_identity_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let identity = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::identities::get_identity(conn, id)
    })
    .await
    .map_err(AppError::InternalError)?;

    match identity {
        Some(i) => Ok(Json(i).into_response()),
        None => Err(AppError::NotFound("Identity not found".to_string())),
    }
}

/// What `POST /api/identities` takes: the identity, and optionally the
/// connected account it belongs to and its Reply-To.
#[derive(serde::Deserialize)]
pub struct CreateInput {
    #[serde(flatten)]
    data: CreateIdentity,
    #[serde(default)]
    account_id: Option<i64>,
    #[serde(default)]
    reply_to: String,
}

/// `POST /api/identities` — create a new identity.
pub async fn create_identity_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(input): Json<CreateInput>,
) -> Result<Response, AppError> {
    let CreateInput { data, account_id, reply_to } = input;
    if data.email.trim().is_empty() {
        return Err(AppError::BadRequest("Email is required".to_string()).with_code(crate::error::codes::EMAIL_REQUIRED));
    }

    let identity = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        if let Some(id) = account_id
            && db::fetch_accounts::get_account(conn, id)?.is_none()
        {
            return Err("No such account".to_string());
        }
        // One identity per address: a second one would make it a guess which
        // one's route and signature a send uses.
        if db::identities::email_taken(conn, &data.email, None)? {
            return Ok(None);
        }
        db::identities::create_identity_with(conn, &data, account_id, &reply_to).map(Some)
    })
    .await
    .map_err(AppError::InternalError)?;

    match identity {
        Some(identity) => Ok((axum::http::StatusCode::CREATED, Json(identity)).into_response()),
        None => Err(email_exists()),
    }
}

/// An identity with this address already exists (case-insensitive).
fn email_exists() -> AppError {
    AppError::BadRequest("An identity with this address already exists".to_string())
        .with_code(crate::error::codes::IDENTITY_EMAIL_EXISTS)
}

/// `PUT /api/identities/:id` — update an identity.
pub async fn update_identity_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
    Json(data): Json<UpdateIdentity>,
) -> Result<Response, AppError> {
    let identity = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        if let Some(email) = data.email.as_deref()
            && db::identities::email_taken(conn, email, Some(id))?
        {
            return Ok(Err(()));
        }
        db::identities::update_identity(conn, id, &data).map(Ok)
    })
    .await
    .map_err(AppError::InternalError)?;

    match identity {
        Err(()) => Err(email_exists()),
        Ok(Some(identity)) => Ok(Json(identity).into_response()),
        Ok(None) => Err(AppError::NotFound("Identity not found".to_string())),
    }
}

/// `DELETE /api/identities/:id` — delete an identity.
pub async fn delete_identity_handler(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let deleted = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::identities::delete_identity(conn, id)
    })
    .await
    .map_err(AppError::InternalError)?;

    if deleted {
        Ok(Json(serde_json::json!({ "status": "deleted" })).into_response())
    } else {
        Err(AppError::NotFound("Identity not found".to_string()))
    }
}
