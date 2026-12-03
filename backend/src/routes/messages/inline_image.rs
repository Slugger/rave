//! Inline (cid:) images are kept in the cached HTML as data: URIs, so the mail
//! shows without another round trip. A data: URI has no name, though: "Save
//! image as" called every picture "download". The reader therefore points the
//! images at this route, which serves the same bytes from the cached body with
//! the attachment's own filename.

use std::sync::{Arc, LazyLock};

use axum::extract::{Path, Query};
use axum::http::{HeaderValue, header};
use axum::response::{IntoResponse, Response};
use axum::Extension;
use base64::Engine;
use regex::Regex;
use serde::Deserialize;

use super::cipher_for;
use super::types::AttachmentMeta;
use crate::auth::session::SessionState;
use crate::db;
use crate::error::AppError;
use crate::folder_cipher::FolderId;

/// The data: images the reader swaps for this route, in document order. The
/// frontend (EmailRenderer) counts with the same pattern.
static DATA_IMAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"data:(image/[\w.+-]+);base64,([A-Za-z0-9+/=]+)").expect("valid regex"));

#[derive(Deserialize)]
pub struct InlineQuery {
    /// Length of the base64 text, to check the n-th image is the one the reader saw.
    len: Option<usize>,
}

/// `GET /api/messages/:folder/:uid/inline/:n?len=` - the n-th data: image of the
/// cached HTML body, named after its attachment.
pub async fn inline_image(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path((folder_id, uid, n)): Path<(FolderId, u32, usize)>,
    Query(q): Query<InlineQuery>,
) -> Result<Response, AppError> {
    let folder = cipher_for(&session).decrypt(&folder_id)?;
    let cached = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::messages::get_cached_body(conn, &folder, uid)
    })
    .await
    .map_err(AppError::InternalError)?
    .ok_or_else(|| AppError::NotFound("Message body not cached".into()))?;
    let html = cached.html.unwrap_or_default();
    let attachments: Vec<AttachmentMeta> = cached
        .attachments_json
        .as_deref()
        .and_then(|j| serde_json::from_str(j).ok())
        .unwrap_or_default();

    let (content_type, bytes) = pick(&html, n, q.len)
        .ok_or_else(|| AppError::NotFound(format!("Inline image {n} not found")))?;
    let name = filename_for(&attachments, &content_type, bytes.len(), n);

    let mut res = axum::body::Body::from(bytes).into_response();
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&content_type) {
        h.insert(header::CONTENT_TYPE, v);
    }
    if let Ok(v) = HeaderValue::from_str(&content_disposition(&name)) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=86400"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    Ok(res)
}

/// The n-th data: image, or (when the length does not match, e.g. the reader's
/// copy of the HTML differs) the first one of the expected length.
fn pick(html: &str, n: usize, len: Option<usize>) -> Option<(String, Vec<u8>)> {
    let caps = DATA_IMAGE
        .captures_iter(html)
        .enumerate()
        .find(|(i, c)| *i == n && len.is_none_or(|l| c[2].len() == l))
        .map(|(_, c)| c)
        .or_else(|| {
            let l = len?;
            DATA_IMAGE.captures_iter(html).find(|c| c[2].len() == l)
        })?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(&caps[2]).ok()?;
    Some((caps[1].to_ascii_lowercase(), bytes))
}

/// The filename of the inline attachment with these bytes, else `image-N.ext`.
pub(crate) fn filename_for(attachments: &[AttachmentMeta], content_type: &str, size: usize, n: usize) -> String {
    let base_type = |t: &str| t.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    attachments
        .iter()
        .filter(|a| a.content_id.is_some() && a.size == size)
        .find(|a| base_type(&a.content_type) == content_type)
        .or_else(|| attachments.iter().find(|a| a.content_id.is_some() && a.size == size))
        .and_then(|a| a.filename.as_deref())
        .map(|f| f.chars().filter(|c| !c.is_ascii_control()).collect::<String>())
        .filter(|f| !f.trim().is_empty())
        .unwrap_or_else(|| format!("image-{}.{}", n + 1, extension_for(content_type)))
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
    format!("inline; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn att(name: &str, ct: &str, size: usize) -> AttachmentMeta {
        AttachmentMeta {
            id: "0".into(),
            filename: Some(name.into()),
            content_type: ct.into(),
            size,
            content_id: Some("x".into()),
            inline: true,
        }
    }

    #[test]
    fn picks_nth_and_checks_length() {
        let html = r#"<img src="data:image/png;base64,AQID"><img src="data:image/gif;base64,AQIDBA==">"#;
        assert_eq!(pick(html, 1, Some(8)).unwrap(), ("image/gif".into(), vec![1, 2, 3, 4]));
        // Index off by one but the length identifies it.
        assert_eq!(pick(html, 0, Some(8)).unwrap().1, vec![1, 2, 3, 4]);
        assert!(pick(html, 5, None).is_none());
    }

    #[test]
    fn names_from_attachment_or_fallback() {
        let a = [att("skärmbild.png", "image/png", 3)];
        assert_eq!(filename_for(&a, "image/png", 3, 0), "skärmbild.png");
        assert_eq!(filename_for(&a, "image/jpeg", 9, 1), "image-2.jpg");
    }

    #[test]
    fn disposition_has_utf8_name() {
        assert_eq!(
            content_disposition("bild å.png"),
            "inline; filename=\"bild _.png\"; filename*=UTF-8''bild%20%C3%A5.png"
        );
    }
}
