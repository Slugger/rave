//! The server database, `DATA_DIR/server.sqlite`: what Rave keeps about the
//! install as a whole rather than one user (the users it has seen, the
//! administrators' log). Its own migrations, in `migrations_server/`.

use std::path::Path;

use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

mod embedded {
    use refinery::embed_migrations;
    // Read at compile time; this file is edited when one is added so the
    // build picks it up (latest: V001).
    embed_migrations!("migrations_server");
}

/// A user as Rave sees them (the mail server decides who can sign in).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ServerUser {
    pub login: String,
    pub user_hash: String,
    pub created_at: Option<i64>,
    pub created_by: Option<String>,
    pub must_change_password: bool,
    pub disabled_at: Option<i64>,
    pub last_login_at: Option<i64>,
}

/// One entry of the administrators' log.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AdminLogEntry {
    pub id: i64,
    pub at: i64,
    pub admin: String,
    pub action: String,
    pub target: Option<String>,
    pub detail: Option<String>,
}

pub struct ServerDb {
    pool: Pool<SqliteConnectionManager>,
}

impl ServerDb {
    /// Open (or create) `data_dir/server.sqlite` and bring its schema up to date.
    pub fn open(data_dir: &str) -> Result<Self, String> {
        std::fs::create_dir_all(data_dir).map_err(|e| format!("Failed to create {data_dir}: {e}"))?;
        let path = Path::new(data_dir).join("server.sqlite");
        // Switch a new file to WAL once, alone: the pool opens its connections
        // in parallel, and each switching a fresh file logged "database is locked".
        rusqlite::Connection::open(&path)
            .and_then(|c| c.execute_batch("PRAGMA journal_mode=WAL;"))
            .map_err(|e| format!("Failed to open the server database: {e}"))?;
        Self::build(SqliteConnectionManager::file(path), 4)
    }

    /// An empty database in memory, for tests. One connection: each in-memory
    /// connection would be a database of its own.
    #[cfg(test)]
    pub fn open_in_memory() -> Self {
        Self::build(SqliteConnectionManager::memory(), 1).expect("in-memory server database")
    }

    fn build(manager: SqliteConnectionManager, max_size: u32) -> Result<Self, String> {
        let pool = Pool::builder()
            .max_size(max_size)
            .connection_customizer(Box::new(super::pool::PragmaCustomizer))
            .build(manager)
            .map_err(|e| format!("Failed to open the server database: {e}"))?;
        let mut conn = pool.get().map_err(|e| format!("Failed to open the server database: {e}"))?;
        embedded::migrations::runner()
            .run(&mut *conn)
            .map_err(|e| format!("Server database migrations failed: {e}"))?;
        drop(conn);
        Ok(Self { pool })
    }
}

/// Runs `f` against a pooled connection to the server database, off the async
/// executor thread (as `with_user_db` does for a user's).
pub async fn with_server_db<F, T>(db: &ServerDb, f: F) -> Result<T, String>
where
    F: FnOnce(&Connection) -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    let pool = db.pool.clone();
    tokio::task::spawn_blocking(move || {
        let conn = pool.get().map_err(|e| format!("Failed to get pooled connection: {e}"))?;
        f(&conn)
    })
    .await
    .map_err(|e| format!("Blocking task panicked: {e}"))?
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

/// A successful sign-in: add the user on their first, note the time on every one.
pub fn record_login(conn: &Connection, login: &str, user_hash: &str, now: i64) -> Result<(), String> {
    conn.execute(
        "INSERT INTO users (login, user_hash, created_at, last_login_at) VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT (login) DO UPDATE SET user_hash = excluded.user_hash, last_login_at = excluded.last_login_at",
        params![login, user_hash, now],
    )
    .map(|_| ())
    .map_err(sql)
}

const USER_COLUMNS: &str =
    "login, user_hash, created_at, created_by, must_change_password, disabled_at, last_login_at";

fn user_row(r: &rusqlite::Row) -> rusqlite::Result<ServerUser> {
    Ok(ServerUser {
        login: r.get(0)?,
        user_hash: r.get(1)?,
        created_at: r.get(2)?,
        created_by: r.get(3)?,
        must_change_password: r.get::<_, i64>(4)? != 0,
        disabled_at: r.get(5)?,
        last_login_at: r.get(6)?,
    })
}

#[allow(dead_code)] // for the administration routes
pub fn get_user(conn: &Connection, login: &str) -> Result<Option<ServerUser>, String> {
    conn.query_row(&format!("SELECT {USER_COLUMNS} FROM users WHERE login = ?1"), [login], user_row)
        .optional()
        .map_err(sql)
}

/// The logins Rave has seen with this data directory (normally one).
pub fn logins_for_hash(conn: &Connection, user_hash: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn.prepare("SELECT login FROM users WHERE user_hash = ?1").map_err(sql)?;
    let rows = stmt.query_map([user_hash], |r| r.get(0)).map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

#[allow(dead_code)] // for the administration routes
pub fn list_users(conn: &Connection) -> Result<Vec<ServerUser>, String> {
    let mut stmt = conn.prepare(&format!("SELECT {USER_COLUMNS} FROM users ORDER BY login")).map_err(sql)?;
    let rows = stmt.query_map([], user_row).map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

/// Append to the administrators' log. Returns the entry's id.
#[allow(dead_code)] // for the administration routes
pub fn log_admin_action(
    conn: &Connection,
    at: i64,
    admin: &str,
    action: &str,
    target: Option<&str>,
    detail: Option<&str>,
) -> Result<i64, String> {
    conn.execute(
        "INSERT INTO admin_log (at, admin, action, target, detail) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![at, admin, action, target, detail],
    )
    .map_err(sql)?;
    Ok(conn.last_insert_rowid())
}

/// The latest `limit` entries, newest first.
#[allow(dead_code)] // for the administration routes
pub fn list_admin_log(conn: &Connection, limit: u32) -> Result<Vec<AdminLogEntry>, String> {
    let mut stmt = conn
        .prepare("SELECT id, at, admin, action, target, detail FROM admin_log ORDER BY id DESC LIMIT ?1")
        .map_err(sql)?;
    let rows = stmt
        .query_map([limit], |r| {
            Ok(AdminLogEntry {
                id: r.get(0)?,
                at: r.get(1)?,
                admin: r.get(2)?,
                action: r.get(3)?,
                target: r.get(4)?,
                detail: r.get(5)?,
            })
        })
        .map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn file_database_with_pragmas_and_schema() {
        let tmp = tempfile::tempdir().unwrap();
        let db = ServerDb::open(tmp.path().to_str().unwrap()).unwrap();
        assert!(tmp.path().join("server.sqlite").exists());
        let (journal, sync, fk) = with_server_db(&db, |c| {
            let journal: String = c.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(sql)?;
            let sync: i64 = c.query_row("PRAGMA synchronous", [], |r| r.get(0)).map_err(sql)?;
            let fk: i64 = c.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).map_err(sql)?;
            Ok((journal, sync, fk))
        })
        .await
        .unwrap();
        assert_eq!((journal.to_lowercase().as_str(), sync, fk), ("wal", 2, 1));
        // Opening again runs no migration twice.
        drop(db);
        ServerDb::open(tmp.path().to_str().unwrap()).unwrap();
    }

    #[tokio::test]
    async fn login_is_recorded_once_and_updated() {
        let db = ServerDb::open_in_memory();
        with_server_db(&db, |c| record_login(c, "anna@example.com", "aa11", 100)).await.unwrap();
        with_server_db(&db, |c| record_login(c, "anna@example.com", "aa11", 200)).await.unwrap();
        with_server_db(&db, |c| record_login(c, "bob@example.com", "bb22", 150)).await.unwrap();

        let anna = with_server_db(&db, |c| get_user(c, "anna@example.com")).await.unwrap().unwrap();
        assert_eq!(anna.created_at, Some(100), "kept from the first sign-in");
        assert_eq!(anna.last_login_at, Some(200));
        assert!(!anna.must_change_password && anna.disabled_at.is_none() && anna.created_by.is_none());

        let users = with_server_db(&db, list_users).await.unwrap();
        assert_eq!(users.iter().map(|u| u.login.as_str()).collect::<Vec<_>>(), ["anna@example.com", "bob@example.com"]);
        assert_eq!(with_server_db(&db, |c| logins_for_hash(c, "bb22")).await.unwrap(), ["bob@example.com"]);
        assert!(with_server_db(&db, |c| get_user(c, "carl@example.com")).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn admin_log_newest_first() {
        let db = ServerDb::open_in_memory();
        for (at, action) in [(1, "add_user"), (2, "reset_password"), (3, "disable")] {
            with_server_db(&db, move |c| log_admin_action(c, at, "anna@example.com", action, Some("bob@example.com"), None))
                .await
                .unwrap();
        }
        let log = with_server_db(&db, |c| list_admin_log(c, 2)).await.unwrap();
        assert_eq!(log.iter().map(|e| e.action.as_str()).collect::<Vec<_>>(), ["disable", "reset_password"]);
        assert_eq!(log[0].target.as_deref(), Some("bob@example.com"));
        assert_eq!(log[0].admin, "anna@example.com");
    }
}
