//! The MCP (Model Context Protocol) server: AI agents (Claude Desktop, Claude
//! Code, local models) help a user with their mail and calendar through
//! `POST /api/mcp`, with an app token that has MCP scopes (docs/mcp.md).
//!
//! - Streamable HTTP, stateless: every POST carries one JSON-RPC message and
//!   its bearer token; the answer is one JSON response (202 for
//!   notifications). `GET`/`DELETE` are 405: no server-initiated stream.
//!   Methods: `initialize`, `ping`, `tools/list`, `tools/call` and
//!   notifications. Implemented here rather than with the `rmcp` SDK, whose
//!   Host allow list, macros and fast-moving protocol default did not fit
//!   Rave's own auth, audit and rate limits (see docs/mcp.md).
//! - Auth: an app token (`crate::auth::app_tokens`) with at least one MCP
//!   scope. Badge tokens (`unread:read`) are refused. `tools/list` shows the
//!   tools the token's scopes allow; calling another is a tool error.
//! - The tools run the web app's own route handlers (`tools.rs`) as a
//!   session made for the request: the token's login with the password the
//!   background watch keeps (`BackgroundWatch::creds`). Without one, tools
//!   that need the mail server say so; index and calendar tools still work.
//! - Every tool call is written to the user's audit log (`db::mcp_audit`),
//!   limited per token (calls per minute, sends per hour), and mail content
//!   in results is wrapped as untrusted data.
//! - Off with `MCP_ENABLED=false` (404) and always in DEMO_MODE (403).

pub mod free_time;
pub mod reply_identity;
mod tools;

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::Extension;
use axum::body::Bytes;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use rand::RngCore;
use serde_json::{Value, json};

use crate::auth::app_tokens::{self, AppTokenState, BearerRefusal, VerifiedToken};
use crate::auth::session::SessionState;
use crate::imap::client::ImapCredentials;
use crate::routes::auth::json_error;
use crate::routes::{AppServices, ClientIp};

/// The protocol version answered unless the client asks for another one we know.
pub const PROTOCOL_VERSION: &str = "2025-06-18";
/// Versions whose subset used here (tools, no sessions) is the same.
const SUPPORTED_VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26"];
/// Largest request body.
const MAX_BODY: usize = 1024 * 1024;

/// Where the mail login of a user comes from (the background watch; tests
/// give their own).
pub type CredsSource = Arc<dyn Fn(&str) -> Option<ImapCredentials> + Send + Sync>;

/// Per-token limits.
#[derive(Debug, Clone, Copy)]
pub struct McpLimits {
    pub calls_per_minute: usize,
    pub sends_per_hour: usize,
}

impl Default for McpLimits {
    fn default() -> Self {
        Self { calls_per_minute: 60, sends_per_hour: 10 }
    }
}

/// Shared by the MCP routes (an `Extension`, in `AppServices`).
pub struct McpState {
    creds: CredsSource,
    pub limits: McpLimits,
    windows: Mutex<HashMap<(String, &'static str), VecDeque<Instant>>>,
}

impl Default for McpState {
    fn default() -> Self {
        Self::new(Arc::new(|user_hash: &str| crate::realtime::background::global().and_then(|w| w.creds(user_hash))))
    }
}

impl McpState {
    pub fn new(creds: CredsSource) -> Self {
        Self { creds, limits: McpLimits::default(), windows: Mutex::new(HashMap::new()) }
    }

    #[cfg(test)]
    pub fn with_limits(mut self, limits: McpLimits) -> Self {
        self.limits = limits;
        self
    }

    /// Count a use of `bucket` by a token: Err(wait) when `max` uses fall
    /// within `window` already (sliding window).
    fn take(&self, token: &str, bucket: &'static str, max: usize, window: Duration) -> Result<(), Duration> {
        let now = Instant::now();
        let mut map = self.windows.lock().unwrap();
        if map.len() > 10_000 {
            map.retain(|_, q| q.back().is_some_and(|t| now.duration_since(*t) < Duration::from_secs(3600)));
        }
        let q = map.entry((token.to_string(), bucket)).or_default();
        while q.front().is_some_and(|t| now.duration_since(*t) >= window) {
            q.pop_front();
        }
        if q.len() >= max {
            let oldest = *q.front().expect("max > 0 uses in the window");
            return Err(window.saturating_sub(now.duration_since(oldest)));
        }
        q.push_back(now);
        Ok(())
    }
}

fn unauthorized(scope_error: bool) -> Response {
    let (status, code, msg, www) = if scope_error {
        (
            StatusCode::FORBIDDEN,
            "INSUFFICIENT_SCOPE",
            "This token is not an MCP token; create one under Settings → AI agents",
            r#"Bearer realm="rave", error="insufficient_scope""#,
        )
    } else {
        (StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Invalid or revoked token", r#"Bearer realm="rave""#)
    };
    let mut resp = json_error(status, code, msg);
    resp.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static(www));
    resp
}

/// Refusals before any token is looked at: DEMO_MODE, MCP_ENABLED.
fn closed(services: &AppServices) -> Option<Response> {
    if services.config.demo.mode {
        return Some(json_error(StatusCode::FORBIDDEN, crate::demo::DEMO_MODE, "AI agents (MCP) are not available in the demo"));
    }
    if !services.config.mcp_enabled {
        return Some(json_error(StatusCode::NOT_FOUND, crate::error::codes::MCP_DISABLED, "AI agents (MCP) are turned off on this server"));
    }
    None
}

/// A browser page on another site must not reach the endpoint (DNS
/// rebinding): an `Origin` whose host is not the request's `Host` is refused.
/// MCP clients send no Origin.
fn foreign_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else { return false };
    let host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(header::HOST))
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let origin_host = url::Url::parse(origin).ok().map(|u| match (u.host_str(), u.port()) {
        (Some(h), Some(p)) => format!("{h}:{p}"),
        (Some(h), None) => h.to_string(),
        _ => String::new(),
    });
    origin_host.is_none_or(|o| !o.eq_ignore_ascii_case(host))
}

/// `GET` / `DELETE /api/mcp`: no server-initiated stream, no sessions.
pub async fn other_method(services: AppServices) -> Response {
    if let Some(resp) = closed(&services) {
        return resp;
    }
    let mut resp = StatusCode::METHOD_NOT_ALLOWED.into_response();
    resp.headers_mut().insert(header::ALLOW, HeaderValue::from_static("POST"));
    resp
}

fn rpc_result(id: &Value, result: Value) -> Response {
    axum::Json(json!({ "jsonrpc": "2.0", "id": id, "result": result })).into_response()
}

fn rpc_error(status: StatusCode, id: &Value, code: i64, message: &str) -> Response {
    (status, axum::Json(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }))).into_response()
}

/// `POST /api/mcp`
pub async fn post(
    headers: HeaderMap,
    ClientIp(ip): ClientIp,
    Extension(token_state): Extension<Arc<AppTokenState>>,
    services: AppServices,
    body: Bytes,
) -> Response {
    if let Some(resp) = closed(&services) {
        return resp;
    }
    if foreign_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "FORBIDDEN", "Requests from web pages on other sites are refused");
    }
    if let Some(v) = headers.get("mcp-protocol-version").and_then(|v| v.to_str().ok())
        && !SUPPORTED_VERSIONS.contains(&v.trim())
    {
        return json_error(StatusCode::BAD_REQUEST, "BAD_REQUEST", "Unsupported MCP-Protocol-Version");
    }
    let token = match app_tokens::verify_bearer(&headers, ip, &token_state, &services.server_db, &services.db_pool_manager).await {
        Ok(t) => t,
        Err(BearerRefusal::RateLimited) => {
            return json_error(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMITED", "Too many failed attempts; wait a few minutes");
        }
        Err(BearerRefusal::Invalid) => return unauthorized(false),
    };
    // A badge token is genuine but does not reach MCP (not a guess: not counted).
    if !app_tokens::is_mcp(&token.scope) {
        return unauthorized(true);
    }
    crate::routes::badge::touch(&services.server_db, &token.id).await;
    if body.len() > MAX_BODY {
        return rpc_error(StatusCode::PAYLOAD_TOO_LARGE, &Value::Null, -32600, "Request too large");
    }
    let msg: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(_) => return rpc_error(StatusCode::BAD_REQUEST, &Value::Null, -32700, "Parse error"),
    };
    let Some(obj) = msg.as_object() else {
        return rpc_error(StatusCode::BAD_REQUEST, &Value::Null, -32600, "One JSON-RPC message per request (no batches)");
    };
    let id = obj.get("id").cloned();
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        // A response or something else from the client: nothing to answer.
        return StatusCode::ACCEPTED.into_response();
    };
    let Some(id) = id else {
        // A notification (notifications/initialized, cancelled, ...).
        return StatusCode::ACCEPTED.into_response();
    };
    let params = obj.get("params").cloned().unwrap_or(Value::Null);

    // The agent counts as a client: the kept login is not dropped while it works.
    if let Some(watch) = crate::realtime::background::global() {
        watch.touch(&token.user_hash).await;
    }

    match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL_VERSION);
            let version = if SUPPORTED_VERSIONS.contains(&asked) { asked } else { PROTOCOL_VERSION };
            rpc_result(
                &id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "rave", "title": "Rave webmail", "version": env!("CARGO_PKG_VERSION") },
                    "instructions": tools::INSTRUCTIONS,
                }),
            )
        }
        "ping" => rpc_result(&id, json!({})),
        "tools/list" => rpc_result(&id, json!({ "tools": tools::list(&token.scope) })),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return rpc_error(StatusCode::OK, &id, -32602, "Missing tool name");
            };
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match call(&services, &token, name, args).await {
                Some(result) => rpc_result(&id, result),
                None => rpc_error(StatusCode::OK, &id, -32602, &format!("Unknown tool: {}", cut(name, 64))),
            }
        }
        _ => rpc_error(StatusCode::OK, &id, -32601, "Method not found"),
    }
}

#[cfg(test)]
pub fn tool_count() -> usize {
    tools::TOOLS.len()
}

#[cfg(test)]
pub fn send_delay_secs() -> i64 {
    tools::SEND_DELAY_SECS
}

/// What a tool hands back.
pub struct ToolOutput {
    pub text: String,
    /// Rows or messages it returned or acted on, for the audit log.
    pub count: Option<i64>,
}

/// A tool's refusal or failure, shown to the agent (`isError`).
#[derive(Debug)]
pub struct ToolError(pub String);

impl<T: Into<String>> From<T> for ToolError {
    fn from(s: T) -> Self {
        ToolError(s.into())
    }
}

/// The session a tool call runs as: the token's user, with the kept login.
pub struct ToolCtx {
    pub services: AppServices,
    pub session: SessionState,
}

fn session_for(token: &VerifiedToken, creds: Option<&ImapCredentials>, config: &crate::config::AppConfig) -> SessionState {
    let mut folder_key = [0u8; 32];
    rand::rng().fill_bytes(&mut folder_key);
    SessionState {
        account_id: format!("mcp-{}", token.id),
        email: creds.map_or_else(|| token.login.clone(), |c| c.email.clone()),
        password: creds.map(|c| c.password.clone()).unwrap_or_default(),
        user_hash: token.user_hash.clone(),
        imap_host: creds.map_or_else(|| config.imap_host.clone().unwrap_or_default(), |c| c.host.clone()),
        imap_port: creds.map_or(config.imap_port, |c| c.port),
        imap_tls: creds.map_or(config.tls_enabled, |c| c.tls),
        smtp_host: config.smtp_host.clone().unwrap_or_default(),
        smtp_port: config.smtp_port,
        smtp_tls: config.tls_enabled,
        last_accessed: Instant::now(),
        timeout_override: None,
        folder_key,
    }
}

fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

/// The arguments for the audit log: strings cut short, `body` only as its
/// length, nothing nested deeper than two levels.
pub fn summarize_args(args: &Value) -> String {
    fn walk(v: &Value, key: Option<&str>, depth: u8) -> Value {
        match v {
            Value::String(s) if key == Some("body") => json!(format!("[{} chars]", s.chars().count())),
            Value::String(s) => json!(cut(s, 80)),
            Value::Array(a) if depth < 2 => {
                let mut out: Vec<Value> = a.iter().take(20).map(|x| walk(x, None, depth + 1)).collect();
                if a.len() > 20 {
                    out.push(json!(format!("… {} more", a.len() - 20)));
                }
                Value::Array(out)
            }
            Value::Object(o) if depth < 2 => {
                Value::Object(o.iter().take(20).map(|(k, x)| (cut(k, 40), walk(x, Some(k), depth + 1))).collect())
            }
            Value::Array(_) | Value::Object(_) => json!("…"),
            other => other.clone(),
        }
    }
    cut(&walk(args, None, 0).to_string(), 1000)
}

async fn audit(services: &AppServices, token: &VerifiedToken, tool: &str, args: &Value, outcome: &Result<ToolOutput, ToolError>, started: Instant) {
    let entry = (
        chrono::Utc::now().timestamp(),
        token.id.clone(),
        token.name.clone(),
        cut(tool, 64),
        summarize_args(args),
        outcome.is_ok(),
        outcome.as_ref().ok().and_then(|o| o.count),
        outcome.as_ref().err().map(|e| cut(&e.0, 300)),
        i64::try_from(started.elapsed().as_millis()).unwrap_or(i64::MAX),
    );
    let result = crate::db::pool::with_user_db(&services.db_pool_manager, &token.user_hash, move |conn| {
        let (at, token_id, token_name, tool, args_summary, ok, result_count, error, duration_ms) = entry;
        crate::db::mcp_audit::record(
            conn,
            &crate::db::mcp_audit::NewEntry {
                at,
                token_id: &token_id,
                token_name: &token_name,
                tool: &tool,
                args_summary: &args_summary,
                ok,
                result_count,
                error: error.as_deref(),
                duration_ms,
            },
        )
    })
    .await;
    if let Err(e) = result {
        tracing::warn!(error = %e, "MCP: could not write the audit log");
    }
}

/// Run a tool for the token: scope, rate limits, audit. `None` for an unknown tool.
async fn call(services: &AppServices, token: &VerifiedToken, name: &str, args: Value) -> Option<Value> {
    let started = Instant::now();
    let def = tools::find(name);
    let outcome = match def {
        None => Err(ToolError(format!("Unknown tool: {}", cut(name, 64)))),
        Some(def) if !app_tokens::has_scope(&token.scope, def.scope) => Err(ToolError(format!(
            "This token does not have the scope {}. The user can create a token with it in Rave under Settings → AI agents.",
            def.scope
        ))),
        Some(def) => {
            let state = &services.mcp;
            let limited = state
                .take(&token.id, "call", state.limits.calls_per_minute, Duration::from_secs(60))
                .and_then(|()| {
                    if def.name == "send_draft" {
                        state.take(&token.id, "send", state.limits.sends_per_hour, Duration::from_secs(3600))
                    } else {
                        Ok(())
                    }
                });
            match limited {
                Err(wait) => Err(ToolError(format!("Rate limit for this token reached; try again in {} s.", wait.as_secs().max(1)))),
                Ok(()) => {
                    let creds = (state.creds)(&token.user_hash);
                    if def.needs_login && creds.is_none() {
                        Err(ToolError(
                            "Rave holds no mail login for this user right now (they have not had Rave open recently, or the server \
                             does not keep logins). Ask the user to sign in to Rave in a browser once, then try again."
                                .into(),
                        ))
                    } else {
                        let ctx = ToolCtx {
                            services: services.clone(),
                            session: session_for(token, creds.as_ref(), &services.config),
                        };
                        tools::run(def, &ctx, &args).await
                    }
                }
            }
        }
    };
    audit(services, token, name, &args, &outcome, started).await;
    def?;
    Some(match outcome {
        Ok(out) => json!({ "content": [{ "type": "text", "text": tools::cap_text(out.text) }], "isError": false }),
        Err(e) => json!({ "content": [{ "type": "text", "text": e.0 }], "isError": true }),
    })
}

/// `GET /api/mcp/audit?limit=N` (session): the latest tool calls, for Settings → AI agents.
pub async fn audit_log(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    axum::extract::Query(q): axum::extract::Query<AuditQuery>,
) -> Result<Response, crate::error::AppError> {
    if let Some(resp) = closed(&services) {
        return Ok(resp);
    }
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let entries = crate::db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
        crate::db::mcp_audit::recent(conn, limit)
    })
    .await
    .map_err(crate::error::AppError::InternalError)?;
    Ok(axum::Json(json!({ "entries": entries })).into_response())
}

#[derive(serde::Deserialize)]
pub struct AuditQuery {
    limit: Option<u32>,
}

#[cfg(test)]
mod unit_tests {
    use super::*;

    #[test]
    fn the_rate_window_slides() {
        let s = McpState::new(Arc::new(|_: &str| None));
        for _ in 0..3 {
            assert!(s.take("t", "call", 3, Duration::from_secs(60)).is_ok());
        }
        assert!(s.take("t", "call", 3, Duration::from_secs(60)).is_err());
        assert!(s.take("u", "call", 3, Duration::from_secs(60)).is_ok(), "per token");
        assert!(s.take("t", "send", 3, Duration::from_secs(60)).is_ok(), "per bucket");
        assert!(s.take("v", "call", 1, Duration::from_millis(1)).is_ok());
        std::thread::sleep(Duration::from_millis(5));
        assert!(s.take("v", "call", 1, Duration::from_millis(1)).is_ok(), "the window passed");
    }

    #[test]
    fn audit_summaries_hold_no_bodies() {
        let long = "x".repeat(500);
        let s = summarize_args(&json!({ "body": "Dear Bob, secret plans", "query": long, "uids": [1, 2, 3] }));
        assert!(!s.contains("secret"), "{s}");
        assert!(s.contains("[22 chars]"));
        assert!(s.len() < 200, "{s}");
        assert!(s.contains("[1,2,3]"));
    }

    #[test]
    fn origins_of_other_sites_are_refused() {
        let mut h = HeaderMap::new();
        assert!(!foreign_origin(&h), "no Origin: an MCP client");
        h.insert(header::HOST, HeaderValue::from_static("mail.example.com"));
        h.insert(header::ORIGIN, HeaderValue::from_static("https://mail.example.com"));
        assert!(!foreign_origin(&h));
        h.insert(header::ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(foreign_origin(&h));
        h.insert(header::ORIGIN, HeaderValue::from_static("null"));
        assert!(foreign_origin(&h));
    }
}
