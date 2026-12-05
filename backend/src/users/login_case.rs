//! LOGIN_CASE=lower (see `AppConfig::login_case`): one data directory per
//! person, whatever the case of the login they type. The directory is named
//! by the hash of the lower-case login; a directory made earlier under the
//! login as typed (`Anna@…`) is moved there at that person's next sign-in.

use std::path::Path;

use super::shutdown::{UserServices, close_pool, close_search_index, rename_user_dir, shutdown_user};
use crate::auth::user_data::hash_email;
use crate::config::AppConfig;
use crate::db::server;

/// The data directory to read before the password has been checked (two-step
/// settings, passkeys): the person's own, or, with LOGIN_CASE=lower, one
/// still named by the login as typed when only that exists (not moved yet).
/// Never creates or moves anything.
pub fn read_hash(config: &AppConfig, login: &str) -> String {
    let key = config.user_hash(login);
    let typed = hash_email(login);
    if key == typed {
        return key;
    }
    let dir = |h: &str| Path::new(&config.data_dir).join(h);
    if std::fs::symlink_metadata(dir(&key)).is_err() && dir(&typed).is_dir() { typed } else { key }
}

/// `rav-email-server user-dir <login>`: the directory sign-in would use now.
pub fn user_dir(config: &AppConfig, login: &str) -> std::path::PathBuf {
    Path::new(&config.data_dir).join(read_hash(config, login))
}

/// Every check of a sign-in passed: the person's data directory (hash), with
/// an older one named by the login as typed moved into place first (the
/// old one shut down, so nothing has it open). When both exist the
/// lower-case one is used and the other left as it is, with a warning.
pub async fn settle(ctx: &UserServices, config: &AppConfig, login: &str) -> Result<String, String> {
    let key = config.user_hash(login);
    let typed = hash_email(login);
    if key == typed {
        return Ok(key);
    }
    let data_dir = Path::new(&ctx.data_dir);
    let exists = |h: &str| std::fs::symlink_metadata(data_dir.join(h)).is_ok();
    if !exists(&typed) {
        return Ok(key);
    }
    if exists(&key) {
        tracing::warn!(
            user = %key,
            other = %typed,
            "LOGIN_CASE=lower: data directories exist for the lower-case login and for the login as typed; \
             using the lower-case one, the other is left as it is"
        );
        return Ok(key);
    }

    // Nothing may keep the old directory open, or open it again, while it moves.
    shutdown_user(ctx, &typed).await;
    let gate = ctx.db_pool_manager.gate();
    if !gate.begin_delete(&typed) {
        return Err("The data directory is being moved or deleted already".to_string());
    }
    close_search_index(ctx, &typed).await;
    close_pool(&ctx.db_pool_manager, &typed).await;
    let (dir, from, to) = (ctx.data_dir.clone(), typed.clone(), key.clone());
    let moved = tokio::task::spawn_blocking(move || rename_user_dir(Path::new(&dir), &from, &to))
        .await
        .map_err(|e| format!("Moving the data directory failed: {e}"))
        .and_then(|r| r);
    // The old name stays closed: nothing may create it again.
    gate.end_delete(&typed);
    moved?;

    let (from, to) = (typed.clone(), key.clone());
    if let Err(e) = server::with_server_db(&ctx.server_db, move |c| server::move_user_hash(c, &from, &to)).await {
        tracing::warn!(error = %e, "Could not update the server database for a moved data directory");
    }
    tracing::info!(user = %key, from = %typed, "LOGIN_CASE=lower: data directory moved to the lower-case login");
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::user_data::provision_user_data;
    use crate::db;
    use crate::users::shutdown::tests::env;

    fn config(data_dir: &str, mode: &str) -> AppConfig {
        figment::Figment::new().merge(("data_dir", data_dir)).merge(("login_case", mode)).extract().unwrap()
    }

    /// A setting in the user's database, to tell directories apart.
    async fn mark(ctx: &UserServices, user_hash: &str, value: &'static str) {
        db::pool::with_user_db(&ctx.db_pool_manager, user_hash, move |c| {
            c.execute("INSERT OR REPLACE INTO user_meta (key, value) VALUES ('test_mark', ?1)", [value])
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
        .await
        .unwrap();
    }

    async fn read_mark(ctx: &UserServices, user_hash: &str) -> Option<String> {
        db::pool::with_user_db(&ctx.db_pool_manager, user_hash, |c| {
            Ok(c.query_row("SELECT value FROM user_meta WHERE key = 'test_mark'", [], |r| r.get(0)).ok())
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn exact_mode_keeps_the_login_as_typed() {
        let e = env();
        let config = config(&e.ctx.data_dir, "exact");
        provision_user_data(&e.ctx.data_dir, &hash_email("Carol@example.com")).unwrap();
        for login in ["Carol@example.com", "carol@example.com"] {
            assert_eq!(read_hash(&config, login), hash_email(login));
            assert_eq!(settle(&e.ctx, &config, login).await.unwrap(), hash_email(login));
        }
        assert!(Path::new(&e.ctx.data_dir).join(hash_email("Carol@example.com")).is_dir(), "nothing moved");
    }

    #[tokio::test]
    async fn lower_mode_moves_the_directory_named_as_typed() {
        let e = env();
        let ctx = &e.ctx;
        let config = config(&ctx.data_dir, "lower");
        let (typed, lower) = (hash_email("Carol@example.com"), hash_email("carol@example.com"));
        provision_user_data(&ctx.data_dir, &typed).unwrap();
        mark(ctx, &typed, "old").await;
        server::with_server_db(&ctx.server_db, {
            let typed = typed.clone();
            move |c| server::record_login(c, "Carol@example.com", &typed, 1)
        })
        .await
        .unwrap();

        // Before the password: the old directory is the one read.
        assert_eq!(read_hash(&config, "Carol@example.com"), typed);
        assert_eq!(read_hash(&config, "carol@example.com"), lower, "another spelling finds no old directory");

        assert_eq!(settle(ctx, &config, "Carol@example.com").await.unwrap(), lower);
        let dir = Path::new(&ctx.data_dir);
        assert!(!dir.join(&typed).exists() && dir.join(&lower).is_dir());
        assert!(!ctx.db_pool_manager.has_pool(&typed), "the old database was closed");
        assert_eq!(read_mark(ctx, &lower).await.as_deref(), Some("old"), "the data came along");
        let rows = server::with_server_db(&ctx.server_db, server::list_users).await.unwrap();
        assert_eq!(rows[0].user_hash, lower, "the server database follows");

        // From now on every spelling gives the one directory.
        for login in ["Carol@example.com", "CAROL@example.com", "carol@example.com"] {
            assert_eq!(read_hash(&config, login), lower);
            assert_eq!(settle(ctx, &config, login).await.unwrap(), lower);
        }
    }

    #[tokio::test]
    async fn lower_mode_with_both_directories_keeps_the_lower_case_one() {
        let e = env();
        let ctx = &e.ctx;
        let config = config(&ctx.data_dir, "lower");
        let (typed, lower) = (hash_email("Carol@example.com"), hash_email("carol@example.com"));
        provision_user_data(&ctx.data_dir, &typed).unwrap();
        provision_user_data(&ctx.data_dir, &lower).unwrap();
        mark(ctx, &typed, "typed").await;
        mark(ctx, &lower, "lower").await;

        assert_eq!(read_hash(&config, "Carol@example.com"), lower);
        assert_eq!(settle(ctx, &config, "Carol@example.com").await.unwrap(), lower);
        assert_eq!(read_mark(ctx, &lower).await.as_deref(), Some("lower"));
        assert_eq!(read_mark(ctx, &typed).await.as_deref(), Some("typed"), "the other is left untouched");
    }

    #[test]
    fn user_dir_follows_the_mode() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().to_str().unwrap();
        let (exact, lower) = (config(data, "exact"), config(data, "lower"));
        let path = |login: &str| tmp.path().join(hash_email(login));
        assert_eq!(user_dir(&exact, "Anna@example.com"), path("Anna@example.com"));
        assert_eq!(user_dir(&lower, "Anna@example.com"), path("anna@example.com"));
        // Not moved yet: the directory that exists.
        provision_user_data(data, &hash_email("Anna@example.com")).unwrap();
        assert_eq!(user_dir(&lower, "Anna@example.com"), path("Anna@example.com"));
        provision_user_data(data, &hash_email("anna@example.com")).unwrap();
        assert_eq!(user_dir(&lower, "Anna@example.com"), path("anna@example.com"));
    }

    #[tokio::test]
    async fn a_symlink_is_not_moved() {
        let e = env();
        let ctx = &e.ctx;
        let config = config(&ctx.data_dir, "lower");
        let elsewhere = tempfile::tempdir().unwrap();
        let typed = hash_email("Carol@example.com");
        std::os::unix::fs::symlink(elsewhere.path(), Path::new(&ctx.data_dir).join(&typed)).unwrap();
        assert!(settle(ctx, &config, "Carol@example.com").await.is_err());
        assert!(std::fs::symlink_metadata(Path::new(&ctx.data_dir).join(&typed)).unwrap().file_type().is_symlink());
    }
}
