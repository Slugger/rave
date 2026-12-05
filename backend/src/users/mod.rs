//! Users as a whole: shutting one down (all their in-memory state, workers
//! and open files) and recording sign-ins in the server database.

pub mod directory;
pub mod flags;
pub mod gate;
pub mod login_case;
pub mod shutdown;

use crate::db::pool::DbPoolManager;
use crate::db::server::{self, ServerDb};

/// A sign-in passed every check: note it in the server database. A failure
/// costs only the record, so it is logged, never returned.
pub(crate) async fn record_login(server_db: &ServerDb, login: &str, user_hash: &str) {
    let (login, user_hash) = (login.to_string(), user_hash.to_string());
    let now = chrono::Utc::now().timestamp();
    if let Err(e) = server::with_server_db(server_db, move |c| server::record_login(c, &login, &user_hash, now)).await {
        tracing::warn!(error = %e, "Could not record the sign-in in the server database");
    }
}

/// At start: the server database is the authority on who is disabled or
/// must change their password. A disabled user's gate is closed before any
/// worker (background watch, fetching) could start for them, and their
/// persisted sessions are not restored (see `auth::middleware`).
pub async fn load_flags(server_db: &ServerDb, db_pool_manager: &DbPoolManager) -> Result<(usize, usize), String> {
    let users = server::with_server_db(server_db, server::list_users).await?;
    let (mut disabled, mut must_change) = (0, 0);
    for u in &users {
        if u.disabled_at.is_some() {
            db_pool_manager.flags().set_disabled(&u.login, true);
            db_pool_manager.gate().close(&u.user_hash);
            disabled += 1;
        }
        if u.must_change_password {
            db_pool_manager.flags().set_must_change(&u.login, true);
            must_change += 1;
        }
    }
    Ok((disabled, must_change))
}

/// `rav-email-server server-db forget <login>`: drop the login's rows from
/// the server database after `rave-stack deluser` removed the user, and note
/// it in the administrators' log. Returns the exit code.
pub async fn server_db_cli(config: &crate::config::AppConfig, args: &[String]) -> i32 {
    let data_dir = config.data_dir.as_str();
    let (Some("forget"), Some(login), None) = (args.first().map(String::as_str), args.get(1), args.get(2)) else {
        eprintln!("usage: rav-email-server server-db forget <login>");
        return 2;
    };
    let db = match ServerDb::open(data_dir) {
        Ok(db) => db,
        Err(e) => {
            eprintln!("server-db: {e}");
            return 3;
        }
    };
    // Every spelling of the login, in either LOGIN_CASE (flags and the user
    // directory compare logins without case too).
    let login = login.trim().to_lowercase();
    let now = chrono::Utc::now().timestamp();
    let result = server::with_server_db(&db, move |c| {
        let n = server::forget_user(c, &login)?;
        server::log_admin_action(c, now, "(command line)", "delete_user", Some(&login), None)?;
        Ok(n)
    })
    .await;
    match result {
        Ok(n) => {
            println!("server-db: forgot {n} row(s)");
            0
        }
        Err(e) => {
            eprintln!("server-db: {e}");
            3
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn forget_in(mode: &str) -> Vec<String> {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().to_str().unwrap();
        let config: crate::config::AppConfig =
            figment::Figment::new().merge(("data_dir", data)).merge(("login_case", mode)).extract().unwrap();
        let db = ServerDb::open(data).unwrap();
        for (login, hash) in [("Anna@example.com", "aa"), ("anna@example.com", "bb"), ("bob@example.com", "cc")] {
            server::with_server_db(&db, move |c| server::record_login(c, login, hash, 1)).await.unwrap();
        }
        drop(db);
        assert_eq!(server_db_cli(&config, &["forget".into(), "ANNA@example.com".into()]).await, 0);
        let db = ServerDb::open(data).unwrap();
        let log = server::with_server_db(&db, |c| server::list_admin_log(c, 10)).await.unwrap();
        assert_eq!(log[0].target.as_deref(), Some("anna@example.com"));
        server::with_server_db(&db, server::list_users).await.unwrap().into_iter().map(|u| u.login).collect()
    }

    #[tokio::test]
    async fn server_db_forget_takes_every_spelling_in_both_modes() {
        assert_eq!(forget_in("lower").await, ["bob@example.com"]);
        assert_eq!(forget_in("exact").await, ["bob@example.com"], "unchanged");
        let config: crate::config::AppConfig = figment::Figment::new().extract().unwrap();
        assert_eq!(server_db_cli(&config, &["forget".into()]).await, 2);
    }
}
