//! OAuth callbacks for sign-ins started in the Android app.
//!
//! Google refuses OAuth inside a WebView, so the app opens the provider's page
//! in a Custom Tab. The provider then returns to Rave's callback in that
//! Custom Tab, whose cookies are the browser's, not the WebView's: the nonce
//! and PKCE cookie set when the sign-in started is not there. For a state
//! started with `?app=1`, such a callback is not completed. It sends the code
//! and state on to the app (`se.sensnology.rave:/oauth-callback?code&state&path`,
//! with a "Back to Rave" page as fallback), and the app loads
//! `<origin><path>?code&state&from_app=1` in the WebView, where the cookie is
//! and the normal callback completes. A callback carrying `from_app=1` is
//! never bounced again: without the cookie there too, it fails with the
//! normal error instead of looping between the WebView and the app.
//!
//! A callback is never completed without the cookie. Both sign-ins (mail and
//! Google Calendar) use PKCE (S256) with the verifier kept only in that
//! HttpOnly cookie, so an intercepted code (e.g. by another app claiming the
//! scheme) cannot be exchanged.

use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};

/// The app's callback (its package name as a private-use URI scheme).
pub const APP_CALLBACK: &str = "se.sensnology.rave:/oauth-callback";

/// `?app=1` on the OAuth starts.
#[derive(serde::Deserialize, Default)]
pub struct AppQuery {
    #[serde(default)]
    pub app: Option<String>,
}

impl AppQuery {
    pub fn is_app(&self) -> bool {
        matches!(self.app.as_deref(), Some("1" | "true"))
    }
}

/// The marker the app adds when it reloads a bounced callback in its WebView.
pub fn is_from_app(from_app: Option<&str>) -> bool {
    matches!(from_app, Some("1" | "true"))
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Send a callback on to the app. `redirect_uri` is the callback URL the
/// provider was given; its path is where the app loads the callback again.
/// With `error` (the user cancelled) instead of a code, that is passed on.
pub fn bounce(redirect_uri: &str, code: Option<&str>, error: Option<&str>, state: &str) -> Response {
    let path = reqwest::Url::parse(redirect_uri).map(|u| u.path().to_string()).unwrap_or_default();
    let first = match (code, error) {
        (Some(code), _) => format!("code={}", enc(code)),
        (None, Some(error)) => format!("error={}", enc(error)),
        (None, None) => "error=failed".to_string(),
    };
    let target = format!("{APP_CALLBACK}?{first}&state={}&path={}", enc(state), enc(&path));
    let href = html_escape(&target);
    let page = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <title>Rave</title></head><body style=\"font-family:sans-serif;text-align:center;padding:3em 1em\">\
         <p>Sign-in done. Returning to the Rave app…</p><p><a href=\"{href}\">Back to Rave</a></p></body></html>"
    );
    (
        StatusCode::SEE_OTHER,
        [
            (header::LOCATION, target),
            (header::CONTENT_TYPE, "text/html; charset=utf-8".to_string()),
            (header::CACHE_CONTROL, "no-store".to_string()),
            (header::REFERRER_POLICY, "no-referrer".to_string()),
        ],
        page,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounces_code_state_and_callback_path_to_the_app() {
        let r = bounce("https://mail.example.com/rave/api/calendar/google/callback", Some("4/0A&b"), None, "m.abc");
        assert_eq!(r.status(), StatusCode::SEE_OTHER);
        let loc = r.headers()[header::LOCATION].to_str().unwrap();
        assert_eq!(loc, "se.sensnology.rave:/oauth-callback?code=4%2F0A%26b&state=m.abc&path=%2Frave%2Fapi%2Fcalendar%2Fgoogle%2Fcallback");
        let r = bounce("https://mail.example.com/api/fetch-accounts/oauth/microsoft/callback", None, Some("access_denied"), "m.x");
        assert!(r.headers()[header::LOCATION].to_str().unwrap().starts_with("se.sensnology.rave:/oauth-callback?error=access_denied&state=m.x&path="));
        assert!(AppQuery { app: Some("1".into()) }.is_app());
        assert!(!AppQuery::default().is_app());
        assert!(is_from_app(Some("1")));
        assert!(!is_from_app(None) && !is_from_app(Some("0")));
    }
}
