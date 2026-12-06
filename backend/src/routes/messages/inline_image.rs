//! `GET /api/inline/{key}/{part}/{filename}` - an inline (cid:) image of a
//! cached message, stored in `inline_parts` (see `crate::inline_parts`). The
//! filename in the path and in Content-Disposition gives "Save image as" the
//! attachment's own name.

use std::sync::Arc;

use axum::Extension;
use axum::extract::Path;
use axum::http::{HeaderValue, header};
use axum::response::{IntoResponse, Response};

use crate::auth::session::SessionState;
use crate::db;
use crate::error::AppError;

pub async fn inline_image(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path((key, part, _name)): Path<(String, u32, String)>,
) -> Result<Response, AppError> {
    if !crate::inline_parts::is_key(&key) {
        return Err(AppError::NotFound("Inline image not found".into()));
    }
    let stored = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::inline_parts::get(conn, &key, part)
    })
    .await
    .map_err(AppError::InternalError)?
    .ok_or_else(|| AppError::NotFound("Inline image not found".into()))?;
    let name = crate::inline_parts::display_name(stored.filename.as_deref(), &stored.content_type, part);

    let mut res = axum::body::Body::from(stored.data).into_response();
    let h = res.headers_mut();
    let content_type = if stored.content_type.starts_with("image/") { stored.content_type.as_str() } else { "application/octet-stream" };
    if let Ok(v) = HeaderValue::from_str(content_type) {
        h.insert(header::CONTENT_TYPE, v);
    }
    if let Ok(v) = HeaderValue::from_str(&content_disposition(&name)) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    // The key is a hash of the bytes: the response never changes.
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=31536000, immutable"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    Ok(res)
}

pub(crate) fn extension_for(content_type: &str) -> &'static str {
    match content_type {
        "image/jpeg" | "image/jpg" | "image/pjpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/bmp" => "bmp",
        "image/avif" => "avif",
        "image/x-icon" | "image/vnd.microsoft.icon" => "ico",
        "image/tiff" => "tif",
        _ => "png",
    }
}

/// `inline; filename="ascii fallback"; filename*=UTF-8''percent-encoded` so
/// names with å/ä/ö survive.
pub(crate) fn content_disposition(name: &str) -> String {
    disposition("inline", name)
}

/// `<kind>; filename="ascii fallback"; filename*=UTF-8''percent-encoded`
/// (`kind` is `inline` or `attachment`).
pub(crate) fn disposition(kind: &str, name: &str) -> String {
    let ascii: String = name
        .chars()
        .map(|c| if c.is_ascii() && c != '"' && c != '\\' && !c.is_ascii_control() { c } else { '_' })
        .collect();
    let mut encoded = String::new();
    for b in name.bytes() {
        if b.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&b) {
            encoded.push(b as char);
        } else {
            encoded.push_str(&format!("%{b:02X}"));
        }
    }
    format!("{kind}; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disposition_has_utf8_name() {
        assert_eq!(
            content_disposition("bild å.png"),
            "inline; filename=\"bild _.png\"; filename*=UTF-8''bild%20%C3%A5.png"
        );
    }
}
