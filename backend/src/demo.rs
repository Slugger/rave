//! `DEMO_MODE`: a public demo where anyone signs in to one shared, made-up
//! mailbox (deploy/demo). Visitors are assumed hostile, so the demo is closed
//! by default and opened route by route:
//!
//! - [`AppConfig::apply_demo_mode`](crate::config::AppConfig::apply_demo_mode)
//!   switches off every feature that reaches other servers (other accounts,
//!   OAuth, sending through other servers, the image proxy, push relays) or
//!   changes the account (password, administration, two-step verification).
//! - [`guard`] lets through only the changes listed in [`WRITES`]: anything
//!   else that is not a GET (uploads, imports, key and push registration,
//!   every route added later) is refused with 403 `DEMO_MODE`. Reads are open
//!   except those in [`READS_REFUSED`] (other visitors' sessions and devices,
//!   lookups on other servers). It also caps request bodies, limits sends,
//!   new drafts, searches and other changes per client address, and lets the
//!   pages be framed by `DEMO_FRAME_ANCESTORS`.
//! - [`DemoSink`] stands in for SMTP: a message "sent" is delivered over LMTP
//!   to recipients in the demo login's own domain (on the demo's Dovecot) and
//!   dropped for everyone else, so no mail ever leaves.

use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{FromRequestParts, Request};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::config::{AppConfig, DemoConfig};
use crate::smtp::client::{SendableMessage, SmtpClient, SmtpCredentials, SmtpError};

/// The error code of everything the demo refuses.
pub const DEMO_MODE: &str = "DEMO_MODE";
/// A demo rate limit or size cap.
pub const DEMO_LIMIT: &str = "DEMO_LIMIT";

/// What a change counts against.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Class {
    /// Any other change.
    Write,
    /// A message leaves (into the sink): send, send later, invitation answers.
    Send,
    /// A draft saved (only new drafts count; the body is capped).
    Draft,
    Search,
    /// A background job over many messages (merge tags, archive a folder as
    /// tags, restore a tag as a folder): [`JOBS_PER_HOUR`] per client. One
    /// runs at a time for the shared account anyway, and the demo mailbox is
    /// small and reset every hour, so a few are harmless.
    Job,
}

/// Tag jobs a client may start (or resume) per hour.
const JOBS_PER_HOUR: u32 = 3;

/// The changes the demo allows: method, path below `/api` with `*` for one
/// segment, and what they count against. Everything else that is not a read
/// is refused. Not here on purpose: uploads (draft attachments, contacts and
/// calendar imports, the share target), other accounts, sending through other
/// servers, PGP keys, push subscriptions, two-step verification, app tokens,
/// password change, signing other sessions out, administration, rebuilding
/// the search index, unsubscribing (it would contact the sender's server).
const WRITES: &[(Method, &str, Class)] = &[
    (Method::POST, "auth/login", Class::Write),
    (Method::POST, "auth/demo", Class::Write),
    (Method::POST, "auth/logout", Class::Write),
    (Method::DELETE, "auth/accounts/*", Class::Write),
    (Method::POST, "folders", Class::Write),
    (Method::PATCH, "folders/*", Class::Write),
    (Method::DELETE, "folders/*", Class::Write),
    (Method::PATCH, "folders/*/subscribe", Class::Write),
    (Method::POST, "folders/*/mark-all-read", Class::Write),
    (Method::POST, "messages/by-message-id", Class::Write),
    (Method::POST, "messages/*/*/report-spam", Class::Write),
    (Method::POST, "messages/*/*/report-ham", Class::Write),
    (Method::PATCH, "messages/*/*/flags", Class::Write),
    (Method::PATCH, "messages/*/flags/bulk", Class::Write),
    (Method::POST, "messages/move", Class::Write),
    (Method::POST, "messages/move/bulk", Class::Write),
    (Method::DELETE, "messages/*/*", Class::Write),
    (Method::POST, "messages/*/delete/bulk", Class::Write),
    (Method::POST, "messages/*/*/invite", Class::Send),
    (Method::POST, "messages/send", Class::Send),
    (Method::POST, "snooze", Class::Write),
    (Method::POST, "snooze/unsnooze", Class::Write),
    (Method::POST, "outbox", Class::Send),
    (Method::DELETE, "outbox/*", Class::Write),
    (Method::POST, "outbox/*/retry", Class::Send),
    (Method::POST, "outbox/*/send-now", Class::Send),
    (Method::POST, "drafts/reply-for", Class::Write),
    (Method::POST, "drafts/*", Class::Draft),
    (Method::DELETE, "drafts/*", Class::Write),
    (Method::DELETE, "drafts/*/attachments/*", Class::Write),
    (Method::POST, "search", Class::Search),
    (Method::POST, "search/recent", Class::Write),
    (Method::POST, "search/recent/remove", Class::Write),
    (Method::POST, "search/saved", Class::Write),
    (Method::PUT, "search/saved/*", Class::Write),
    (Method::DELETE, "search/saved/*", Class::Write),
    (Method::POST, "templates", Class::Write),
    (Method::PUT, "templates/*", Class::Write),
    (Method::DELETE, "templates/*", Class::Write),
    (Method::POST, "contact-groups", Class::Write),
    (Method::PUT, "contact-groups/*", Class::Write),
    (Method::DELETE, "contact-groups/*", Class::Write),
    (Method::POST, "contact-groups/*/members", Class::Write),
    (Method::DELETE, "contact-groups/*/members/*", Class::Write),
    (Method::POST, "tags", Class::Write),
    (Method::PUT, "tags/*", Class::Write),
    (Method::DELETE, "tags/*", Class::Write),
    (Method::POST, "tags/*/messages", Class::Write),
    (Method::POST, "tags/*/messages/bulk", Class::Write),
    (Method::DELETE, "tags/*/messages/*/*", Class::Write),
    (Method::POST, "tags/*/merge", Class::Job),
    (Method::POST, "tags/*/restore", Class::Job),
    (Method::POST, "folders/*/archive-as-tags", Class::Job),
    (Method::POST, "tag-jobs/*/resume", Class::Job),
    (Method::POST, "tag-jobs/*/cancel", Class::Write),
    (Method::DELETE, "tag-jobs/*", Class::Write),
    (Method::POST, "contacts", Class::Write),
    (Method::DELETE, "contacts/*", Class::Write),
    (Method::POST, "identities", Class::Write),
    (Method::PUT, "identities/*", Class::Write),
    (Method::DELETE, "identities/*", Class::Write),
    (Method::PUT, "settings/display", Class::Write),
    (Method::PUT, "settings/notifications", Class::Write),
    (Method::PUT, "settings/vacation", Class::Write),
    (Method::POST, "calendar/events", Class::Write),
    (Method::PUT, "calendar/events/*", Class::Write),
    (Method::DELETE, "calendar/events/*", Class::Write),
    (Method::POST, "calendar/events/*/respond", Class::Send),
    (Method::PUT, "calendar/settings", Class::Write),
    (Method::POST, "calendar/meeting-templates", Class::Write),
    (Method::DELETE, "calendar/meeting-templates/*", Class::Write),
    (Method::PUT, "calendar/stickers/*", Class::Write),
    (Method::DELETE, "calendar/stickers/*", Class::Write),
    (Method::POST, "filters", Class::Write),
    (Method::PUT, "filters/*", Class::Write),
    (Method::DELETE, "filters/*", Class::Write),
    (Method::POST, "filters/apply", Class::Write),
    (Method::POST, "filters/junk-sender", Class::Write),
    (Method::POST, "account/export-notice/dismiss", Class::Write),
];

/// Reads the demo refuses (path prefixes below `/api`): the shared account's
/// sessions and push devices would show other visitors' addresses and
/// browsers; the rest reaches other servers or belongs to refused features.
const READS_REFUSED: &[&str] = &[
    "auth/sessions",
    "admin",
    "push",
    "fetch-accounts",
    "calendar/google",
    "pgp/wkd",
    "mfa/passkeys",
    "tokens",
    "badge",
    "img",
    "link",
    "identities/smtp",
];

/// Shared state of [`guard`]: the settings and the rate counters.
pub struct DemoState {
    config: DemoConfig,
    frame_ancestors: Option<HeaderValue>,
    limiter: Limiter,
}

impl DemoState {
    /// `None` outside DEMO_MODE.
    pub fn new(config: &AppConfig) -> Option<Arc<Self>> {
        if !config.demo.mode {
            return None;
        }
        let list = frame_ancestors(&config.demo.frame_ancestors).unwrap_or_default();
        let frame_ancestors = (!list.is_empty())
            .then(|| HeaderValue::from_str(&format!("frame-ancestors 'self' {}", list.join(" "))).ok())
            .flatten();
        Some(Arc::new(Self { config: config.demo.clone(), frame_ancestors, limiter: Limiter::default() }))
    }

    /// The CSP directive for the pages: `'self'` and DEMO_FRAME_ANCESTORS.
    pub fn frame_ancestors_directive(&self) -> Option<&str> {
        self.frame_ancestors.as_ref().and_then(|v| v.to_str().ok())
    }
}

/// DEMO_FRAME_ANCESTORS as CSP sources: `https://host[:port]` (or
/// `http://localhost[:port]`, for trying it), separated by spaces or commas.
pub fn frame_ancestors(raw: &str) -> Result<Vec<String>, String> {
    raw.split([' ', ',']).filter(|s| !s.is_empty()).map(|origin| {
        let bad = || format!("DEMO_FRAME_ANCESTORS: `{origin}` is not an origin like https://docs.example.com");
        let (scheme, rest) = origin.split_once("://").ok_or_else(bad)?;
        let (host, port) = match rest.rsplit_once(':') {
            Some((h, p)) if !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()) => (h, Some(p)),
            _ => (rest, None),
        };
        let host_ok = !host.is_empty()
            && host.len() <= 253
            && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            && !host.starts_with(['.', '-']);
        let local = matches!(host, "localhost" | "127.0.0.1");
        if !host_ok || !(scheme == "https" || (scheme == "http" && local)) {
            return Err(bad());
        }
        Ok(match port {
            Some(p) => format!("{scheme}://{host}:{p}"),
            None => format!("{scheme}://{host}"),
        })
    }).collect()
}

fn refuse(status: StatusCode, code: &str, message: &str) -> Response {
    let body = serde_json::json!({ "error": { "code": code, "message": message, "status": status.as_u16() } });
    (status, [(header::CONTENT_TYPE, "application/json")], body.to_string()).into_response()
}

fn refused() -> Response {
    refuse(StatusCode::FORBIDDEN, DEMO_MODE, "Not available in the demo")
}

/// Whether `path` (segments) matches `pattern` (`*` is one segment).
fn matches(pattern: &str, path: &[&str]) -> bool {
    let p: Vec<&str> = pattern.split('/').collect();
    p.len() == path.len() && p.iter().zip(path).all(|(a, b)| *a == "*" || a == b)
}

/// What a change below `/api` counts against; `None`: refused.
fn write_class(method: &Method, path: &[&str]) -> Option<Class> {
    WRITES.iter().find(|(m, p, _)| m == method && matches(p, path)).map(|(_, _, c)| *c)
}

fn read_refused(path: &[&str]) -> bool {
    READS_REFUSED.iter().any(|prefix| {
        let p: Vec<&str> = prefix.split('/').collect();
        path.len() >= p.len() && p.iter().zip(path).all(|(a, b)| a == b)
    })
}

/// Middleware for the whole app in DEMO_MODE (see the module comment).
pub async fn guard(state: Arc<DemoState>, req: Request, next: Next) -> Response {
    let raw_path = req.uri().path().to_string();
    let segments: Vec<&str> = raw_path.split('/').filter(|s| !s.is_empty()).collect();
    let api = segments.first() == Some(&"api");
    let read = matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);

    // The Android share sheet posts files; there is nothing else outside /api to refuse.
    if segments.first() == Some(&"share-target") {
        return refused();
    }

    let mut req = req;
    if api {
        let path = &segments[1..];
        if read {
            if read_refused(path) {
                return refused();
            }
        } else {
            let Some(class) = write_class(req.method(), path) else {
                return refused();
            };
            let (mut parts, body) = req.into_parts();
            let crate::routes::ClientIp(ip) = crate::routes::ClientIp::from_request_parts(&mut parts, &()).await.unwrap_or_else(|e| match e {});

            // The body, read up to the cap (also without a Content-Length).
            let cap = if matches!(class, Class::Send | Class::Draft) {
                state.config.max_message_kb.min(state.config.max_body_kb)
            } else {
                state.config.max_body_kb
            } as usize
                * 1024;
            let bytes = match axum::body::to_bytes(body, cap).await {
                Ok(b) => b,
                Err(_) => return refuse(StatusCode::PAYLOAD_TOO_LARGE, DEMO_LIMIT, "Too large for the demo"),
            };

            let draft = (class == Class::Draft && path.len() == 2).then(|| path[1].to_string());
            if let Err(retry) = state.limiter.check(&state.config, ip, class, draft, Instant::now()) {
                let mut resp = refuse(StatusCode::TOO_MANY_REQUESTS, DEMO_LIMIT, "Demo limit reached; try again later");
                if let Ok(v) = HeaderValue::from_str(&retry.as_secs().max(1).to_string()) {
                    resp.headers_mut().insert(header::RETRY_AFTER, v);
                }
                return resp;
            }
            req = Request::from_parts(parts, Body::from(bytes));
        }
    } else if !read {
        return refused();
    }

    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();

    // Framing: only by DEMO_FRAME_ANCESTORS (the page CSP has them, see
    // csp.rs); a page without a CSP still gets the directive.
    if !api {
        headers.remove(header::X_FRAME_OPTIONS);
        if !headers.contains_key(header::CONTENT_SECURITY_POLICY) {
            let v = state.frame_ancestors.clone().unwrap_or(HeaderValue::from_static("frame-ancestors 'self'"));
            headers.insert(header::CONTENT_SECURITY_POLICY, v);
        }
    }

    // Cookies for a frame on another site (DEMO_COOKIE_SAMESITE).
    let samesite = state.config.cookie_samesite.trim().to_ascii_lowercase();
    if samesite != "strict" {
        let cookies: Vec<HeaderValue> = headers.get_all(header::SET_COOKIE).iter().cloned().collect();
        if !cookies.is_empty() {
            headers.remove(header::SET_COOKIE);
            for c in cookies {
                let rewritten = c.to_str().map(|s| rewrite_cookie(s, &samesite)).ok().and_then(|s| HeaderValue::from_str(&s).ok());
                headers.append(header::SET_COOKIE, rewritten.unwrap_or(c));
            }
        }
    }
    resp
}

/// A Set-Cookie value with `SameSite=Lax`, or `SameSite=None; Secure;
/// Partitioned` (CHIPS: kept per top-level site, so browsers that block
/// third-party cookies still keep it for the framing page).
fn rewrite_cookie(cookie: &str, samesite: &str) -> String {
    let attrs: Vec<&str> = cookie
        .split(';')
        .map(str::trim)
        .filter(|a| {
            let l = a.to_ascii_lowercase();
            !l.starts_with("samesite") && l != "secure" && l != "partitioned"
        })
        .collect();
    let mut out = attrs.join("; ");
    match samesite {
        "none" => out.push_str("; Secure; SameSite=None; Partitioned"),
        _ => {
            if cookie.to_ascii_lowercase().split(';').any(|a| a.trim() == "secure") {
                out.push_str("; Secure");
            }
            out.push_str("; SameSite=Lax");
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Rate limits
// ---------------------------------------------------------------------------

/// Most client keys counted at once; past it, after pruning, changes are
/// refused rather than letting the table grow without bound.
const MAX_KEYS: usize = 50_000;

/// Times of the counted changes (and the draft ids) per client and class.
type Windows = HashMap<(IpAddr, Class), VecDeque<(Instant, Option<String>)>>;

/// Sliding-window counters per client: an IPv4 address or an IPv6 /64.
#[derive(Default)]
struct Limiter {
    inner: Mutex<Windows>,
}

fn client_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V4(_) => ip,
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return IpAddr::V4(v4);
            }
            let s = v6.segments();
            IpAddr::V6(std::net::Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0))
        }
    }
}

impl Limiter {
    /// Count one change, or `Err(time to wait)`. A draft counts only the first
    /// time its id is seen in the window (autosave saves it again and again).
    fn check(&self, cfg: &DemoConfig, ip: IpAddr, class: Class, draft: Option<String>, now: Instant) -> Result<(), Duration> {
        let (limit, window) = match class {
            Class::Write => (cfg.writes_per_minute, Duration::from_secs(60)),
            Class::Send => (cfg.sends_per_hour, Duration::from_secs(3600)),
            Class::Draft => (cfg.drafts_per_hour, Duration::from_secs(3600)),
            Class::Search => (cfg.searches_per_minute, Duration::from_secs(60)),
            Class::Job => (JOBS_PER_HOUR, Duration::from_secs(3600)),
        };
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let key = (client_key(ip), class);
        if !map.contains_key(&key) && map.len() >= MAX_KEYS {
            map.retain(|_, q| q.back().is_some_and(|(t, _)| now.duration_since(*t) < Duration::from_secs(3600)));
            if map.len() >= MAX_KEYS {
                return Err(Duration::from_secs(60));
            }
        }
        let q = map.entry(key).or_default();
        while q.front().is_some_and(|(t, _)| now.duration_since(*t) >= window) {
            q.pop_front();
        }
        if let Some(id) = &draft
            && q.iter().any(|(_, d)| d.as_ref() == Some(id))
        {
            return Ok(());
        }
        if q.len() >= limit as usize {
            let oldest = q.front().map(|(t, _)| *t).unwrap_or(now);
            return Err(window.saturating_sub(now.duration_since(oldest)));
        }
        q.push_back((now, draft));
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

/// Body of `POST /api/auth/demo`.
#[derive(serde::Deserialize, Default)]
pub struct DemoLoginRequest {
    pub browser_id: Option<String>,
}

/// `POST /api/auth/demo`: sign in to the shared demo account (DEMO_USER)
/// without typing. 404 outside DEMO_MODE.
pub async fn demo_login(
    services: crate::routes::AppServices,
    client: crate::routes::sessions::Client,
    body: Option<axum::Json<DemoLoginRequest>>,
) -> Response {
    let demo = &services.config.demo;
    let (true, Some(user), Some(password)) = (demo.mode, demo.user.clone(), demo.password.clone()) else {
        return refuse(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found");
    };
    let browser_id = body.and_then(|b| b.0.browser_id);
    let request = crate::routes::auth::LoginRequest {
        email: user,
        password,
        remember: false,
        imap_host: None,
        imap_port: None,
        imap_tls: None,
        smtp_host: None,
        smtp_port: None,
        smtp_tls: None,
        browser_id,
        totp_code: None,
    };
    crate::routes::auth::login(services, client, axum::Json(request)).await
}

// ---------------------------------------------------------------------------
// Outgoing mail
// ---------------------------------------------------------------------------

/// Most local deliveries for one message.
const MAX_LOCAL_RECIPIENTS: usize = 5;

/// The demo's "SMTP server": delivers over LMTP (LMTP_HOST) to recipients in
/// the demo login's domain and drops everything else. It opens no other
/// connection, whatever the message or the credentials say.
pub struct DemoSink {
    lmtp: Option<(String, u16)>,
    local_domain: String,
}

impl DemoSink {
    pub fn new(config: &AppConfig) -> Self {
        let local_domain = config
            .demo
            .user
            .as_deref()
            .and_then(|u| u.rsplit_once('@'))
            .map(|(_, d)| d.to_ascii_lowercase())
            .unwrap_or_default();
        Self { lmtp: config.lmtp_host.clone().map(|h| (h, config.lmtp_port)), local_domain }
    }

    /// The bare addresses of the recipients that stay here.
    fn local_recipients(&self, message: &SendableMessage) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for raw in message.to.iter().chain(&message.cc).chain(&message.bcc) {
            let Ok(mb) = raw.parse::<lettre::message::Mailbox>() else { continue };
            let addr = mb.email.to_string().to_ascii_lowercase();
            if !self.local_domain.is_empty() && mb.email.domain().eq_ignore_ascii_case(&self.local_domain) && !out.contains(&addr) {
                out.push(addr);
            }
        }
        out.truncate(MAX_LOCAL_RECIPIENTS);
        out
    }
}

#[async_trait::async_trait]
impl SmtpClient for DemoSink {
    async fn send_message(&self, _creds: &SmtpCredentials, message: &SendableMessage) -> Result<String, SmtpError> {
        let from: lettre::message::Mailbox = message.from.parse().map_err(|_| SmtpError::InvalidAddress(message.from.clone()))?;
        for addr in message.to.iter().chain(&message.cc).chain(&message.bcc) {
            addr.parse::<lettre::message::Mailbox>().map_err(|_| SmtpError::InvalidAddress(addr.clone()))?;
        }
        let message_id = format!("<{}.demo@{}>", uuid::Uuid::new_v4(), from.email.domain());
        let local = self.local_recipients(message);
        if let Some((host, port)) = &self.lmtp
            && !local.is_empty()
        {
            let bytes = crate::routes::send::build_rfc822_bytes(message, &message_id).map_err(SmtpError::SendFailed)?;
            let sender = from.email.to_string();
            for rcpt in &local {
                match crate::fetch::lmtp::deliver(host, *port, &sender, rcpt, &bytes).await {
                    Ok(outcome) => tracing::info!(?outcome, "Demo: delivered locally"),
                    Err(e) => tracing::warn!(error = %e, "Demo: local delivery failed"),
                }
            }
        }
        let dropped = message.to.len() + message.cc.len() + message.bcc.len() - local.len();
        tracing::info!(local = local.len(), dropped, "Demo: message sent into the sink");
        Ok(message_id)
    }

    async fn test_login(&self, _creds: &SmtpCredentials) -> Result<(), SmtpError> {
        Err(SmtpError::SendFailed("Not available in the demo".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> DemoConfig {
        DemoConfig { mode: true, ..Default::default() }
    }

    fn seg(p: &str) -> Vec<&str> {
        p.split('/').filter(|s| !s.is_empty()).collect()
    }

    #[test]
    fn only_listed_changes_are_allowed() {
        assert_eq!(write_class(&Method::POST, &seg("messages/send")), Some(Class::Send));
        assert_eq!(write_class(&Method::POST, &seg("drafts/abc")), Some(Class::Draft));
        assert_eq!(write_class(&Method::POST, &seg("drafts/abc/attachments")), None);
        assert_eq!(write_class(&Method::POST, &seg("contacts/import")), None);
        assert_eq!(write_class(&Method::PUT, &seg("identities/3/smtp")), None);
        assert_eq!(write_class(&Method::POST, &seg("identities/smtp/test")), None);
        assert_eq!(write_class(&Method::POST, &seg("auth/sessions/sign-out-others")), None);
        assert_eq!(write_class(&Method::POST, &seg("something/new")), None);
        assert!(read_refused(&seg("auth/sessions")));
        assert!(!read_refused(&seg("auth/session")));
        assert!(read_refused(&seg("fetch-accounts/autoconfig")));
        assert!(!read_refused(&seg("folders")));
    }

    #[test]
    fn tag_jobs_are_allowed_a_few_times_an_hour() {
        assert_eq!(write_class(&Method::PUT, &seg("tags/sidebar")), Some(Class::Write));
        assert_eq!(write_class(&Method::POST, &seg("tags/t1/merge")), Some(Class::Job));
        assert_eq!(write_class(&Method::POST, &seg("tags/t1/restore")), Some(Class::Job));
        assert_eq!(write_class(&Method::POST, &seg("folders/f1/archive-as-tags")), Some(Class::Job));
        assert_eq!(write_class(&Method::POST, &seg("tag-jobs/j1/resume")), Some(Class::Job));
        assert_eq!(write_class(&Method::POST, &seg("tag-jobs/j1/cancel")), Some(Class::Write));
        assert_eq!(write_class(&Method::DELETE, &seg("tag-jobs/j1")), Some(Class::Write));
        let limiter = Limiter::default();
        let ip: IpAddr = "192.0.2.7".parse().unwrap();
        let now = Instant::now();
        for _ in 0..JOBS_PER_HOUR {
            assert!(limiter.check(&cfg(), ip, Class::Job, None, now).is_ok());
        }
        assert!(limiter.check(&cfg(), ip, Class::Job, None, now).is_err());
        assert!(limiter.check(&cfg(), ip, Class::Write, None, now).is_ok(), "other changes count apart");
    }

    #[test]
    fn frame_ancestors_are_plain_origins() {
        assert_eq!(frame_ancestors("https://docs.example.com, http://localhost:8099").unwrap(), vec!["https://docs.example.com", "http://localhost:8099"]);
        assert!(frame_ancestors("").unwrap().is_empty());
        for bad in ["*", "https://*.example.com", "http://docs.example.com", "https://a.example;script-src", "javascript:alert(1)", "https://"] {
            assert!(frame_ancestors(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn cookies_for_another_site() {
        let c = "rav_session_a=t; HttpOnly; SameSite=Strict; Path=/; Max-Age=60";
        assert_eq!(rewrite_cookie(c, "none"), "rav_session_a=t; HttpOnly; Path=/; Max-Age=60; Secure; SameSite=None; Partitioned");
        assert_eq!(rewrite_cookie("a=b; Secure; SameSite=Strict", "lax"), "a=b; Secure; SameSite=Lax");
    }

    #[tokio::test]
    async fn the_sink_keeps_mail_in_the_demo_domain() {
        let mut config: AppConfig = figment::Figment::new().extract().unwrap();
        config.demo = DemoConfig { mode: true, user: Some("alex@example.com".into()), ..Default::default() };
        let sink = DemoSink::new(&config);
        let creds = SmtpCredentials {
            host: "smtp.example.com".into(),
            connect_host: "smtp.example.com".into(),
            port: 587,
            tls: true,
            email: "alex@example.com".into(),
            password: "x".into(),
            tls_params: None,
            starttls: None,
            xoauth2: false,
        };
        let msg = SendableMessage {
            from: "alex@example.com".into(),
            to: vec!["Sam <sam@example.com>".into(), "someone@elsewhere.example".into()],
            cc: vec!["ALEX@Example.com".into()],
            bcc: vec!["x@example.org".into()],
            subject: "Hi".into(),
            text_body: "Hello".into(),
            html_body: None,
            in_reply_to: None,
            reply_to: None,
            references: None,
            attachments: vec![],
            auto_submitted: false,
            pgp: None,
            calendar: None,
        };
        assert_eq!(sink.local_recipients(&msg), vec!["sam@example.com", "alex@example.com"]);
        // No LMTP_HOST: nothing is delivered, the send still "works".
        assert!(sink.send_message(&creds, &msg).await.is_ok());
        let bad = SendableMessage { to: vec!["not an address".into()], ..msg };
        assert!(matches!(sink.send_message(&creds, &bad).await, Err(SmtpError::InvalidAddress(_))));
    }

    #[test]
    fn limits_per_client_and_window() {
        let mut c = cfg();
        c.sends_per_hour = 2;
        c.drafts_per_hour = 1;
        let l = Limiter::default();
        let t = Instant::now();
        let a: IpAddr = "203.0.113.5".parse().unwrap();
        let b: IpAddr = "203.0.113.6".parse().unwrap();
        assert!(l.check(&c, a, Class::Send, None, t).is_ok());
        assert!(l.check(&c, a, Class::Send, None, t).is_ok());
        assert!(l.check(&c, a, Class::Send, None, t).is_err());
        assert!(l.check(&c, b, Class::Send, None, t).is_ok(), "another client has its own count");
        assert!(l.check(&c, a, Class::Send, None, t + Duration::from_secs(3601)).is_ok(), "the window slides");
        // Saving the same draft again is free; a second new draft is not.
        assert!(l.check(&c, a, Class::Draft, Some("d1".into()), t).is_ok());
        assert!(l.check(&c, a, Class::Draft, Some("d1".into()), t).is_ok());
        assert!(l.check(&c, a, Class::Draft, Some("d2".into()), t).is_err());
        // One IPv6 /64 is one client.
        let x: IpAddr = "2001:db8:1:2::1".parse().unwrap();
        let y: IpAddr = "2001:db8:1:2:ffff::9".parse().unwrap();
        assert_eq!(client_key(x), client_key(y));
    }
}
