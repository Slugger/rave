//! Settings → Mail → Other accounts (see `crate::fetch`).
//!
//! - `GET /api/fetch-accounts`: the accounts (never their passwords) with status
//! - `GET /api/fetch-accounts/autoconfig?email=`: find the IMAP server of an address
//! - `POST /api/fetch-accounts/test`: log in and list folders, without saving
//! - `POST /api/fetch-accounts`, `PUT|DELETE /api/fetch-accounts/{id}`
//! - `POST /api/fetch-accounts/{id}/fetch`: fetch now
//! - `POST /api/fetch-accounts/{id}/cleanup`: preview (`execute: false`) or run a cleanup
//!
//! All answer 404 `FETCH_DISABLED` when the server has the feature off.

use std::sync::Arc;

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::db;
use crate::db::fetch_accounts::{AccountFields, FetchAccount};
use crate::error::AppError;
use crate::fetch::remote::{RemoteLogin, Security};
use crate::fetch::{codes, FetchError, FetchService};
use crate::imap::client::ImapCredentials;

type Fetch = Extension<Option<Arc<FetchService>>>;

fn service(fetch: Option<Arc<FetchService>>) -> Result<Arc<FetchService>, AppError> {
    fetch.ok_or_else(|| AppError::NotFound("Other accounts are turned off on this server".into()).with_code(codes::DISABLED))
}

/// Remember the session's login, for APPEND while no background login is kept.
fn note(svc: &FetchService, session: &SessionState) {
    svc.note_session(
        &session.user_hash,
        ImapCredentials {
            host: session.imap_host.clone(),
            port: session.imap_port,
            tls: session.imap_tls,
            email: session.email.clone(),
            password: session.password.clone(),
        },
    );
}

/// An account as the browser sees it: no password.
#[derive(Debug, Serialize)]
pub struct AccountView {
    pub id: i64,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub username: String,
    pub auth: String,
    pub fetch_spam: bool,
    pub enabled: bool,
    pub apply_filters: bool,
    pub cleanup_days: Option<u32>,
    /// Existing mail was asked for and is still being fetched.
    pub backfill_pending: bool,
    pub last_ok_at: Option<i64>,
    pub last_error: Option<String>,
    pub last_error_code: Option<String>,
    pub last_error_at: Option<i64>,
    pub last_cleanup_at: Option<i64>,
    pub last_cleanup_moved: Option<u32>,
    pub fetched_today: u32,
}

/// Start of today, server time (Unix seconds).
pub fn start_of_today() -> i64 {
    use chrono::{Local, TimeZone};
    let midnight = Local::now().date_naive().and_hms_opt(0, 0, 0).unwrap();
    Local.from_local_datetime(&midnight).earliest().map(|d| d.timestamp()).unwrap_or(0)
}

pub fn view(a: FetchAccount, fetched_today: u32) -> AccountView {
    AccountView {
        id: a.id,
        name: a.name,
        host: a.host,
        port: a.port,
        security: a.security,
        username: a.username,
        auth: a.auth,
        fetch_spam: a.fetch_spam,
        enabled: a.enabled,
        apply_filters: a.apply_filters,
        cleanup_days: a.cleanup_days,
        backfill_pending: a.backfill_days.is_some(),
        last_ok_at: a.last_ok_at,
        last_error: a.last_error,
        last_error_code: a.last_error_code,
        last_error_at: a.last_error_at,
        last_cleanup_at: a.last_cleanup_at,
        last_cleanup_moved: a.last_cleanup_moved,
        fetched_today,
    }
}

/// The user's accounts with today's counts.
pub async fn list_views(dbm: &db::pool::DbPoolManager, user_hash: &str) -> Result<Vec<AccountView>, String> {
    let since = start_of_today();
    db::pool::with_user_db(dbm, user_hash, move |c| {
        Ok(db::fetch_accounts::list_accounts(c)?
            .into_iter()
            .map(|a| {
                let n = db::fetch_accounts::fetched_since(c, a.id, since);
                view(a, n)
            })
            .collect())
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct ListResponse {
    pub accounts: Vec<AccountView>,
    /// Fetched mail is delivered over LMTP (the server's filters run).
    pub lmtp: bool,
    /// Unencrypted IMAP is allowed (test servers only).
    pub allow_plain: bool,
}

/// `GET /api/fetch-accounts`
pub async fn list(Extension(session): Extension<SessionState>, Extension(fetch): Fetch) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    note(&svc, &session);
    let accounts = list_views(&svc.db, &session.user_hash).await.map_err(AppError::InternalError)?;
    Ok(Json(ListResponse { accounts, lmtp: svc.lmtp.is_some(), allow_plain: svc.allow_plain }).into_response())
}

/// What the settings form sends.
#[derive(Debug, Deserialize)]
pub struct AccountInput {
    #[serde(default)]
    pub name: String,
    pub host: String,
    pub port: u16,
    #[serde(default = "default_security")]
    pub security: String,
    pub username: String,
    /// Required for a new account; omitted to keep the stored one.
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub fetch_spam: bool,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default = "yes")]
    pub apply_filters: bool,
    #[serde(default)]
    pub cleanup_days: Option<u32>,
    /// Also fetch existing mail from the last N days.
    #[serde(default)]
    pub backfill_days: Option<u32>,
}

fn default_security() -> String {
    "tls".into()
}
fn yes() -> bool {
    true
}

fn invalid(field: &str) -> AppError {
    FetchError::new(codes::INVALID, "Check this field").with_detail(field).into()
}

/// Check and tidy the form; the security mode must be allowed here.
fn fields(svc: &FetchService, input: &AccountInput, local_login: &str) -> Result<AccountFields, AppError> {
    let host = input.host.trim().to_ascii_lowercase();
    if host.is_empty() || host.len() > 253 || host.chars().any(|c| c.is_whitespace() || c == '/' || c == '@') {
        return Err(invalid("host"));
    }
    if input.port == 0 {
        return Err(invalid("port"));
    }
    let security = Security::parse(&input.security).ok_or_else(|| invalid("security"))?;
    if security == Security::Plain && !svc.allow_plain {
        return Err(FetchError::new(codes::PLAIN_NOT_ALLOWED, "Unencrypted IMAP is not allowed").into());
    }
    let username = input.username.trim().to_string();
    if username.is_empty() || username.len() > 320 {
        return Err(invalid("username"));
    }
    let name = match input.name.trim() {
        "" => username.clone(),
        n if n.chars().count() > 100 => return Err(invalid("name")),
        n => n.to_string(),
    };
    if input.cleanup_days.is_some_and(|d| d == 0 || d > 3650) {
        return Err(invalid("cleanup_days"));
    }
    if input.backfill_days.is_some_and(|d| d == 0 || d > 365) {
        return Err(invalid("backfill_days"));
    }
    Ok(AccountFields {
        name,
        host,
        port: input.port,
        security: security.as_str().into(),
        username,
        auth: "password".into(),
        fetch_spam: input.fetch_spam,
        enabled: input.enabled,
        apply_filters: input.apply_filters,
        cleanup_days: input.cleanup_days,
        backfill_days: input.backfill_days,
        local_login: local_login.to_string(),
    })
}

/// What a connection test found.
#[derive(Debug, Serialize)]
pub struct TestResult {
    pub ok: bool,
    pub folders: usize,
    /// The folder spam would be fetched from, if any.
    pub spam_folder: Option<String>,
    /// Where cleanup would move mail (`None`: deleted).
    pub trash_folder: Option<String>,
    /// Cleanup would look at All Mail (Gmail) rather than INBOX and Sent.
    pub all_mail: bool,
}

async fn try_login(svc: &FetchService, login: &RemoteLogin) -> Result<TestResult, FetchError> {
    let mut s = svc.connector.connect(login).await?;
    let folders = s.list_folders().await;
    s.logout().await;
    let folders = folders?;
    let (sources, trash) = crate::fetch::cleanup::cleanup_folders(&folders);
    Ok(TestResult {
        ok: true,
        folders: folders.len(),
        spam_folder: crate::fetch::cycle::folder_for(&folders, crate::fetch::deliver::Role::Spam),
        trash_folder: trash,
        all_mail: folders.iter().any(|f| f.has("\\All") && sources.contains(&f.name)),
    })
}

#[derive(Debug, Deserialize)]
pub struct TestInput {
    #[serde(flatten)]
    pub account: AccountInput,
    /// Test a saved account's stored password when none is given.
    #[serde(default)]
    pub id: Option<i64>,
}

/// The login for a form: its password, else the saved account's.
async fn login_from(svc: &FetchService, user_hash: &str, input: &AccountInput, id: Option<i64>, local: &str) -> Result<RemoteLogin, AppError> {
    let f = fields(svc, input, local)?;
    let password = match (input.password.as_deref().filter(|p| !p.is_empty()), id) {
        (Some(p), _) => p.to_string(),
        (None, Some(id)) => svc.login_of(&svc.load(user_hash, id).await?)?.password,
        (None, None) => return Err(invalid("password")),
    };
    Ok(RemoteLogin {
        host: f.host,
        port: f.port,
        security: Security::parse(&f.security).unwrap_or(Security::Tls),
        username: f.username,
        password,
        xoauth2: false,
    })
}

/// `POST /api/fetch-accounts/test`
pub async fn test_connection(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Json(input): Json<TestInput>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    let login = login_from(&svc, &session.user_hash, &input.account, input.id, &session.email).await?;
    Ok(Json(try_login(&svc, &login).await?).into_response())
}

/// `POST /api/fetch-accounts`: the login is tried before the account is saved.
pub async fn create(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Json(input): Json<AccountInput>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    note(&svc, &session);
    let f = fields(&svc, &input, &session.email)?;
    let login = login_from(&svc, &session.user_hash, &input, None, &session.email).await?;
    try_login(&svc, &login).await?;
    let sealed = svc.seal(login.password.as_bytes());
    let now = crate::fetch::now();
    let id = db::pool::with_user_db(&svc.db, &session.user_hash, move |c| db::fetch_accounts::insert_account(c, &f, &sealed, now))
        .await
        .map_err(AppError::InternalError)?;
    svc.accounts_changed(&session.user_hash).await;
    let account = svc.load(&session.user_hash, id).await?;
    Ok((axum::http::StatusCode::CREATED, Json(view(account, 0))).into_response())
}

/// `PUT /api/fetch-accounts/{id}`: a new password or server is tried first.
pub async fn update(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Path(id): Path<i64>,
    Json(input): Json<AccountInput>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    note(&svc, &session);
    let old = svc.load(&session.user_hash, id).await?;
    let f = fields(&svc, &input, &session.email)?;
    let new_password = input.password.as_deref().filter(|p| !p.is_empty()).map(str::to_string);
    let login_changed = new_password.is_some()
        || f.host != old.host
        || f.port != old.port
        || f.security != old.security
        || f.username != old.username;
    if login_changed {
        let login = login_from(&svc, &session.user_hash, &input, Some(id), &session.email).await?;
        try_login(&svc, &login).await?;
    }
    let sealed = new_password.map(|p| svc.seal(p.as_bytes()));
    let now = crate::fetch::now();
    db::pool::with_user_db(&svc.db, &session.user_hash, move |c| db::fetch_accounts::update_account(c, id, &f, sealed.as_deref(), now))
        .await
        .map_err(AppError::InternalError)?;
    svc.accounts_changed(&session.user_hash).await;
    let account = svc.load(&session.user_hash, id).await?;
    let since = start_of_today();
    let today = db::pool::with_user_db(&svc.db, &session.user_hash, move |c| Ok(db::fetch_accounts::fetched_since(c, id, since)))
        .await
        .unwrap_or(0);
    Ok(Json(view(account, today)).into_response())
}

/// `DELETE /api/fetch-accounts/{id}`: the ledger goes with it.
pub async fn remove(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    let deleted = db::pool::with_user_db(&svc.db, &session.user_hash, move |c| db::fetch_accounts::delete_account(c, id))
        .await
        .map_err(AppError::InternalError)?;
    if !deleted {
        return Err(AppError::NotFound("No such account".into()));
    }
    svc.accounts_changed(&session.user_hash).await;
    Ok(Json(serde_json::json!({ "deleted": true })).into_response())
}

/// `POST /api/fetch-accounts/{id}/fetch`
pub async fn fetch_now(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    note(&svc, &session);
    let report = svc.fetch_now(&session.user_hash, id).await?;
    Ok(Json(report).into_response())
}

#[derive(Debug, Deserialize)]
pub struct CleanupInput {
    /// Keep this many days (default: the account's setting, else 7).
    #[serde(default)]
    pub days: Option<u32>,
    /// Move the messages; false only previews.
    #[serde(default)]
    pub execute: bool,
}

/// `POST /api/fetch-accounts/{id}/cleanup`
pub async fn cleanup(
    Extension(session): Extension<SessionState>,
    Extension(fetch): Fetch,
    Path(id): Path<i64>,
    Json(input): Json<CleanupInput>,
) -> Result<Response, AppError> {
    let svc = service(fetch)?;
    note(&svc, &session);
    let account = svc.load(&session.user_hash, id).await?;
    let days = input.days.or(account.cleanup_days).unwrap_or(7);
    if days == 0 || days > 3650 {
        return Err(invalid("days"));
    }
    let plan = svc.cleanup_now(&session.user_hash, id, days, input.execute).await?;
    Ok(Json(plan).into_response())
}

#[derive(Debug, Deserialize)]
pub struct AutoconfigQuery {
    pub email: String,
}

/// `GET /api/fetch-accounts/autoconfig?email=`
pub async fn autoconfig(
    Extension(fetch): Fetch,
    axum::extract::Query(q): axum::extract::Query<AutoconfigQuery>,
) -> Result<Response, AppError> {
    service(fetch)?;
    let found = crate::fetch::autoconfig::lookup(&q.email).await.ok_or_else(|| invalid("email"))?;
    Ok(Json(found).into_response())
}
