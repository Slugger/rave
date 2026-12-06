//! `GET /api/messages/{folder}/{uid}/attachments/{index}/preview.pdf`: an
//! office attachment as PDF for the preview (see `crate::office_preview`).

use std::sync::Arc;

use axum::Extension;
use axum::extract::Path;
use axum::http::StatusCode;
use axum::response::Response;

use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::error::AppError;
use crate::folder_cipher::FolderId;
use crate::imap::client::ImapClient;
use crate::office_preview::{ConvertError, OfficePreview, office_extension};

fn status(status: StatusCode, code: &'static str, message: impl Into<String>) -> AppError {
    AppError::Status { status, code, message: message.into() }
}

pub async fn preview_pdf(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(db_pool_manager): Extension<Arc<crate::db::pool::DbPoolManager>>,
    Extension(converter): Extension<Option<Arc<OfficePreview>>>,
    Path((folder_id, uid, attachment_id)): Path<(FolderId, u32, String)>,
) -> Result<Response, AppError> {
    let Some(converter) = converter else {
        return Err(AppError::NotFound("Office previews are not enabled on this server".into()));
    };
    let (index, attachment) = super::fetch_attachment(&session, &config, &imap_client, &folder_id, uid, &attachment_id).await?;

    let Some(ext) = office_extension(&attachment.content_type, attachment.filename.as_deref()) else {
        return Err(status(StatusCode::UNSUPPORTED_MEDIA_TYPE, "PREVIEW_UNSUPPORTED_TYPE", "Not an office document"));
    };
    if attachment.data.is_empty() {
        return Err(status(StatusCode::UNPROCESSABLE_ENTITY, "PREVIEW_UNREADABLE", "The attachment is empty"));
    }
    if attachment.data.len() as u64 > converter.max_bytes {
        return Err(status(StatusCode::PAYLOAD_TOO_LARGE, "PREVIEW_TOO_LARGE", "The attachment is too large to preview"));
    }

    let gate = db_pool_manager.gate().clone();
    let user_hash = session.user_hash.clone();
    let pdf = converter
        .pdf(&session.user_hash, ext, &attachment.data, || crate::db::pool::valid_user_hash(&user_hash) && !gate.is_deleted(&user_hash))
        .await
        .map_err(|e| {
            tracing::warn!(error = %e, ext, size = attachment.data.len(), "Office preview failed");
            match e {
                ConvertError::Timeout => status(StatusCode::GATEWAY_TIMEOUT, "PREVIEW_TIMEOUT", "The conversion took too long"),
                ConvertError::Unreadable(_) => status(StatusCode::UNPROCESSABLE_ENTITY, "PREVIEW_UNREADABLE", "The document cannot be converted"),
                ConvertError::Down(e) => AppError::ServiceUnavailable(format!("Office converter unreachable: {e}")),
                ConvertError::Failed(e) => status(StatusCode::BAD_GATEWAY, "PREVIEW_FAILED", format!("Conversion failed: {e}")),
            }
        })?;

    let stem: String = attachment
        .filename
        .as_deref()
        .map(|n| n.rsplit_once('.').map(|(s, _)| s).unwrap_or(n))
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_ascii_control() && *c != '"' && *c != '\\')
        .collect();
    let stem = if stem.trim().is_empty() { format!("attachment_{index}") } else { stem };

    Response::builder()
        // Only ever a PDF (checked), for pdf.js; never HTML.
        .header("content-type", "application/pdf")
        .header("content-disposition", format!("inline; filename=\"{stem}.pdf\""))
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, no-cache")
        .body(axum::body::Body::from(pdf))
        .map_err(|e| AppError::InternalError(format!("Failed to build response: {e}")))
}
