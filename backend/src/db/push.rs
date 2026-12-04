//! Web Push subscriptions and the background watch's stored login, per user.
//! See `crate::web_push` and `crate::realtime::background`.

use rusqlite::{Connection, OptionalExtension, params};

/// One browser's push subscription: endpoint and its two keys (base64url).
#[derive(Debug, Clone, PartialEq)]
pub struct PushSubscriptionRow {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

pub fn list_subscriptions(conn: &Connection) -> Result<Vec<PushSubscriptionRow>, String> {
    let mut stmt = conn
        .prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY created_at, rowid")
        .map_err(|e| format!("Failed to read push subscriptions: {e}"))?;
    stmt.query_map([], |r| {
        Ok(PushSubscriptionRow { endpoint: r.get(0)?, p256dh: r.get(1)?, auth: r.get(2)? })
    })
    .and_then(|rows| rows.collect())
    .map_err(|e| format!("Failed to read push subscriptions: {e}"))
}

/// Endpoints with the time each was subscribed (Unix seconds).
pub fn list_devices(conn: &Connection) -> Result<Vec<(String, i64)>, String> {
    let mut stmt = conn
        .prepare("SELECT endpoint, created_at FROM push_subscriptions ORDER BY created_at, rowid")
        .map_err(|e| format!("Failed to read push subscriptions: {e}"))?;
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .and_then(|rows| rows.collect())
        .map_err(|e| format!("Failed to read push subscriptions: {e}"))
}

pub fn count_subscriptions(conn: &Connection) -> Result<usize, String> {
    conn.query_row("SELECT COUNT(*) FROM push_subscriptions", [], |r| r.get::<_, i64>(0))
        .map(|n| n as usize)
        .map_err(|e| format!("Failed to count push subscriptions: {e}"))
}

/// Add a subscription, or replace the keys of one with the same endpoint.
pub fn upsert_subscription(conn: &Connection, sub: &PushSubscriptionRow) -> Result<(), String> {
    conn.execute(
        "INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?1, ?2, ?3)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth",
        params![sub.endpoint, sub.p256dh, sub.auth],
    )
    .map(|_| ())
    .map_err(|e| format!("Failed to save push subscription: {e}"))
}

/// Remove one subscription; returns how many are left.
pub fn delete_subscription(conn: &Connection, endpoint: &str) -> Result<usize, String> {
    conn.execute("DELETE FROM push_subscriptions WHERE endpoint = ?1", params![endpoint])
        .map_err(|e| format!("Failed to delete push subscription: {e}"))?;
    count_subscriptions(conn)
}

pub fn delete_all_subscriptions(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM push_subscriptions", [])
        .map(|_| ())
        .map_err(|e| format!("Failed to delete push subscriptions: {e}"))
}

/// The stored background login: AES-GCM ciphertext and last client contact.
pub fn get_background_login(conn: &Connection) -> Result<Option<(Vec<u8>, u64)>, String> {
    conn.query_row("SELECT ciphertext, last_seen FROM background_login WHERE id = 1", [], |r| {
        Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, i64>(1)? as u64))
    })
    .optional()
    .map_err(|e| format!("Failed to read background login: {e}"))
}

pub fn set_background_login(conn: &Connection, ciphertext: &[u8], last_seen: u64) -> Result<(), String> {
    conn.execute(
        "INSERT INTO background_login (id, ciphertext, last_seen) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET ciphertext = excluded.ciphertext, last_seen = excluded.last_seen",
        params![ciphertext, last_seen as i64],
    )
    .map(|_| ())
    .map_err(|e| format!("Failed to save background login: {e}"))
}

pub fn set_background_last_seen(conn: &Connection, last_seen: u64) -> Result<(), String> {
    conn.execute("UPDATE background_login SET last_seen = ?1 WHERE id = 1", params![last_seen as i64])
        .map(|_| ())
        .map_err(|e| format!("Failed to save background last_seen: {e}"))
}

pub fn delete_background_login(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM background_login", [])
        .map(|_| ())
        .map_err(|e| format!("Failed to delete background login: {e}"))
}

/// Run `f` in a transaction that is synced to disk on commit, also when the
/// connection otherwise runs with `synchronous=NORMAL`: used when moving data
/// out of a file that is deleted right after (a power cut must not lose both).
pub fn durable_transaction<T>(conn: &Connection, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
    let previous: i64 = conn
        .query_row("PRAGMA synchronous", [], |r| r.get(0))
        .map_err(|e| format!("PRAGMA synchronous: {e}"))?;
    conn.execute_batch("PRAGMA synchronous=FULL; BEGIN IMMEDIATE;")
        .map_err(|e| format!("Failed to begin transaction: {e}"))?;
    let result = f(conn).and_then(|v| conn.execute_batch("COMMIT;").map(|_| v).map_err(|e| format!("Commit failed: {e}")));
    if result.is_err() {
        let _ = conn.execute_batch("ROLLBACK;");
    }
    let _ = conn.execute_batch(&format!("PRAGMA synchronous={previous};"));
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::pool::open_test_db;

    fn sub(endpoint: &str, key: &str) -> PushSubscriptionRow {
        PushSubscriptionRow { endpoint: endpoint.into(), p256dh: key.into(), auth: "a".into() }
    }

    #[test]
    fn same_endpoint_replaces_the_keys() {
        let conn = open_test_db();
        upsert_subscription(&conn, &sub("https://a", "k1")).unwrap();
        upsert_subscription(&conn, &sub("https://b", "k2")).unwrap();
        upsert_subscription(&conn, &sub("https://a", "k3")).unwrap();
        let subs = list_subscriptions(&conn).unwrap();
        assert_eq!(subs, vec![sub("https://a", "k3"), sub("https://b", "k2")]);
        assert_eq!(delete_subscription(&conn, "https://a").unwrap(), 1);
        delete_all_subscriptions(&conn).unwrap();
        assert_eq!(count_subscriptions(&conn).unwrap(), 0);
    }

    #[test]
    fn background_login_is_one_row() {
        let conn = open_test_db();
        assert_eq!(get_background_login(&conn).unwrap(), None);
        set_background_login(&conn, b"c1", 10).unwrap();
        set_background_login(&conn, b"c2", 20).unwrap();
        set_background_last_seen(&conn, 30).unwrap();
        assert_eq!(get_background_login(&conn).unwrap(), Some((b"c2".to_vec(), 30)));
        delete_background_login(&conn).unwrap();
        assert_eq!(get_background_login(&conn).unwrap(), None);
    }

    #[test]
    fn durable_transaction_rolls_back_on_error() {
        let conn = open_test_db();
        let r: Result<(), String> = durable_transaction(&conn, |c| {
            upsert_subscription(c, &sub("https://a", "k"))?;
            Err("boom".into())
        });
        assert!(r.is_err());
        assert_eq!(count_subscriptions(&conn).unwrap(), 0);
        durable_transaction(&conn, |c| upsert_subscription(c, &sub("https://a", "k"))).unwrap();
        assert_eq!(count_subscriptions(&conn).unwrap(), 1);
    }
}
