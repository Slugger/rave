//! First-run setup: on a server with a user directory
//! (`USER_DIRECTORY_COMMAND`) and no users at all, the web app shows
//! "Create the first administrator" instead of the sign-in, so installs
//! without a shell (CasaOS, ZimaOS, other app stores) need no
//! `rave-stack adduser`.
//!
//! - The page needs the setup code that the server prints in its log at
//!   start (and again when the page is first asked for): whoever reaches a
//!   fresh install over the network cannot take it over without also being
//!   able to read the server's log. The code is new on every start (about 99
//!   bits), compared in constant time, and the route is rate-limited per
//!   address like the sign-in. There is no limit for everyone together: it
//!   would let anyone keep the owner out, and guessing 99 bits is hopeless.
//! - Only while the user list is empty: the list is read again under a lock
//!   just before the user is added, so two requests at once make one
//!   administrator, and the other is refused.
//! - The user is added through the user directory helper, as Administration
//!   → Users does (the stack's helper writes Dovecot's passwd file the same
//!   way `rave-stack adduser` does).
//! - Afterwards `DATA_DIR/first-admin.json` closes the page for good, also
//!   when the users are later removed. A server found with users closes it
//!   too. The file names the administrator, who is one only while
//!   RAVE_ADMINS is empty (`AppConfig::is_admin`); with RAVE_ADMINS set, the
//!   page only makes a login it names.
//! - Never in the demo, and not without a user directory.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use rand::Rng;
use serde::{Deserialize, Serialize};

use crate::auth::password_change::{self, ChangeError};
use crate::config::AppConfig;
use crate::db::server;
use crate::error::codes;
use crate::routes::AppServices;
use crate::routes::admin::{self, AdminState};
use crate::routes::auth::json_error;

/// The file that closes the page for good, in DATA_DIR.
pub const MARKER: &str = "first-admin.json";
/// Characters of the setup code (in groups of four): about 99 bits from an
/// alphabet without look-alikes, lower case so it is easy to type.
const CODE_CHARS: usize = 20;
const CODE_ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";

/// What the page knows of the first run (kept in [`AdminState`]).
#[derive(Default)]
pub struct FirstRun {
    code: OnceLock<String>,
    /// Holds the check of the user list and the addition together.
    lock: tokio::sync::Mutex<()>,
    closed: AtomicBool,
    announced: AtomicBool,
}

impl std::fmt::Debug for FirstRun {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FirstRun").field("closed", &self.closed.load(Ordering::Relaxed)).finish_non_exhaustive()
    }
}

#[derive(Serialize, Deserialize)]
struct Marker {
    /// The administrator the page made; `None` when it closed because the
    /// server had users already.
    login: Option<String>,
    at: i64,
}

fn marker_path(config: &AppConfig) -> PathBuf {
    PathBuf::from(&config.data_dir).join(MARKER)
}

/// Whether the page could exist on this server at all.
fn possible(config: &AppConfig) -> bool {
    !config.demo.mode && config.user_directory_command.is_some()
}

/// At start: the administrator the page made earlier, if any (an
/// administrator while RAVE_ADMINS is empty).
pub fn load(config: &AppConfig) {
    if config.demo.mode {
        return;
    }
    let Ok(raw) = std::fs::read(marker_path(config)) else { return };
    match serde_json::from_slice::<Marker>(&raw) {
        Ok(m) => config.first_admin.set(m.login),
        Err(e) => tracing::error!(error = %e, file = MARKER, "First-run setup: unreadable file (the page stays closed)"),
    }
}

impl FirstRun {
    /// The setup code of this process.
    pub fn code(&self) -> &str {
        self.code.get_or_init(|| {
            let mut rng = rand::rng();
            let chars: Vec<char> =
                (0..CODE_CHARS).map(|_| CODE_ALPHABET[rng.random_range(0..CODE_ALPHABET.len())] as char).collect();
            chars.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-")
        })
    }

    /// The code as typed or pasted: without spaces and dashes, any case.
    fn code_matches(&self, given: &str) -> bool {
        let norm = |s: &str| s.chars().filter(|c| !c.is_whitespace() && *c != '-').flat_map(char::to_lowercase).collect::<String>();
        let (a, b) = (norm(given), norm(self.code()));
        // Constant time over the code's length.
        a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
    }

    fn is_closed(&self, config: &AppConfig) -> bool {
        if self.closed.load(Ordering::Acquire) {
            return true;
        }
        if marker_path(config).exists() {
            self.closed.store(true, Ordering::Release);
            return true;
        }
        false
    }

    /// Close the page for good: write the marker (unless one is there).
    fn close(&self, config: &AppConfig, login: Option<&str>) -> std::io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        self.closed.store(true, Ordering::Release);
        let marker = Marker { login: login.map(str::to_string), at: chrono::Utc::now().timestamp() };
        let body = serde_json::to_vec_pretty(&marker).map_err(std::io::Error::other)?;
        match std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(marker_path(config)) {
            Ok(mut f) => f.write_all(&body).and_then(|()| f.sync_all()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// Print the setup code, once per process.
    fn announce(&self) {
        if self.announced.swap(true, Ordering::AcqRel) {
            return;
        }
        let code = self.code();
        // Plain lines too: the log is JSON, and this is read by people (in
        // the container log, or CasaOS / ZimaOS: the app's log).
        eprintln!(
            "\n==================== Rave first-run setup ====================\n\
             There are no users yet. Open Rave in a browser and create the\n\
             first administrator with this setup code:\n\n    {code}\n\n\
             The code changes when Rave restarts. It stops working once the\n\
             administrator exists.\n\
             ==============================================================\n"
        );
        tracing::warn!(setup_code = %code, "First-run setup: no users yet; create the first administrator in the web app with the setup code {code}");
    }

    /// Whether the page is to be shown now: possible here, not closed, and
    /// the user list empty. A list with users closes the page for good.
    pub async fn needed(&self, config: &AppConfig) -> Result<bool, ChangeError> {
        if !possible(config) || self.is_closed(config) {
            return Ok(false);
        }
        if users_exist(config).await? {
            if let Err(e) = self.close(config, None) {
                tracing::error!(error = %e, "First-run setup: could not write {MARKER}");
            }
            return Ok(false);
        }
        self.announce();
        Ok(true)
    }
}

/// Whether the user directory lists anyone.
async fn users_exist(config: &AppConfig) -> Result<bool, ChangeError> {
    let out = admin::directory(config, serde_json::json!({ "op": "list" })).await?;
    let list: serde_json::Value =
        serde_json::from_str(&out).map_err(|e| ChangeError::Failed(format!("unreadable list: {e}")))?;
    let users = list.get("users").and_then(|u| u.as_array()).ok_or_else(|| ChangeError::Failed("no users in the list".into()))?;
    Ok(!users.is_empty())
}

/// At start, in the background: print the code when the page is needed
/// (the user directory may take a moment to be there; asked again by the
/// page if this fails).
pub fn spawn_check(config: std::sync::Arc<AppConfig>, admin: std::sync::Arc<AdminState>) {
    if !possible(&config) || admin.first_run.is_closed(&config) {
        return;
    }
    tokio::spawn(async move {
        if let Err(e) = admin.first_run.needed(&config).await {
            tracing::warn!(error = ?e, "First-run setup: could not read the user list at start");
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatus {
    needed: bool,
    password_min_length: usize,
    login_require_address: bool,
}

/// `GET /api/setup`: whether the web app shows the first-run page.
pub async fn status(Extension(config): Extension<std::sync::Arc<AppConfig>>, Extension(state): Extension<std::sync::Arc<AdminState>>) -> Response {
    let needed = match state.first_run.needed(&config).await {
        Ok(n) => n,
        Err(e) => {
            tracing::error!(error = ?e, "First-run setup: could not read the user list");
            false
        }
    };
    let body = SetupStatus {
        needed,
        password_min_length: config.password_min_length,
        login_require_address: config.login_require_address,
    };
    let mut resp = (StatusCode::OK, Json(body)).into_response();
    resp.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    resp
}

#[derive(Deserialize)]
pub struct SetupRequest {
    pub code: String,
    pub login: String,
    pub password: String,
}

fn closed() -> Response {
    json_error(StatusCode::GONE, codes::SETUP_CLOSED, "The first administrator exists already: sign in")
}

/// `POST /api/setup`: make the first administrator.
pub async fn create_admin(services: AppServices, Json(body): Json<SetupRequest>) -> Response {
    let config = services.config.clone();
    let first_run = &services.admin.first_run;
    if !possible(&config) {
        return json_error(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found");
    }
    if first_run.is_closed(&config) {
        return closed();
    }
    if !first_run.code_matches(&body.code) {
        tracing::warn!("First-run setup: wrong setup code");
        return json_error(StatusCode::FORBIDDEN, codes::SETUP_CODE_INVALID, "Wrong setup code: find it in Rave's log");
    }
    let login = match admin::clean_login(&body.login) {
        Ok(l) => l,
        Err(r) => return *r,
    };
    if config.login_require_address && !login.contains('@') {
        return json_error(StatusCode::BAD_REQUEST, codes::LOGIN_NOT_ADDRESS, "The login must be a full email address");
    }
    if config.has_rave_admins() && !config.is_admin(&login) {
        return json_error(StatusCode::BAD_REQUEST, codes::SETUP_LOGIN_NOT_ADMIN, "RAVE_ADMINS does not name this login");
    }
    if let Err(msg) = password_change::validate_new_password("", &body.password, config.password_min_length) {
        return json_error(StatusCode::BAD_REQUEST, codes::INVALID_NEW_PASSWORD, &msg);
    }

    // One at a time from here: the list is read again under the lock.
    let _guard = first_run.lock.lock().await;
    if first_run.is_closed(&config) {
        return closed();
    }
    match users_exist(&config).await {
        Ok(false) => {}
        Ok(true) => {
            if let Err(e) = first_run.close(&config, None) {
                tracing::error!(error = %e, "First-run setup: could not write {MARKER}");
            }
            return closed();
        }
        Err(e) => return admin::directory_error(e),
    }
    let input = serde_json::json!({ "op": "add", "username": login, "password": body.password });
    if let Err(e) = admin::directory(&config, input).await {
        return admin::directory_error(e);
    }
    // Closed before anything else can fail: the user exists now.
    if let Err(e) = first_run.close(&config, Some(&login)) {
        tracing::error!(error = %e, "First-run setup: could not write {MARKER} (the page stays closed until restart; the user list has a user now)");
    }
    config.first_admin.set(Some(login.clone()));
    let (l, hash, now) = (login.clone(), config.user_hash(&login), chrono::Utc::now().timestamp());
    let recorded = server::with_server_db(&services.server_db, move |c| {
        server::add_user(c, &l, &hash, "first-run setup", now)?;
        server::clear_must_change(c, &l).map(|_| ())
    })
    .await;
    if let Err(e) = recorded {
        tracing::error!(error = %e, "Could not record the first administrator in the server database");
    }
    let flags = services.db_pool_manager.flags();
    flags.set_must_change(&login, false);
    flags.set_disabled(&login, false);
    admin::log_action(&services, &login, "first_admin", &login).await;
    if config.has_rave_admins() {
        tracing::info!(user = %login, "First-run setup: the first user was made (an administrator through RAVE_ADMINS)");
    } else {
        tracing::info!(user = %login, file = MARKER, "First-run setup: the first administrator was made");
    }
    let mut resp = (StatusCode::CREATED, Json(serde_json::json!({ "login": login }))).into_response();
    resp.headers_mut().insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    resp
}
