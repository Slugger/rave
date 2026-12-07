//! Administration → Users: the administrators named in RAVE_ADMINS manage the
//! mail server's users through the user directory helper
//! (`USER_DIRECTORY_COMMAND`, see `users/directory.rs`).
//!
//! Every route checks RAVE_ADMINS again (never kept in the session), and,
//! with RAVE_ADMIN_REQUIRE_2FA (the default), that the administrator has
//! two-step verification: TOTP or a passkey (for two-step verification or
//! passwordless sign-in). That includes `reauth`: it is
//! only a step towards the other routes, which would refuse anyway, and
//! answering it would let a taken-over session test the administrator's
//! password for nothing in return. All but `reauth` need the administrator's
//! password (and a second factor, when enrolled: the TOTP code or a
//! second-factor passkey) entered within the last ten minutes. Each change is written to
//! the administrators' log; one-time passwords appear only in the response.
//!
//! Export and deletion reach the user's mail through Dovecot's doveadm API
//! (`users::doveadm`, `users::export`, `users::deletion`); without it they
//! answer 501 `MAIL_ACCESS_UNAVAILABLE`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Path, Query, Request};
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::auth::imap_auth::AuthResult;
use crate::auth::password_change::{self, ChangeError};
use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::db;
use crate::db::server;
use crate::error::codes;
use crate::mfa::totp;
use crate::routes::AppServices;
use crate::routes::auth::json_error;
use crate::users::deletion::{self, PurgeCtx};
use crate::users::doveadm::{Doveadm, DoveadmError};
use crate::users::export::{self, ExportPlan};
use crate::users::shutdown::{UserServices, delete_user_data, shutdown_user};

/// How long a re-authentication lasts.
pub const REAUTH_TTL: Duration = Duration::from_secs(10 * 60);
/// User additions and password resets per administrator in [`RATE_WINDOW`].
pub const RATE_LIMIT: usize = 10;
pub const RATE_WINDOW: Duration = Duration::from_secs(10 * 60);
/// Exports per administrator in [`RATE_WINDOW`]: each reads a whole mailbox.
pub const EXPORT_LIMIT: usize = 5;
/// How long the link to a prepared export works (once).
pub const EXPORT_TICKET_TTL: Duration = Duration::from_secs(60);
/// Characters of a one-time password (plus a dash between groups of four):
/// about 137 bits from an alphabet without look-alikes (0/O, 1/l/I).
const OTP_CHARS: usize = 24;
const OTP_ALPHABET: &[u8] = b"abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// In-memory state of the admin routes. Re-authentications are kept per
/// signed-in account (one per session) and are lost on restart, which only
/// means asking again.
#[derive(Debug, Default)]
pub struct AdminState {
    reauth: Mutex<HashMap<String, Instant>>,
    recent: Mutex<HashMap<String, Vec<Instant>>>,
    exports: ExportTickets,
}

/// Exports prepared by `start_export`, waiting for the browser to fetch
/// them (a download is a plain link, so it cannot carry the CSRF header;
/// the one-time ticket stands in for it).
#[derive(Default)]
struct ExportTickets(Mutex<HashMap<String, ExportTicket>>);

struct ExportTicket {
    account_id: String,
    plan: ExportPlan,
    created: Instant,
}

impl std::fmt::Debug for ExportTickets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ExportTickets({})", self.0.lock().map(|m| m.len()).unwrap_or(0))
    }
}

impl AdminState {
    fn stamp(&self, account_id: &str, at: Instant) {
        let mut map = self.reauth.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, t| t.elapsed() < REAUTH_TTL);
        map.insert(account_id.to_string(), at);
    }

    /// Pretend the account re-authenticated `ago`.
    #[cfg(test)]
    pub fn stamp_ago(&self, account_id: &str, ago: Duration) {
        self.stamp(account_id, Instant::now().checked_sub(ago).expect("clock far enough from boot"));
    }

    fn recently_authenticated(&self, account_id: &str) -> bool {
        self.reauth.lock().unwrap_or_else(|e| e.into_inner()).get(account_id).is_some_and(|t| t.elapsed() < REAUTH_TTL)
    }

    /// Count one addition, reset or deletion for `admin`; false when over the limit.
    fn take(&self, admin: &str) -> bool {
        self.take_kind(admin, "change", RATE_LIMIT)
    }

    fn take_kind(&self, admin: &str, kind: &str, limit: usize) -> bool {
        let mut map = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        let times = map.entry(format!("{kind}:{}", admin.to_lowercase())).or_default();
        times.retain(|t| t.elapsed() < RATE_WINDOW);
        if times.len() >= limit {
            return false;
        }
        times.push(Instant::now());
        true
    }

    fn add_ticket(&self, account_id: &str, plan: ExportPlan) -> String {
        let token: String = {
            let mut rng = rand::rng();
            (0..32).map(|_| format!("{:02x}", rng.random::<u8>())).collect()
        };
        let mut map = self.exports.0.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, t| t.created.elapsed() < EXPORT_TICKET_TTL);
        map.insert(token.clone(), ExportTicket { account_id: account_id.to_string(), plan, created: Instant::now() });
        token
    }

    /// The prepared export, once, for the session that prepared it.
    fn take_ticket(&self, token: &str, account_id: &str) -> Option<ExportPlan> {
        let mut map = self.exports.0.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, t| t.created.elapsed() < EXPORT_TICKET_TTL);
        if map.get(token).is_some_and(|t| t.account_id == account_id) {
            return map.remove(token).map(|t| t.plan);
        }
        None
    }
}

/// After `auth_guard`: a user directory is configured and the signed-in
/// account is named in RAVE_ADMINS, checked now.
pub async fn admin_guard(req: Request, next: Next) -> Response {
    let config = req.extensions().get::<Arc<AppConfig>>().cloned();
    let session = req.extensions().get::<SessionState>().cloned();
    let (Some(config), Some(session)) = (config, session) else {
        return json_error(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Invalid or expired session");
    };
    if config.user_directory_command.is_none() {
        return json_error(StatusCode::NOT_FOUND, codes::ADMIN_DISABLED, "Administration is not enabled on this server");
    }
    if !config.is_admin(&session.email) {
        return json_error(StatusCode::FORBIDDEN, codes::NOT_ADMIN, "Only administrators can do this");
    }
    if config.rave_admin_require_2fa {
        let Some(db_pool_manager) = req.extensions().get::<Arc<db::pool::DbPoolManager>>().cloned() else {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred");
        };
        if !has_second_factor(&db_pool_manager, &session.user_hash).await {
            return json_error(
                StatusCode::FORBIDDEN,
                codes::ADMIN_2FA_REQUIRED,
                "Administrators must turn on two-step verification (an authenticator app or a passkey) first",
            );
        }
    }
    next.run(req).await
}

/// TOTP enrolled or a passkey registered, second-factor or passwordless
/// (RAVE_ADMIN_REQUIRE_2FA). Read now, on every admin request, so turning it
/// off takes effect at once.
async fn has_second_factor(db_pool_manager: &Arc<db::pool::DbPoolManager>, user_hash: &str) -> bool {
    db::pool::with_user_db(db_pool_manager, user_hash, |conn| Ok(db::mfa::has_two_step(conn).unwrap_or(false)))
        .await
        .unwrap_or(false)
}

/// After `admin_guard`: the password was entered again within [`REAUTH_TTL`].
pub async fn require_recent_auth(req: Request, next: Next) -> Response {
    let fresh = match (req.extensions().get::<Arc<AdminState>>(), req.extensions().get::<SessionState>()) {
        (Some(state), Some(session)) => state.recently_authenticated(&session.account_id),
        _ => false,
    };
    if !fresh {
        return json_error(StatusCode::UNAUTHORIZED, codes::REAUTH_REQUIRED, "Enter your password again to continue");
    }
    next.run(req).await
}

#[derive(Deserialize)]
pub struct ReauthRequest {
    pub password: String,
    pub totp_code: Option<String>,
    /// A second-factor passkey's answer to `POST /api/mfa/second-factor/challenge`.
    #[serde(default)]
    pub passkey_assertion: Option<crate::routes::mfa::SecondFactorAssertion>,
}

enum TotpCheck {
    NotEnrolled,
    Missing,
    /// Only second-factor passkeys are enrolled and no answer was sent.
    PasskeyMissing,
    LockedOut,
    Ready { secret: String, code: String },
    Passkey(crate::routes::mfa::SecondFactorAssertion),
}

/// `POST /api/admin/reauth`: the administrator's current password, checked
/// over IMAP as a password change does, and their two-step code if enrolled.
pub async fn reauth(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Json(body): Json<ReauthRequest>,
) -> Response {
    if body.password.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "BAD_REQUEST", "The password is required");
    }
    let (db_pool_manager, mfa_crypto) = (services.db_pool_manager.clone(), services.mfa_crypto.clone());
    let code = body.totp_code.clone().filter(|c| !c.trim().is_empty());
    let assertion = body.passkey_assertion.clone();
    let check = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let totp_enrolled = db::mfa::is_totp_enrolled(conn).unwrap_or(false);
        let has_keys = db::mfa::count_second_factor_keys(conn).unwrap_or(0) > 0;
        if !totp_enrolled && !has_keys {
            return Ok(TotpCheck::NotEnrolled);
        }
        if totp::is_locked_out(conn).unwrap_or(false) {
            return Ok(TotpCheck::LockedOut);
        }
        if let Some(assertion) = assertion.filter(|_| has_keys) {
            return Ok(TotpCheck::Passkey(assertion));
        }
        if !totp_enrolled {
            return Ok(TotpCheck::PasskeyMissing);
        }
        Ok(match (code, crate::routes::auth::load_totp_secret(conn, &mfa_crypto)) {
            (None, _) => TotpCheck::Missing,
            (Some(_), None) => TotpCheck::LockedOut,
            (Some(code), Some(secret)) => TotpCheck::Ready { secret, code },
        })
    })
    .await
    .unwrap_or(TotpCheck::NotEnrolled);
    match check {
        TotpCheck::Missing => {
            return json_error(StatusCode::BAD_REQUEST, codes::TOTP_REQUIRED, "Enter the code from your authenticator app");
        }
        TotpCheck::PasskeyMissing => {
            return json_error(StatusCode::BAD_REQUEST, codes::PASSKEY_REQUIRED, "Confirm with your passkey");
        }
        TotpCheck::LockedOut => {
            return json_error(StatusCode::FORBIDDEN, "INVALID_CODE", "The code is not valid");
        }
        _ => {}
    }

    // A passkey's challenge is used up before the password is checked.
    let (check, passkey) = match check {
        TotpCheck::Passkey(assertion) => (
            TotpCheck::NotEnrolled,
            Some(crate::routes::mfa::check_second_factor(
                &services.passkey_service,
                &session.user_hash,
                crate::mfa::second_factor::Purpose::Reauth,
                assertion,
            )),
        ),
        other => (other, None),
    };

    match crate::routes::auth::verify_password(&session, &services.transport, &body.password).await {
        AuthResult::Success => {}
        AuthResult::InvalidCredentials => {
            tracing::warn!(admin = %session.email, "Admin re-authentication: wrong password");
            return json_error(StatusCode::FORBIDDEN, "INVALID_CURRENT_PASSWORD", "The current password is incorrect");
        }
        AuthResult::ServerUnreachable(e) => {
            return json_error(StatusCode::SERVICE_UNAVAILABLE, e.code(), &e.to_string());
        }
    }

    if let Some(verified) = passkey {
        let ok = crate::routes::mfa::settle_second_factor(&db_pool_manager, &session.user_hash, verified).await;
        if !matches!(ok, Ok(true)) {
            tracing::warn!(admin = %session.email, "Admin re-authentication: passkey not accepted");
            return json_error(StatusCode::FORBIDDEN, "INVALID_CODE", "The code is not valid");
        }
    }

    if let TotpCheck::Ready { secret, code } = check {
        let ok = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
            totp::verify_and_record(conn, &secret, &code)
        })
        .await;
        if !matches!(ok, Ok(true)) {
            tracing::warn!(admin = %session.email, "Admin re-authentication: wrong code");
            return json_error(StatusCode::FORBIDDEN, "INVALID_CODE", "The code is not valid");
        }
    }

    state.stamp(&session.account_id, Instant::now());
    (StatusCode::OK, Json(serde_json::json!({ "status": "ok", "validSeconds": REAUTH_TTL.as_secs() }))).into_response()
}

/// One line of the helper's `list`.
#[derive(Deserialize)]
struct DirectoryUser {
    username: String,
    #[serde(default)]
    disabled: bool,
}

#[derive(Deserialize)]
struct DirectoryList {
    users: Vec<DirectoryUser>,
}

/// A user as the administrator sees them.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUser {
    login: String,
    is_admin: bool,
    disabled: bool,
    disabled_at: Option<i64>,
    created_at: Option<i64>,
    created_by: Option<String>,
    last_login_at: Option<i64>,
    must_change_password: bool,
    /// Deleted at this time; the mail is kept until `purge_at`.
    deletion_pending_at: Option<i64>,
    purge_at: Option<i64>,
    /// Bytes of Rave's own data (database, search index, cached bodies).
    data_bytes: Option<u64>,
    /// Two-step verification (TOTP, a second-factor or a passwordless
    /// passkey) enrolled; `None` when it could not be read.
    two_step: Option<bool>,
}

fn helper_timeout(config: &AppConfig) -> Duration {
    Duration::from_secs(config.password_change_timeout_secs)
}

fn directory_error(e: ChangeError) -> Response {
    match e {
        ChangeError::Rejected => json_error(StatusCode::BAD_REQUEST, codes::INVALID_LOGIN, "The user directory refused the request"),
        ChangeError::UnknownUser => json_error(StatusCode::NOT_FOUND, codes::USER_NOT_FOUND, "No such user"),
        ChangeError::Exists => json_error(StatusCode::CONFLICT, codes::USER_EXISTS, "A user with this login exists already"),
        ChangeError::Failed(msg) => {
            tracing::error!(error = %msg, "User directory helper failed");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, codes::USER_DIRECTORY_FAILED, "The user directory could not be changed")
        }
    }
}

/// Run one request against the user directory (the command is there: the
/// admin guard checked, or the purge job's context).
pub(crate) async fn directory(config: &AppConfig, input: serde_json::Value) -> Result<String, ChangeError> {
    let command = config.user_directory_command.as_deref().unwrap_or_default();
    password_change::run_request(command, &input, helper_timeout(config)).await
}

/// Size of the user's data directory, and whether two-step verification is
/// enrolled (`db::mfa::has_two_step`), read
/// from their database opened read-only (no pool, no migration, nothing
/// created). `None` where it cannot be read.
fn user_stats(data_dir: &str, user_hash: &str) -> (Option<u64>, Option<bool>) {
    let dir = std::path::Path::new(data_dir).join(user_hash);
    if !dir.is_dir() {
        return (None, None);
    }
    let size = dir_size(&dir);
    let two_step = rusqlite::Connection::open_with_flags(
        dir.join("db.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()
    .and_then(|c| {
        let _ = c.busy_timeout(Duration::from_millis(500));
        db::mfa::has_two_step(&c).ok()
    });
    (Some(size), two_step)
}

fn dir_size(dir: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// `GET /api/admin/users`: the directory's users with what Rave knows of them.
pub async fn list_users(services: AppServices) -> Response {
    let config = services.config.clone();
    let listed = match directory(&config, serde_json::json!({ "op": "list" })).await {
        Ok(out) => out,
        Err(e) => return directory_error(e),
    };
    let listed: DirectoryList = match serde_json::from_str(&listed) {
        Ok(l) => l,
        Err(e) => return directory_error(ChangeError::Failed(format!("unreadable list: {e}"))),
    };
    let rows = match server::with_server_db(&services.server_db, server::list_users).await {
        Ok(rows) => rows,
        Err(e) => return directory_error(ChangeError::Failed(e)),
    };
    // One row per login whatever its case; the lower-case spelling wins
    // (the one LOGIN_CASE=lower records).
    let mut by_login: HashMap<String, server::ServerUser> = HashMap::new();
    for r in rows {
        let key = r.login.to_lowercase();
        if r.login == key || !by_login.contains_key(&key) {
            by_login.insert(key, r);
        }
    }
    let rows = by_login;

    let gate = services.db_pool_manager.gate().clone();
    let data_dir = config.data_dir.clone();
    let users = tokio::task::spawn_blocking(move || {
        listed
            .users
            .into_iter()
            .map(|u| {
                let login = u.username.to_lowercase();
                let row = rows.get(&login);
                let hash = row.map(|r| r.user_hash.clone()).unwrap_or_else(|| config.user_hash(&login));
                // A directory being deleted is not opened.
                let (data_bytes, two_step) = if gate.is_deleted(&hash) { (None, None) } else { user_stats(&data_dir, &hash) };
                AdminUser {
                    is_admin: config.is_admin(&login),
                    disabled: u.disabled || row.is_some_and(|r| r.disabled_at.is_some()),
                    disabled_at: row.and_then(|r| r.disabled_at),
                    created_at: row.and_then(|r| r.created_at),
                    created_by: row.and_then(|r| r.created_by.clone()),
                    last_login_at: row.and_then(|r| r.last_login_at),
                    must_change_password: row.is_some_and(|r| r.must_change_password),
                    deletion_pending_at: row.and_then(|r| r.deletion_pending_at),
                    purge_at: row.and_then(|r| r.deletion_pending_at).map(|at| deletion::purge_at(&config, at)),
                    data_bytes,
                    two_step,
                    login,
                }
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    let body = serde_json::json!({
        "users": users,
        // Export and deletion need the doveadm API.
        "mailAccess": Doveadm::from_config(&services.config).is_some(),
        "deleteGraceDays": services.config.user_delete_grace_days,
    });
    (StatusCode::OK, Json(body)).into_response()
}

/// A new one-time password from the OS-seeded CSPRNG, in groups of four.
pub fn one_time_password() -> String {
    let mut rng = rand::rng();
    let chars: Vec<char> =
        (0..OTP_CHARS).map(|_| OTP_ALPHABET[rng.random_range(0..OTP_ALPHABET.len())] as char).collect();
    chars.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-")
}

/// Write an action to the administrators' log (no secrets in it).
async fn log_action(services: &AppServices, admin: &str, action: &'static str, target: &str) {
    log_action_detail(services, admin, action, target, None).await;
}

async fn log_action_detail(services: &AppServices, admin: &str, action: &'static str, target: &str, detail: Option<String>) {
    let (admin, target) = (admin.to_string(), target.to_string());
    let now = chrono::Utc::now().timestamp();
    let logged = server::with_server_db(&services.server_db, move |c| {
        server::log_admin_action(c, now, &admin, action, Some(&target), detail.as_deref())
    })
    .await;
    if let Err(e) = logged {
        tracing::error!(error = %e, action, "Could not write the administrators' log");
    }
}

/// The login from a request, as the directory keeps it: trimmed, lower case,
/// nothing that could break a line of it (the helper checks the rest).
fn clean_login(raw: &str) -> Result<String, Box<Response>> {
    let login = raw.trim().to_lowercase();
    if login.is_empty() || login.len() > 254 || login.chars().any(|c| c == ':' || c == '/' || c.is_whitespace() || c.is_control()) {
        return Err(Box::new(json_error(StatusCode::BAD_REQUEST, codes::INVALID_LOGIN, "Not a valid login")));
    }
    Ok(login)
}

/// Not on oneself or another administrator (the command line can).
fn check_target(config: &AppConfig, session: &SessionState, login: &str) -> Result<(), Box<Response>> {
    if login == session.email.trim().to_lowercase() || config.is_admin(login) {
        return Err(Box::new(json_error(
            StatusCode::FORBIDDEN,
            codes::ADMIN_PROTECTED,
            "Administrators cannot do this to themselves or another administrator here",
        )));
    }
    Ok(())
}

fn rate_limited() -> Response {
    json_error(StatusCode::TOO_MANY_REQUESTS, codes::RATE_LIMITED, "Too many users added or reset; wait a few minutes")
}

/// The user's data directories: the one LOGIN_CASE gives first, then those
/// of other spellings the server database has seen.
async fn user_hashes(services: &AppServices, login: &str) -> Vec<String> {
    let l = login.to_string();
    let known = server::with_server_db(&services.server_db, move |c| server::hashes_for_login(c, &l))
        .await
        .unwrap_or_default();
    let mut hashes = vec![services.config.user_hash(login)];
    for h in known {
        if !hashes.contains(&h) {
            hashes.push(h);
        }
    }
    hashes
}

/// Sign the user out everywhere and stop their work (all spellings of the login).
async fn sign_out_user(services: &AppServices, login: &str) {
    let ctx = UserServices::from_app(services);
    for hash in user_hashes(services, login).await {
        shutdown_user(&ctx, &hash).await;
    }
}

#[derive(Deserialize)]
pub struct AddUserRequest {
    pub login: String,
}

fn one_time_response(status: StatusCode, login: &str, password: &str) -> Response {
    let mut resp = (status, Json(serde_json::json!({ "login": login, "password": password }))).into_response();
    // A password shown once must not be kept by a cache.
    resp.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    resp
}

/// `POST /api/admin/users`: add a user with a one-time password, returned
/// only here; they must choose their own at first sign-in.
pub async fn add_user(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Json(body): Json<AddUserRequest>,
) -> Response {
    let login = match clean_login(&body.login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if !state.take(&session.email) {
        return rate_limited();
    }
    let password = one_time_password();
    let input = serde_json::json!({ "op": "add", "username": login, "password": password });
    if let Err(e) = directory(&services.config, input).await {
        return directory_error(e);
    }
    let (l, hash, by, now) =
        (login.clone(), services.config.user_hash(&login), session.email.clone(), chrono::Utc::now().timestamp());
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::add_user(c, &l, &hash, &by, now)).await {
        tracing::error!(error = %e, "Could not record the new user in the server database");
    }
    let flags = services.db_pool_manager.flags();
    flags.set_must_change(&login, true);
    flags.set_disabled(&login, false);
    log_action(&services, &session.email, "add_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator added a user");
    one_time_response(StatusCode::CREATED, &login, &password)
}

/// `POST /api/admin/users/{login}/reset-password`: a new one-time password,
/// the user signed out everywhere and made to choose their own.
pub async fn reset_password(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(r) = check_target(&services.config, &session, &login) {
        return *r;
    }
    if !state.take(&session.email) {
        return rate_limited();
    }
    let password = one_time_password();
    let input = serde_json::json!({ "op": "set_password", "username": login, "password": password });
    if let Err(e) = directory(&services.config, input).await {
        return directory_error(e);
    }
    let (l, hash) = (login.clone(), services.config.user_hash(&login));
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::set_must_change(c, &l, &hash, true)).await {
        tracing::error!(error = %e, "Could not set must_change_password");
    }
    services.db_pool_manager.flags().set_must_change(&login, true);
    sign_out_user(&services, &login).await;
    log_action(&services, &session.email, "reset_password", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator reset a password");
    one_time_response(StatusCode::OK, &login, &password)
}

/// `POST /api/admin/users/{login}/reset-two-step`: remove the user's
/// two-step verification (TOTP, second-factor and passwordless passkeys,
/// passkey-only mode) when they lost their authenticator, so they can sign
/// in with their password and enrol again. Their sessions are kept. A user
/// who never signed in has nothing to reset (no data directory is made).
pub async fn reset_two_step(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(r) = check_target(&services.config, &session, &login) {
        return *r;
    }
    if !state.take(&session.email) {
        return rate_limited();
    }
    let gate = services.db_pool_manager.gate().clone();
    let mut removed = db::mfa::TwoStepReset::default();
    for hash in user_hashes(&services, &login).await {
        if gate.is_deleted(&hash) || !std::path::Path::new(&services.config.data_dir).join(&hash).is_dir() {
            continue;
        }
        match db::pool::with_user_db(&services.db_pool_manager, &hash, db::mfa::reset_two_step).await {
            Ok(r) => {
                removed.totp |= r.totp;
                removed.second_factor_keys += r.second_factor_keys;
                removed.passkeys += r.passkeys;
            }
            Err(e) => {
                tracing::error!(error = %e, user = %login, "Could not reset two-step verification");
                return json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred");
            }
        }
    }
    let detail = format!(
        "totp={} second_factor_passkeys={} passkeys={}",
        removed.totp, removed.second_factor_keys, removed.passkeys
    );
    log_action_detail(&services, &session.email, "reset_two_step", &login, Some(detail)).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator reset two-step verification");
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "reset",
            "totp": removed.totp,
            "secondFactorPasskeys": removed.second_factor_keys,
            "passkeys": removed.passkeys,
        })),
    )
        .into_response()
}

/// `POST /api/admin/users/{login}/disable`: no sign-in, signed out
/// everywhere; mail and data are kept and mail is still delivered.
pub async fn disable_user(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(r) = check_target(&services.config, &session, &login) {
        return *r;
    }
    if let Err(e) = directory(&services.config, serde_json::json!({ "op": "disable", "username": login })).await {
        return directory_error(e);
    }
    let (l, hash, now) = (login.clone(), services.config.user_hash(&login), chrono::Utc::now().timestamp());
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::set_disabled(c, &l, &hash, Some(now))).await {
        tracing::error!(error = %e, "Could not record the disabled user in the server database");
    }
    services.db_pool_manager.flags().set_disabled(&login, true);
    sign_out_user(&services, &login).await;
    log_action(&services, &session.email, "disable_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator disabled a user");
    (StatusCode::OK, Json(serde_json::json!({ "status": "disabled" }))).into_response()
}

/// `POST /api/admin/users/{login}/enable`: sign-in allowed again.
pub async fn enable_user(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(e) = directory(&services.config, serde_json::json!({ "op": "enable", "username": login })).await {
        return directory_error(e);
    }
    let (l, hash) = (login.clone(), services.config.user_hash(&login));
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::set_disabled(c, &l, &hash, None)).await {
        tracing::error!(error = %e, "Could not record the enabled user in the server database");
    }
    services.db_pool_manager.flags().set_disabled(&login, false);
    log_action(&services, &session.email, "enable_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator enabled a user");
    (StatusCode::OK, Json(serde_json::json!({ "status": "enabled" }))).into_response()
}

/// The doveadm API, or why export and deletion are not offered.
fn mail_access(config: &AppConfig) -> Result<Doveadm, Box<Response>> {
    Doveadm::from_config(config).ok_or_else(|| {
        Box::new(json_error(
            StatusCode::NOT_IMPLEMENTED,
            codes::MAIL_ACCESS_UNAVAILABLE,
            "This server cannot reach the mailboxes for export or deletion (DOVEADM_API_URL is not set)",
        ))
    })
}

fn doveadm_error(e: DoveadmError) -> Response {
    match e {
        DoveadmError::NoUser => json_error(StatusCode::NOT_FOUND, codes::USER_NOT_FOUND, "No such user"),
        e => {
            tracing::error!(error = %e, "doveadm API");
            json_error(StatusCode::BAD_GATEWAY, codes::MAIL_ACCESS_FAILED, "The mail server did not answer as expected")
        }
    }
}

/// `POST /api/admin/users/{login}/export`: gather what the export holds and
/// return a one-time ticket; the browser then downloads
/// `GET /api/admin/exports/{token}` within a minute.
pub async fn start_export(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    let doveadm = match mail_access(&services.config) {
        Ok(d) => d,
        Err(r) => return *r,
    };
    if !state.take_kind(&session.email, "export", EXPORT_LIMIT) {
        return json_error(StatusCode::TOO_MANY_REQUESTS, codes::RATE_LIMITED, "Too many exports; wait a few minutes");
    }
    // A directory being deleted is not read.
    let gate = services.db_pool_manager.gate().clone();
    let hashes: Vec<String> =
        user_hashes(&services, &login).await.into_iter().filter(|h| !gate.is_deleted(h)).collect();
    let plan = match ExportPlan::gather(&doveadm, &login, &services.config.data_dir, &hashes).await {
        Ok(p) => p,
        Err(e) => return doveadm_error(e),
    };
    let file_name = plan.file_name();
    let token = state.add_ticket(&session.account_id, plan);
    (StatusCode::OK, Json(serde_json::json!({ "token": token, "fileName": file_name }))).into_response()
}

/// `GET /api/admin/exports/{token}`: the `.tar.gz`, made while it is sent.
/// Logged, and shown to the user, when the download starts.
pub async fn download_export(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Path(token): Path<String>,
) -> Response {
    let Some(plan) = state.take_ticket(&token, &session.account_id) else {
        return json_error(StatusCode::NOT_FOUND, codes::EXPORT_EXPIRED, "This export link has expired; start the export again");
    };
    let (login, file_name) = (plan.login.clone(), plan.file_name());
    let (l, hash, at) = (login.clone(), services.config.user_hash(&login), plan.at.timestamp());
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::set_export_notice(c, &l, &hash, at)).await {
        tracing::error!(error = %e, "Could not record the export notice");
    }
    log_action(&services, &session.email, "export_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator exported a mailbox");
    let headers = [
        (axum::http::header::CONTENT_TYPE, "application/gzip".to_string()),
        (axum::http::header::CONTENT_DISPOSITION, format!("attachment; filename=\"{file_name}\"")),
        (axum::http::header::CACHE_CONTROL, "no-store".to_string()),
    ];
    (StatusCode::OK, headers, export::body(plan)).into_response()
}

#[derive(Deserialize)]
pub struct ConfirmRequest {
    /// The login typed again by the administrator.
    #[serde(default)]
    pub confirm: String,
}

fn check_confirm(login: &str, body: &ConfirmRequest) -> Result<(), Box<Response>> {
    if body.confirm.trim().to_lowercase() != login {
        return Err(Box::new(json_error(
            StatusCode::BAD_REQUEST,
            codes::CONFIRMATION_MISMATCH,
            "Type the user's login to confirm",
        )));
    }
    Ok(())
}

/// When the user was deleted, if they are waiting for the purge.
async fn pending_since(services: &AppServices, login: &str) -> Result<Option<i64>, Box<Response>> {
    let l = login.to_string();
    server::with_server_db(&services.server_db, move |c| server::deletion_pending(c, &l)).await.map_err(|e| {
        tracing::error!(error = %e, "Could not read the server database");
        Box::new(json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred"))
    })
}

/// `POST /api/admin/users/{login}/delete` with `{"confirm": login}`: sign-in
/// off, signed out everywhere, Rave's data removed now; the mail is kept for
/// USER_DELETE_GRACE_DAYS (restorable), then purged by the daily job.
pub async fn delete_user(
    Extension(session): Extension<SessionState>,
    Extension(state): Extension<Arc<AdminState>>,
    services: AppServices,
    Path(login): Path<String>,
    Json(body): Json<ConfirmRequest>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(r) = check_target(&services.config, &session, &login).and_then(|_| check_confirm(&login, &body)) {
        return *r;
    }
    // Without the API the mail could never be purged.
    if let Err(r) = mail_access(&services.config) {
        return *r;
    }
    match pending_since(&services, &login).await {
        Ok(Some(_)) => return json_error(StatusCode::CONFLICT, codes::DELETION_PENDING, "This user is already deleted"),
        Ok(None) => {}
        Err(r) => return *r,
    }
    if !state.take(&session.email) {
        return rate_limited();
    }
    if let Err(e) = directory(&services.config, serde_json::json!({ "op": "disable", "username": login })).await {
        return directory_error(e);
    }
    let (l, hash, now) = (login.clone(), services.config.user_hash(&login), chrono::Utc::now().timestamp());
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::mark_deletion(c, &l, &hash, now)).await {
        // Sign-in is off in the directory; without the mark there is no purge.
        tracing::error!(error = %e, "Could not mark the user for deletion");
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred");
    }
    services.db_pool_manager.flags().set_disabled(&login, true);
    let ctx = UserServices::from_app(&services);
    for hash in user_hashes(&services, &login).await {
        if let Err(e) = delete_user_data(&ctx, &hash).await {
            tracing::error!(error = %e, "Could not remove a deleted user's Rave data");
        }
    }
    let purge_at = deletion::purge_at(&services.config, now);
    let detail = format!("mail kept until {}", chrono::DateTime::from_timestamp(purge_at, 0).unwrap_or_default().format("%Y-%m-%d"));
    log_action_detail(&services, &session.email, "delete_user", &login, Some(detail)).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator deleted a user (mail kept for the grace period)");
    let body = serde_json::json!({ "status": "pending", "deletionPendingAt": now, "purgeAt": purge_at });
    (StatusCode::OK, Json(body)).into_response()
}

/// `POST /api/admin/users/{login}/restore`: undo a deletion within the
/// grace period. Sign-in works again and the mail is as it was; Rave's data
/// starts fresh (it was removed at the deletion).
pub async fn restore_user(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(login): Path<String>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    match pending_since(&services, &login).await {
        Ok(Some(_)) => {}
        Ok(None) => return json_error(StatusCode::CONFLICT, codes::NOT_PENDING, "This user is not waiting for deletion"),
        Err(r) => return *r,
    }
    if let Err(e) = directory(&services.config, serde_json::json!({ "op": "enable", "username": login })).await {
        return directory_error(e);
    }
    let l = login.clone();
    if let Err(e) = server::with_server_db(&services.server_db, move |c| server::clear_deletion(c, &l)).await {
        tracing::error!(error = %e, "Could not clear the deletion mark");
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred");
    }
    services.db_pool_manager.flags().set_disabled(&login, false);
    log_action(&services, &session.email, "restore_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator restored a deleted user");
    (StatusCode::OK, Json(serde_json::json!({ "status": "restored" }))).into_response()
}

/// `POST /api/admin/users/{login}/purge` with `{"confirm": login}`: a deleted
/// user's mail and login removed now instead of after the grace period.
pub async fn purge_user(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path(login): Path<String>,
    Json(body): Json<ConfirmRequest>,
) -> Response {
    let login = match clean_login(&login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if let Err(r) = check_target(&services.config, &session, &login).and_then(|_| check_confirm(&login, &body)) {
        return *r;
    }
    if let Err(r) = mail_access(&services.config) {
        return *r;
    }
    let Some(ctx) = PurgeCtx::new(services.config.clone(), services.server_db.clone(), services.db_pool_manager.clone())
    else {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred");
    };
    match pending_since(&services, &login).await {
        Ok(Some(_)) => {}
        Ok(None) => return json_error(StatusCode::CONFLICT, codes::NOT_PENDING, "Delete the user first"),
        Err(r) => return *r,
    }
    if let Err(e) = deletion::purge_user(&ctx, &login).await {
        tracing::error!(user = %login, error = %e, "Purge failed");
        return json_error(StatusCode::BAD_GATEWAY, codes::MAIL_ACCESS_FAILED, "The mail could not be removed; the user stays deleted");
    }
    log_action(&services, &session.email, "purge_user", &login).await;
    tracing::info!(admin = %session.email, user = %login, "Administrator purged a deleted user");
    (StatusCode::OK, Json(serde_json::json!({ "status": "purged" }))).into_response()
}

#[derive(Deserialize)]
pub struct LogQuery {
    pub limit: Option<u32>,
}

/// `GET /api/admin/log?limit=`: the latest entries, newest first.
pub async fn admin_log(services: AppServices, Query(q): Query<LogQuery>) -> Response {
    let limit = q.limit.unwrap_or(100).clamp(1, 1000);
    match server::with_server_db(&services.server_db, move |c| server::list_admin_log(c, limit)).await {
        Ok(entries) => (StatusCode::OK, Json(serde_json::json!({ "entries": entries }))).into_response(),
        Err(e) => {
            tracing::error!(error = %e, "Could not read the administrators' log");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal error occurred")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_time_passwords_are_long_and_distinct() {
        let a = one_time_password();
        let b = one_time_password();
        assert_ne!(a, b);
        assert_eq!(a.replace('-', "").chars().count(), OTP_CHARS);
        assert!(a.replace('-', "").bytes().all(|c| OTP_ALPHABET.contains(&c)));
        assert_eq!(a.split('-').count(), OTP_CHARS / 4);
    }

    #[test]
    fn rate_limit_per_admin() {
        let s = AdminState::default();
        for _ in 0..RATE_LIMIT {
            assert!(s.take("anna@example.com"));
        }
        assert!(!s.take("Anna@example.com"));
        assert!(s.take("bob@example.com"));
    }

    #[test]
    fn reauth_expires() {
        let s = AdminState::default();
        assert!(!s.recently_authenticated("acc"));
        s.stamp_ago("acc", Duration::from_secs(60));
        assert!(s.recently_authenticated("acc"));
        s.stamp_ago("acc", REAUTH_TTL + Duration::from_secs(1));
        assert!(!s.recently_authenticated("acc"));
    }
}
