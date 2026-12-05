use std::sync::Arc;

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::db;
use crate::error::{codes, imap_error_code, AppError};
use crate::imap::error::ImapError;
use crate::folder_cipher::FolderId;
use crate::imap::client::{ImapClient, ImapCredentials};

// ---------------------------------------------------------------------------
// Request / Response types
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateFolderRequest {
    pub name: String,
}

#[derive(Deserialize)]
pub struct RenameFolderRequest {
    pub new_name: String,
}

#[derive(Deserialize)]
pub struct SubscribeRequest {
    pub subscribed: bool,
}

#[derive(Serialize)]
struct MessageResponse {
    status: &'static str,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Folder names that must not be renamed or deleted.
const SYSTEM_FOLDERS: &[&str] = &["INBOX", "Sent", "Drafts", "Trash", "Junk", "Spam"];

/// Returns `true` if the folder is a system folder (case-insensitive).
fn is_system_folder(name: &str) -> bool {
    SYSTEM_FOLDERS
        .iter()
        .any(|s| s.eq_ignore_ascii_case(name))
}

/// A failed IMAP create/rename/delete, with a code for the client: the
/// folder exists already, a connection failure, a full mailbox, or `failed`
/// with the server's reply as the detail.
fn folder_error(op: &str, failed: &'static str, e: ImapError) -> AppError {
    let text = e.to_string();
    let err = AppError::InternalError(format!("IMAP {op} failed: {text}"));
    let upper = text.to_ascii_uppercase();
    if upper.contains("ALREADYEXISTS") || upper.contains("ALREADY EXISTS") {
        return err.with_code(codes::FOLDER_EXISTS);
    }
    let code = imap_error_code(&e, failed);
    if code != failed {
        return err.with_code(code);
    }
    let reply = match e {
        ImapError::ProtocolError(msg) => msg,
        other => other.to_string(),
    };
    err.with_code(failed).with_detail(reply)
}

/// Validates a folder name. Returns `Ok(())` if valid, or an `AppError::BadRequest`.
fn validate_folder_name(name: &str) -> Result<(), AppError> {
    if name.trim().is_empty() {
        return Err(AppError::BadRequest("Folder name cannot be empty".to_string()).with_code(codes::FOLDER_NAME_EMPTY));
    }
    if name.len() > 255 {
        return Err(AppError::BadRequest(
            "Folder name must be 255 characters or fewer".to_string(),
        )
        .with_code(codes::FOLDER_NAME_TOO_LONG));
    }
    if name.contains('{') || name.contains('}') || name.contains('*') || name.contains('%') {
        return Err(AppError::BadRequest(
            "Folder name contains invalid characters".to_string(),
        )
        .with_code(codes::FOLDER_NAME_INVALID));
    }
    if name.chars().any(|c| c.is_control()) {
        return Err(AppError::BadRequest(
            "Folder name contains invalid characters".to_string(),
        )
        .with_code(codes::FOLDER_NAME_INVALID));
    }
    Ok(())
}

/// Build IMAP credentials from the session and app configuration.
fn build_creds(
    session: &SessionState,
    config: &AppConfig,
) -> Result<ImapCredentials, AppError> {
    let imap_host = config
        .imap_host
        .as_deref()
        .ok_or_else(|| AppError::ServiceUnavailable("Mail server not configured".to_string()))?;

    Ok(ImapCredentials {
        host: imap_host.to_string(),
        port: config.imap_port,
        tls: config.tls_enabled,
        email: session.email.clone(),
        password: session.password.clone(),
    })
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// `POST /api/folders` -- create a new IMAP folder.
pub async fn create_folder(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<CreateFolderRequest>,
) -> Result<Response, AppError> {
    validate_folder_name(&body.name)?;

    let creds = build_creds(&session, &config)?;

    // Create the folder on the IMAP server (also subscribes).
    imap_client
        .create_folder(&creds, &body.name)
        .await
        .map_err(|e| folder_error("create_folder", codes::FOLDER_CREATE_FAILED, e))?;

    // Cache the new folder locally.
    db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::folders::insert_folder_if_new(conn, &body.name, None, "")
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(MessageResponse { status: "created" }).into_response())
}

/// `PATCH /api/folders/:folder_id` -- rename an existing folder.
pub async fn rename_folder(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(folder_id): Path<FolderId>,
    Json(body): Json<RenameFolderRequest>,
) -> Result<Response, AppError> {
    let name = crate::folder_cipher::FolderCipher::new(&session.folder_key).decrypt(&folder_id)?;

    if is_system_folder(&name) {
        return Err(AppError::BadRequest(format!(
            "Cannot rename system folder '{name}'"
        ))
        .with_code(codes::FOLDER_SYSTEM));
    }

    validate_folder_name(&body.new_name)?;

    let creds = build_creds(&session, &config)?;

    imap_client
        .rename_folder(&creds, &name, &body.new_name)
        .await
        .map_err(|e| folder_error("rename_folder", codes::FOLDER_RENAME_FAILED, e))?;

    // Update the local cache.
    db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::folders::rename_folder_in_cache(conn, &name, &body.new_name)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(MessageResponse { status: "renamed" }).into_response())
}

/// `DELETE /api/folders/:folder_id` -- delete a folder.
pub async fn delete_folder(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(folder_id): Path<FolderId>,
) -> Result<Response, AppError> {
    let name = crate::folder_cipher::FolderCipher::new(&session.folder_key).decrypt(&folder_id)?;

    if is_system_folder(&name) {
        return Err(AppError::BadRequest(format!(
            "Cannot delete system folder '{name}'"
        ))
        .with_code(codes::FOLDER_SYSTEM));
    }

    let creds = build_creds(&session, &config)?;

    imap_client
        .delete_folder(&creds, &name)
        .await
        .map_err(|e| folder_error("delete_folder", codes::FOLDER_DELETE_FAILED, e))?;

    // Remove from local cache. Fetched mail in it was deleted on purpose
    // (cleanup at the other account may then trash its copy there).
    db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::fetch_accounts::record_deleted(conn, &name, None, db::fetch_accounts::origin::USER, crate::body_cache::now())?;
        db::folders::delete_folder_and_messages(conn, &name)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(MessageResponse { status: "deleted" }).into_response())
}

/// `PATCH /api/folders/:folder_id/subscribe` -- toggle folder subscription.
pub async fn subscribe_folder(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Path(folder_id): Path<FolderId>,
    Json(body): Json<SubscribeRequest>,
) -> Result<Response, AppError> {
    let name = crate::folder_cipher::FolderCipher::new(&session.folder_key).decrypt(&folder_id)?;
    let creds = build_creds(&session, &config)?;

    imap_client
        .subscribe_folder(&creds, &name, body.subscribed)
        .await
        .map_err(|e| AppError::InternalError(format!("IMAP subscribe_folder failed: {e}")))?;

    Ok(Json(MessageResponse {
        status: if body.subscribed {
            "subscribed"
        } else {
            "unsubscribed"
        },
    })
    .into_response())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_system_folder() {
        assert!(is_system_folder("INBOX"));
        assert!(is_system_folder("inbox"));
        assert!(is_system_folder("Sent"));
        assert!(is_system_folder("Drafts"));
        assert!(is_system_folder("Trash"));
        assert!(is_system_folder("Junk"));
        assert!(is_system_folder("Spam"));
        assert!(!is_system_folder("Archive"));
        assert!(!is_system_folder("MyFolder"));
    }

    #[test]
    fn test_validate_folder_name_ok() {
        assert!(validate_folder_name("MyFolder").is_ok());
        assert!(validate_folder_name("Projects/2024").is_ok());
    }

    #[test]
    fn test_validate_folder_name_empty() {
        assert!(validate_folder_name("").is_err());
        assert!(validate_folder_name("   ").is_err());
    }

    #[test]
    fn test_validate_folder_name_too_long() {
        let long = "a".repeat(256);
        assert!(validate_folder_name(&long).is_err());
    }

    #[test]
    fn test_validate_folder_name_invalid_chars() {
        assert!(validate_folder_name("test{folder").is_err());
        assert!(validate_folder_name("test}folder").is_err());
        assert!(validate_folder_name("test*folder").is_err());
        assert!(validate_folder_name("test%folder").is_err());
    }

    #[test]
    fn folder_name_errors_have_codes() {
        assert_eq!(validate_folder_name(" ").unwrap_err().error_code(), "FOLDER_NAME_EMPTY");
        assert_eq!(validate_folder_name(&"a".repeat(256)).unwrap_err().error_code(), "FOLDER_NAME_TOO_LONG");
        assert_eq!(validate_folder_name("a*b").unwrap_err().error_code(), "FOLDER_NAME_INVALID");
        assert_eq!(validate_folder_name("a\u{7}b").unwrap_err().error_code(), "FOLDER_NAME_INVALID");
    }

    #[test]
    fn imap_folder_failures_have_codes() {
        let exists = folder_error("create_folder", codes::FOLDER_CREATE_FAILED, ImapError::ProtocolError("NO [ALREADYEXISTS] Mailbox already exists".into()));
        assert_eq!(exists.error_code(), "FOLDER_EXISTS");
        let full = folder_error("create_folder", codes::FOLDER_CREATE_FAILED, ImapError::ProtocolError("NO [OVERQUOTA] Quota exceeded".into()));
        assert_eq!(full.error_code(), "QUOTA_EXCEEDED");
        let down = folder_error("rename_folder", codes::FOLDER_RENAME_FAILED, ImapError::ConnectionFailed(crate::error::ConnectError::Unreachable));
        assert_eq!(down.error_code(), "SERVER_UNREACHABLE");
        let other = folder_error("rename_folder", codes::FOLDER_RENAME_FAILED, ImapError::ProtocolError("NO Permission denied".into()));
        assert_eq!(other.error_code(), "FOLDER_RENAME_FAILED");
        assert!(matches!(other, AppError::Coded { detail: Some(ref d), .. } if d == "NO Permission denied"));
        assert_eq!(other.status_code(), axum::http::StatusCode::INTERNAL_SERVER_ERROR);
    }
}
