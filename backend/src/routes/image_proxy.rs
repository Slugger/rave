use axum::extract::Path;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};

use crate::link_proxy::verify;

/// GET /api/img/{user}/{exp}/{sig}/{url} - serve a remote image through the privacy
/// proxy. Authorised by the HMAC signature (made when the message was rendered for
/// this user), not by the session cookie: the mail iframe is sandboxed and the
/// browser does not send the cookie with its image requests.
pub async fn serve(Path((user, exp, sig, u)): Path<(String, i64, String, String)>) -> Response {
    let Some(proxy) = crate::image_proxy::global() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let url = match verify(proxy.secret(), &u, exp, &sig, &user) {
        Ok(url) => url,
        Err(reason) => {
            tracing::debug!("Image proxy rejected: {reason}");
            return StatusCode::NOT_FOUND.into_response();
        }
    };
    match proxy.get(&user, &url).await {
        Ok((bytes, content_type)) => {
            let mut res = Response::new(axum::body::Body::from(bytes));
            let h = res.headers_mut();
            if let Ok(v) = HeaderValue::from_str(&content_type) {
                h.insert(header::CONTENT_TYPE, v);
            }
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=2592000, immutable"));
            h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
            // An SVG opened directly must not run script with this origin.
            h.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
            );
            res
        }
        Err(e) => {
            tracing::debug!(url = %url, error = %e, "Image proxy fetch failed");
            StatusCode::NOT_FOUND.into_response()
        }
    }
}
