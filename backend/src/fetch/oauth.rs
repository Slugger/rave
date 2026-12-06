//! OAuth 2.0 sign-in for other accounts at Google and Microsoft: IMAP then
//! logs in with SASL XOAUTH2 and an access token instead of a password.
//! Outlook.com / Hotmail accept nothing else for IMAP.
//!
//! - Offered only for providers the admin set up: Google with the calendar's
//!   OAuth client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
//!   `GOOGLE_REDIRECT_URI`; the same redirect URI, the callback hands mail
//!   sign-ins over here), Microsoft with `MICROSOFT_CLIENT_ID`,
//!   `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_REDIRECT_URI` (and
//!   `MICROSOFT_TENANT`, default `common`).
//! - Scopes: Google `https://mail.google.com/` (+ `openid email`);
//!   Microsoft `offline_access openid email
//!   https://outlook.office.com/IMAP.AccessAsUser.All
//!   https://outlook.office.com/SMTP.Send` (the token also sends mail for an
//!   identity that sends through the account, see `smtp::identity`).
//! - The refresh token is stored like a password (encrypted with the server
//!   key); access tokens are kept in memory and renewed when they are about to
//!   expire. Microsoft may hand out a new refresh token on renewal; it is saved.
//! - The `state` sent to the provider is sealed (with its own key, see
//!   `secret_box`) and holds the user, the provider, an expiry, a nonce also
//!   set as a cookie in the browser that started (so a link cannot attach
//!   someone else's account), and the options chosen in the form.
//! - PKCE (S256): the code verifier is kept in that HttpOnly cookie, never in
//!   the URL, so an intercepted code is useless. The cookie is cleared when the
//!   browser comes back.
//! - Started from the Android app (`?app=1`): the provider's page opens in a
//!   Custom Tab, which does not have the WebView's cookie. A callback there
//!   without the cookie, for a state started in the app, is not completed but
//!   bounced to the app (`crate::routes::oauth_bounce`), which loads it again
//!   in the WebView, where the cookie is. Nothing completes without it.
//! - One token renewal per account at a time; a rotated refresh token is
//!   stored only if the stored one is still the one renewed with.
//! - Microsoft calendars (`calendar::graph_accounts`): turning Calendar on
//!   signs in again with `https://graph.microsoft.com/Calendars.ReadWrite`
//!   added (incremental consent, same app). The code is redeemed for the
//!   Outlook resource as before; Graph access tokens come from refreshing the
//!   same refresh token with the Graph scope (Microsoft refresh tokens are
//!   not tied to one resource), cached apart from the mail token. A refused
//!   Graph refresh is the calendar's problem ("needs consent"), never the
//!   mail account's.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::{codes, now, FetchError, FetchService};
use crate::config::AppConfig;

/// How long a sign-in may take.
pub const STATE_TTL_SECS: i64 = 15 * 60;
/// States of mail sign-ins start with this (the Google callback is shared with calendars).
pub const STATE_PREFIX: &str = "m.";
pub const NONCE_COOKIE: &str = "rav_mail_oauth";

/// One OAuth provider for IMAP.
#[derive(Debug, Clone)]
pub struct Provider {
    pub id: &'static str,
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
    pub auth_url: String,
    pub token_url: String,
    pub scope: &'static str,
    pub imap_host: &'static str,
    pub imap_port: u16,
}

/// The providers this server offers.
pub fn providers(config: &AppConfig) -> Vec<Provider> {
    let set = |v: &Option<String>| v.clone().filter(|s| !s.trim().is_empty());
    let mut out = Vec::new();
    if let (Some(id), Some(secret), Some(redirect)) =
        (set(&config.google_client_id), set(&config.google_client_secret), set(&config.google_redirect_uri))
    {
        out.push(Provider {
            id: "google",
            client_id: id,
            client_secret: secret,
            redirect_uri: redirect,
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token_url: "https://oauth2.googleapis.com/token".into(),
            scope: "openid email https://mail.google.com/",
            imap_host: "imap.gmail.com",
            imap_port: 993,
        });
    }
    if let (Some(id), Some(secret), Some(redirect)) =
        (set(&config.microsoft_client_id), set(&config.microsoft_client_secret), set(&config.microsoft_redirect_uri))
    {
        let tenant = set(&config.microsoft_tenant).unwrap_or_else(|| "common".into());
        out.push(Provider {
            id: "microsoft",
            client_id: id,
            client_secret: secret,
            redirect_uri: redirect,
            auth_url: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize"),
            token_url: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"),
            scope: "offline_access openid email https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
            imap_host: "outlook.office365.com",
            imap_port: 993,
        });
    }
    out
}

/// The options chosen in the form before signing in.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Options {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub fetch_spam: bool,
    #[serde(default = "yes")]
    pub apply_filters: bool,
    #[serde(default)]
    pub cleanup_days: Option<u32>,
    #[serde(default)]
    pub backfill_days: Option<u32>,
    /// Receive: fetch mail from the account (off: only send through it).
    #[serde(default = "yes")]
    pub receive: bool,
    /// Local folder fetched mail goes into (None: INBOX).
    #[serde(default)]
    pub deliver_folder: Option<String>,
    /// Send through the account as its address.
    #[serde(default)]
    pub send: bool,
    /// Sender name of the account's identity.
    #[serde(default)]
    pub sender_name: String,
    /// Google: also the calendar, with the same sign-in.
    #[serde(default)]
    pub calendar: bool,
    /// The address to sign in as (adding mail to a calendar-only account).
    #[serde(default)]
    pub login_hint: Option<String>,
    /// "Import the whole account" was chosen: the card offers it (with the
    /// estimate) once the account is added.
    #[serde(default)]
    pub import_whole: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct State {
    pub user: String,
    pub provider: String,
    pub exp: i64,
    pub nonce: String,
    /// The user's login here (LMTP recipient).
    pub login: String,
    pub options: Options,
    /// Started in the Android app: a callback without the cookie is bounced
    /// to the app instead of failing.
    #[serde(default)]
    pub app: bool,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    expires_in: i64,
    refresh_token: Option<String>,
    id_token: Option<String>,
}

/// The address an ID token was issued for (taken from the token endpoint over
/// TLS, so its signature need not be checked).
pub fn id_token_email(id_token: &str) -> Option<String> {
    let payload = id_token.split('.').nth(1)?;
    let claims: serde_json::Value = serde_json::from_slice(&B64.decode(payload.trim_end_matches('=')).ok()?).ok()?;
    ["email", "preferred_username", "upn"]
        .iter()
        .find_map(|k| claims.get(*k).and_then(|v| v.as_str()))
        .filter(|e| e.contains('@'))
        .map(str::to_string)
}

fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

type TokenKey = (String, i64);

/// The resource an access token is for: the mail account's own (IMAP and
/// SMTP), or Microsoft Graph calendars.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Resource {
    Mail,
    Graph,
}

/// (user, account, resource) of a cached access token.
type ResourceKey = (String, i64, Resource);

/// Microsoft Graph's calendar scope, asked for when Calendar is turned on.
pub const GRAPH_CALENDAR_SCOPE: &str = "https://graph.microsoft.com/Calendars.ReadWrite";

/// Access tokens in memory: (user, account, resource) → (token, expires
/// at), and one renewal lock per account (shared by its resources, so
/// renewals of one refresh token never overlap).
#[derive(Default)]
pub struct TokenCache(
    Mutex<HashMap<ResourceKey, (String, i64)>>,
    Mutex<HashMap<TokenKey, Arc<tokio::sync::Mutex<()>>>>,
);

impl TokenCache {
    fn valid(&self, key: &TokenKey, resource: Resource) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .get(&(key.0.clone(), key.1, resource))
            .filter(|(_, exp)| *exp > now() + 120)
            .map(|(t, _)| t.clone())
    }

    fn put(&self, key: &TokenKey, resource: Resource, token: &str, expires_in: i64) {
        self.0.lock().unwrap().insert((key.0.clone(), key.1, resource), (token.into(), now() + expires_in.max(60)));
    }

    /// Forget an account's Graph token (consent withdrawn or refused).
    pub fn forget_graph(&self, user_hash: &str, account: i64) {
        self.0.lock().unwrap().remove(&(user_hash.to_string(), account, Resource::Graph));
    }

    fn renewal_lock(&self, key: &TokenKey) -> Arc<tokio::sync::Mutex<()>> {
        self.1.lock().unwrap().entry(key.clone()).or_default().clone()
    }

    /// Drop a shut-down user's tokens.
    pub fn forget_user(&self, user_hash: &str) {
        self.0.lock().unwrap().retain(|(u, _, _), _| u != user_hash);
        self.1.lock().unwrap().retain(|(u, _), _| u != user_hash);
    }
}

/// A PKCE code verifier (43 characters of base64url) and its S256 challenge.
pub fn pkce_pair() -> (String, String) {
    use rand::RngCore;
    use sha2::Digest;
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    let verifier = B64.encode(bytes);
    let challenge = B64.encode(sha2::Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

/// The cookie value: `<nonce>.<code verifier>` (neither has a dot).
pub fn cookie_value(nonce: &str, verifier: &str) -> String {
    format!("{nonce}.{verifier}")
}

impl FetchService {
    pub fn provider(&self, id: &str) -> Option<&Provider> {
        self.oauth.iter().find(|p| p.id == id)
    }

    /// The provider's login page for this user, and the value of the cookie
    /// (nonce and PKCE verifier) for the browser that starts.
    pub fn oauth_start(&self, provider: &str, user: &str, login: &str, options: Options, app: bool) -> Result<(String, String), FetchError> {
        let p = self.provider(provider).ok_or_else(|| FetchError::new(codes::INVALID, "This sign-in is not set up").with_detail("provider"))?;
        let (nonce, _) = pkce_pair();
        let (verifier, challenge) = pkce_pair();
        let state = State { user: user.into(), provider: p.id.into(), exp: now() + STATE_TTL_SECS, nonce: nonce.clone(), login: login.into(), options, app };
        let sealed = self.states.seal("oauth-state", &serde_json::to_vec(&state).expect("state json"));
        let sealed = format!("{STATE_PREFIX}{}", B64.encode(sealed));
        // One Google sign-in for mail and calendar when both are asked for;
        // Microsoft: consent for Graph calendars added to the mail scopes.
        let scope = if p.id == "google" && state.options.calendar {
            format!("{} {}", p.scope, crate::calendar::google::CALENDAR_SCOPE)
        } else if p.id == "microsoft" && state.options.calendar {
            format!("{} {GRAPH_CALENDAR_SCOPE}", p.scope)
        } else {
            p.scope.to_string()
        };
        let mut q = vec![
            ("client_id", p.client_id.as_str()),
            ("redirect_uri", p.redirect_uri.as_str()),
            ("response_type", "code"),
            ("scope", scope.as_str()),
            ("state", sealed.as_str()),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
        ];
        if let Some(hint) = state.options.login_hint.as_deref().filter(|h| h.contains('@')) {
            q.push(("login_hint", hint));
        }
        if p.id == "google" {
            // A refresh token every time, also when the account was connected before.
            q.extend([("access_type", "offline"), ("prompt", "consent select_account"), ("include_granted_scopes", "true")]);
        } else {
            q.push(("prompt", "select_account"));
        }
        let query: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", url_encode(v))).collect();
        Ok((format!("{}?{}", p.auth_url, query.join("&")), cookie_value(&nonce, &verifier)))
    }

    /// A genuine, recent state (whichever browser brings it).
    pub fn oauth_open_state(&self, state: &str) -> Option<State> {
        let raw = B64.decode(state.strip_prefix(STATE_PREFIX)?).ok()?;
        let (plain, _) = self.states.open("oauth-state", &raw)?;
        let st: State = serde_json::from_slice(&plain).ok()?;
        (st.exp >= now()).then_some(st)
    }

    /// A genuine, recent state that was issued to this browser (whose cookie
    /// holds its nonce), and the PKCE verifier from that cookie.
    pub fn oauth_verify_state(&self, state: &str, cookie: Option<&str>) -> Option<(State, String)> {
        let st = self.oauth_open_state(state)?;
        let (nonce, verifier) = cookie?.split_once('.')?;
        let same_browser = !nonce.is_empty() && nonce == st.nonce && !verifier.is_empty();
        (st.exp >= now() && same_browser).then(|| (st, verifier.to_string()))
    }

    async fn token_request(&self, p: &Provider, form: &[(&str, &str)]) -> Result<TokenResponse, FetchError> {
        let mut all = vec![("client_id", p.client_id.as_str()), ("client_secret", p.client_secret.as_str())];
        all.extend_from_slice(form);
        let body: Vec<String> = all.iter().map(|(k, v)| format!("{k}={}", url_encode(v))).collect();
        let resp = self
            .http
            .post(&p.token_url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body.join("&"))
            .send()
            .await
            .map_err(|e| FetchError::new(codes::PROTOCOL, "The sign-in service could not be reached").with_detail(e.to_string()))?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            // invalid_grant: revoked, expired, or the password changed.
            let code = if text.contains("invalid_grant") { codes::AUTH_FAILED } else { codes::PROTOCOL };
            let error = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
                .filter(|e| e.len() < 64 && e.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
            let detail = match error {
                Some(e) => format!("{status} {e}"),
                None => format!("{status}"),
            };
            return Err(FetchError::new(code, "The sign-in was not accepted; sign in again").with_detail(detail));
        }
        serde_json::from_str(&text).map_err(|e| FetchError::new(codes::PROTOCOL, "Unexpected answer from the sign-in service").with_detail(e.to_string()))
    }

    /// Exchange the code from the callback: (address, refresh token, access
    /// token, expires in). `calendar`: the sign-in also asked for Graph
    /// calendars (Microsoft), so the code is redeemed naming the mail
    /// resource's scopes (one resource per token).
    pub async fn oauth_exchange(&self, provider: &str, code: &str, verifier: &str, calendar: bool) -> Result<(String, String, String, i64), FetchError> {
        let p = self.provider(provider).ok_or_else(|| FetchError::new(codes::INVALID, "This sign-in is not set up"))?.clone();
        let mut form = vec![("grant_type", "authorization_code"), ("code", code), ("redirect_uri", p.redirect_uri.as_str()), ("code_verifier", verifier)];
        if calendar && p.id == "microsoft" {
            form.push(("scope", p.scope));
        }
        let t = self.token_request(&p, &form).await?;
        let email = t
            .id_token
            .as_deref()
            .and_then(id_token_email)
            .ok_or_else(|| FetchError::new(codes::PROTOCOL, "The sign-in did not say which address it is for"))?;
        let refresh = t
            .refresh_token
            .ok_or_else(|| FetchError::new(codes::PROTOCOL, "The sign-in gave no lasting access (no refresh token)"))?;
        Ok((email, refresh, t.access_token, t.expires_in))
    }

    pub fn cache_token(&self, user: &str, id: i64, token: &str, expires_in: i64) {
        self.tokens.put(&(user.into(), id), Resource::Mail, token, expires_in);
    }

    /// A valid access token for an OAuth account, renewed when needed. One
    /// renewal per account at a time: the others wait and take its token.
    pub async fn access_token(&self, user: &str, account: &crate::db::fetch_accounts::FetchAccount) -> Result<String, FetchError> {
        let key = (user.to_string(), account.id);
        if let Some(token) = self.tokens.valid(&key, Resource::Mail) {
            return Ok(token);
        }
        let lock = self.tokens.renewal_lock(&key);
        let _one = lock.lock().await;
        if let Some(token) = self.tokens.valid(&key, Resource::Mail) {
            return Ok(token);
        }
        // The stored refresh token as it is now (another renewal may have rotated it).
        let account = self.load(user, account.id).await?;
        let p = self
            .provider(&account.auth)
            .ok_or_else(|| FetchError::new(codes::AUTH_FAILED, "Sign-in with this provider is no longer set up on this server"))?
            .clone();
        let (refresh, legacy) = self.open_secret(user, &account)?;
        let t = self.token_request(&p, &[("grant_type", "refresh_token"), ("refresh_token", refresh.as_str())]).await?;
        self.keep_rotated(user, &account, &refresh, legacy, t.refresh_token.as_deref()).await;
        self.cache_token(user, account.id, &t.access_token, t.expires_in);
        Ok(t.access_token)
    }

    /// Store a refresh token the provider rotated, only if the stored one is
    /// still the one renewed with (compare-and-set: mail and calendar renew
    /// the same token).
    async fn keep_rotated(&self, user: &str, account: &crate::db::fetch_accounts::FetchAccount, refresh: &str, legacy: bool, new: Option<&str>) {
        match new.filter(|r| *r != refresh) {
            Some(rotated) => {
                if !self.store_secret(user, account.id, account.password_enc.clone(), rotated).await {
                    tracing::warn!(account = account.id, "Other accounts: refresh token changed meanwhile, rotated one not stored");
                }
            }
            None if legacy => {
                self.store_secret(user, account.id, account.password_enc.clone(), refresh).await;
            }
            None => {}
        }
    }

    /// A Microsoft Graph access token for a Microsoft account's calendars:
    /// its refresh token renewed with the Graph calendar scope. A refusal
    /// (consent missing or withdrawn, the grant revoked) is
    /// [`GraphTokenError::NeedsConsent`] and changes nothing about the mail
    /// account.
    pub async fn graph_access_token(&self, user: &str, account_id: i64) -> Result<String, GraphTokenError> {
        let key = (user.to_string(), account_id);
        if let Some(token) = self.tokens.valid(&key, Resource::Graph) {
            return Ok(token);
        }
        let lock = self.tokens.renewal_lock(&key);
        let _one = lock.lock().await;
        if let Some(token) = self.tokens.valid(&key, Resource::Graph) {
            return Ok(token);
        }
        let account = self.load(user, account_id).await.map_err(|e| GraphTokenError::Unavailable(e.to_string()))?;
        if account.auth != "microsoft" {
            return Err(GraphTokenError::NeedsConsent("not a Microsoft sign-in".into()));
        }
        let p = self.provider("microsoft").ok_or(GraphTokenError::NotSetUp)?.clone();
        let (refresh, legacy) = self.open_secret(user, &account).map_err(|_| GraphTokenError::NeedsConsent("unreadable".into()))?;
        let scope = format!("{GRAPH_CALENDAR_SCOPE} offline_access");
        let t = match self
            .token_request(&p, &[("grant_type", "refresh_token"), ("refresh_token", refresh.as_str()), ("scope", scope.as_str())])
            .await
        {
            Ok(t) => t,
            Err(e) => {
                let detail = e.detail.clone().unwrap_or_default();
                let refused = e.code == codes::AUTH_FAILED
                    || ["invalid_scope", "consent_required", "interaction_required", "unauthorized_client"].iter().any(|c| detail.contains(c));
                return Err(if refused { GraphTokenError::NeedsConsent(detail) } else { GraphTokenError::Unavailable(e.to_string()) });
            }
        };
        self.keep_rotated(user, &account, &refresh, legacy, t.refresh_token.as_deref()).await;
        self.tokens.put(&key, Resource::Graph, &t.access_token, t.expires_in);
        Ok(t.access_token)
    }
}

/// Why no Graph token could be had.
#[derive(Debug, Clone, PartialEq)]
pub enum GraphTokenError {
    /// The account has not granted calendar access (or no longer does):
    /// turning Calendar on again asks for it.
    NeedsConsent(String),
    /// The sign-in service failed or could not be reached: try later.
    Unavailable(String),
    /// Microsoft sign-in is not set up on this server.
    NotSetUp,
}

/// HTTP client for the token endpoints.
pub fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn svc_with_providers() -> FetchService {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(crate::db::pool::DbPoolManager::new(tmp.path().to_str().unwrap().into(), 2, Duration::from_secs(60), 10));
        let mut svc = super::super::fake::service(db, super::super::fake::FakeRemote::new(), None);
        svc.oauth = vec![
            Provider {
                id: "google",
                client_id: "cid".into(),
                client_secret: "sec".into(),
                redirect_uri: "https://rave.example/api/calendar/google/callback".into(),
                auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
                token_url: "https://oauth2.googleapis.com/token".into(),
                scope: "openid email https://mail.google.com/",
                imap_host: "imap.gmail.com",
                imap_port: 993,
            },
        ];
        svc
    }

    #[test]
    fn states_are_sealed_bound_to_the_browser_and_expire() {
        let svc = svc_with_providers();
        let opts = Options { fetch_spam: true, cleanup_days: Some(7), ..Options::default() };
        let (url, cookie) = svc.oauth_start("google", "ab12", "anna@here", opts.clone(), false).unwrap();
        assert!(url.starts_with("https://accounts.google.com/o/oauth2/v2/auth?client_id=cid&"));
        assert!(url.contains("scope=openid%20email%20https%3A%2F%2Fmail.google.com%2F"));
        assert!(url.contains("access_type=offline"));
        let state = url.split("state=").nth(1).unwrap().split('&').next().unwrap();
        let state = state.replace("%2E", ".");
        assert!(state.starts_with(STATE_PREFIX));
        let (st, verifier) = svc.oauth_verify_state(&state, Some(&cookie)).unwrap();
        assert_eq!((st.user.as_str(), st.provider.as_str(), st.options), ("ab12", "google", opts));
        // PKCE: the URL has the S256 challenge of the verifier the cookie keeps.
        use sha2::Digest;
        let challenge = B64.encode(sha2::Sha256::digest(verifier.as_bytes()));
        assert!(url.contains(&format!("code_challenge={challenge}&code_challenge_method=S256")));
        assert!(!url.contains(&verifier), "the verifier never travels in the URL");
        assert!(svc.oauth_verify_state(&state, Some("other.x")).is_none(), "another browser");
        assert!(svc.oauth_verify_state(&state, Some(cookie.split('.').next().unwrap())).is_none(), "no verifier");
        assert!(svc.oauth_verify_state(&state, None).is_none());
        assert!(!svc.oauth_open_state(&state).unwrap().app, "not started in the app");
        let (url, _) = svc.oauth_start("google", "ab12", "anna@here", Options::default(), true).unwrap();
        let state = url.split("state=").nth(1).unwrap().split('&').next().unwrap().replace("%2E", ".");
        assert!(svc.oauth_open_state(&state).unwrap().app);
        assert!(svc.oauth_open_state("m.garbage").is_none());
        assert!(svc.oauth_start("microsoft", "ab12", "a", Options::default(), false).is_err(), "not set up");
    }

    #[test]
    fn one_google_sign_in_for_mail_and_calendar() {
        let svc = svc_with_providers();
        let (url, _) = svc.oauth_start("google", "ab12", "anna@here", Options::default(), false).unwrap();
        assert!(!url.contains("auth%2Fcalendar"), "mail only: no calendar scope");
        let opts = Options { calendar: true, login_hint: Some("anna@gmail.com".into()), ..Options::default() };
        let (url, _) = svc.oauth_start("google", "ab12", "anna@here", opts, false).unwrap();
        assert!(url.contains("scope=openid%20email%20https%3A%2F%2Fmail.google.com%2F%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar&"));
        assert!(url.contains("login_hint=anna%40gmail.com"));
    }

    #[test]
    fn microsoft_calendar_asks_for_the_graph_scope_too() {
        let mut svc = svc_with_providers();
        svc.oauth.push(Provider {
            id: "microsoft",
            client_id: "mcid".into(),
            client_secret: "msec".into(),
            redirect_uri: "https://rave.example/api/fetch-accounts/oauth/microsoft/callback".into(),
            auth_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize".into(),
            token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token".into(),
            scope: "offline_access openid email https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send",
            imap_host: "outlook.office365.com",
            imap_port: 993,
        });
        let (url, _) = svc.oauth_start("microsoft", "ab12", "anna@here", Options::default(), false).unwrap();
        assert!(!url.contains("graph.microsoft.com"), "mail only: no calendar consent asked");
        let opts = Options { calendar: true, login_hint: Some("anna@outlook.example".into()), ..Options::default() };
        let (url, _) = svc.oauth_start("microsoft", "ab12", "anna@here", opts, false).unwrap();
        assert!(url.contains("SMTP.Send%20https%3A%2F%2Fgraph.microsoft.com%2FCalendars.ReadWrite&"), "{url}");
        assert!(url.contains("login_hint=anna%40outlook.example"));
    }

    #[test]
    fn id_token_addresses() {
        let claims = B64.encode(br#"{"email":"anna@gmail.com","sub":"1"}"#);
        assert_eq!(id_token_email(&format!("h.{claims}.s")).as_deref(), Some("anna@gmail.com"));
        let ms = B64.encode(br#"{"preferred_username":"bo@hotmail.com"}"#);
        assert_eq!(id_token_email(&format!("h.{ms}.s")).as_deref(), Some("bo@hotmail.com"));
        assert!(id_token_email("garbage").is_none());
    }
}
