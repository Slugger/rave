//! With a user directory (USER_DIRECTORY_COMMAND), only the logins it lists
//! may sign in: the mail server may accept other spellings or aliases of a
//! user (`erik` for `erik@example.com` with Dovecot's `auth_default_realm`,
//! another case), and each would be another person to Rave. A listed login
//! is used in the spelling the directory lists it in (lower case).
//!
//! The list comes from the helper's `list`, kept for [`FRESH`]; a login not
//! in it asks the helper again (at most every [`RETRY`]), so a user just
//! added can sign in at once.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::config::AppConfig;

/// How long a list is used for logins found in it.
const FRESH: Duration = Duration::from_secs(30);
/// How soon a login not in the list may ask the helper again.
const RETRY: Duration = Duration::from_secs(2);

type Cache = HashMap<String, (Instant, Arc<HashSet<String>>)>;

/// Per helper command (tests run several side by side).
static LISTS: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);

/// The login as the directory lists it, `None` when it is not listed, or
/// `login` unchanged without a directory. `Err`: the helper failed (sign-in
/// is refused, not let through).
pub async fn listed_login(config: &AppConfig, login: &str) -> Result<Option<String>, String> {
    let Some(command) = config.user_directory_command.clone() else { return Ok(Some(login.to_string())) };
    let wanted = login.trim().to_lowercase();
    let cached = LISTS.lock().unwrap_or_else(|e| e.into_inner()).get(&command).cloned();
    if let Some((at, users)) = &cached {
        if at.elapsed() < FRESH && users.contains(&wanted) {
            return Ok(Some(wanted));
        }
        if at.elapsed() < RETRY {
            return Ok(None);
        }
    }
    let out = crate::routes::admin::directory(config, serde_json::json!({ "op": "list" }))
        .await
        .map_err(|e| format!("The user directory could not be listed: {e:?}"))?;
    let value: serde_json::Value =
        serde_json::from_str(&out).map_err(|e| format!("The user directory's list is unreadable: {e}"))?;
    let users: HashSet<String> = value["users"]
        .as_array()
        .ok_or("The user directory's list has no users")?
        .iter()
        .filter_map(|u| u["username"].as_str())
        .map(|u| u.trim().to_lowercase())
        .collect();
    let found = users.contains(&wanted);
    LISTS.lock().unwrap_or_else(|e| e.into_inner()).insert(command, (Instant::now(), Arc::new(users)));
    Ok(found.then_some(wanted))
}
