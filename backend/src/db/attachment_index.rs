//! Per-message state of attachment indexing (V068): which messages with
//! attachments have had their attachment text indexed, which failed and when
//! to try them again. The text itself lives only in the search index.

use rusqlite::{Connection, params};
use serde::Serialize;

pub const FAILED: i64 = 2;
pub const GAVE_UP: i64 = 3;

/// Failed tries before a message is given up on.
pub const MAX_ATTEMPTS: i64 = 4;

/// Wait before try `attempts + 1`: 15 min, 1 h, 4 h.
fn backoff_secs(attempts: i64) -> i64 {
    15 * 60 * 4i64.pow(attempts.clamp(1, 4) as u32 - 1)
}

/// Messages whose attachments are still to be indexed (newest first): body
/// cached, never looked at or due for another try, in a searched folder.
pub fn pending(conn: &Connection, limit: u32, now: i64) -> Result<Vec<(String, u32)>, String> {
    let sql = format!(
        "SELECT folder, uid FROM messages
         WHERE has_attachments = 1 AND body_cached = 1 AND attachment_state IN (0, 2)
           AND (attachment_state = 0 OR attachment_retry_at <= ?2) AND {}
         ORDER BY date_epoch DESC LIMIT ?1",
        crate::folder_kind::sql_not_excluded(conn, "folder")
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| format!("Failed to prepare attachment backlog: {e}"))?;
    stmt.query_map(params![limit, now], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)))
        .and_then(|rows| rows.collect())
        .map_err(|e| format!("Failed to read attachment backlog: {e}"))
}

/// The message's attachments are in the index (`count` of them with text).
pub fn mark_done(conn: &Connection, folder: &str, uid: u32, count: u32) -> Result<(), String> {
    conn.execute(
        "UPDATE messages SET attachment_state = 1, attachment_retry_at = 0, attachments_indexed = ?3
         WHERE folder = ?1 AND uid = ?2",
        params![folder, uid, count],
    )
    .map(|_| ())
    .map_err(|e| format!("Failed to record indexed attachments: {e}"))
}

/// Extraction failed (some text, `count` attachments, may be indexed): try
/// again after a backoff, or give up after `MAX_ATTEMPTS`.
pub fn mark_failed(conn: &Connection, folder: &str, uid: u32, count: u32, now: i64) -> Result<(), String> {
    let attempts: i64 = conn
        .query_row("SELECT attachment_attempts FROM messages WHERE folder = ?1 AND uid = ?2", params![folder, uid], |r| r.get(0))
        .unwrap_or(0)
        + 1;
    let (state, retry_at) = if attempts >= MAX_ATTEMPTS { (GAVE_UP, 0) } else { (FAILED, now + backoff_secs(attempts)) };
    conn.execute(
        "UPDATE messages SET attachment_state = ?3, attachment_attempts = ?4, attachment_retry_at = ?5,
                attachments_indexed = ?6
         WHERE folder = ?1 AND uid = ?2",
        params![folder, uid, state, attempts, retry_at, count],
    )
    .map(|_| ())
    .map_err(|e| format!("Failed to record an attachment failure: {e}"))
}

/// Start over (the search index was cleared): every message is to do again.
pub fn reset_all(conn: &Connection) -> Result<usize, String> {
    conn.execute(
        "UPDATE messages SET attachment_state = 0, attachment_attempts = 0, attachment_retry_at = 0, attachments_indexed = 0
         WHERE attachment_state != 0 OR attachment_attempts != 0 OR attachments_indexed != 0",
        [],
    )
    .map_err(|e| format!("Failed to reset attachment indexing: {e}"))
}

/// How far attachment indexing has come, for Settings → Status.
#[derive(Debug, Default, Clone, Serialize, PartialEq, Eq)]
pub struct Progress {
    /// Messages with attachments in searched folders.
    pub messages: u64,
    /// Of those, done (indexed, or given up on).
    pub done: u64,
    /// Given up on after repeated failures.
    pub failed: u64,
    /// Waiting for another try.
    pub retrying: u64,
    /// Attachments whose text is in the index.
    pub attachments: u64,
}

pub fn progress(conn: &Connection) -> Result<Progress, String> {
    let sql = format!(
        "SELECT COUNT(*),
                COALESCE(SUM(attachment_state IN (1, 3)), 0),
                COALESCE(SUM(attachment_state = 3), 0),
                COALESCE(SUM(attachment_state = 2), 0),
                COALESCE(SUM(attachments_indexed), 0)
         FROM messages WHERE has_attachments = 1 AND {}",
        crate::folder_kind::sql_not_excluded(conn, "folder")
    );
    conn.query_row(&sql, [], |r| {
        Ok(Progress {
            messages: r.get::<_, i64>(0)? as u64,
            done: r.get::<_, i64>(1)? as u64,
            failed: r.get::<_, i64>(2)? as u64,
            retrying: r.get::<_, i64>(3)? as u64,
            attachments: r.get::<_, i64>(4)? as u64,
        })
    })
    .map_err(|e| format!("Failed to count indexed attachments: {e}"))
}

/// Rave's index holds every message body (none left for the deep indexer)
/// and, when `with_attachments`, every attachment. Both questions are
/// answered from partial indexes (V063, V068).
pub fn index_complete(conn: &Connection, with_attachments: bool) -> Result<bool, String> {
    let not_excluded = crate::folder_kind::sql_not_excluded(conn, "folder");
    let exists = |where_: &str| -> Result<bool, String> {
        conn.query_row(&format!("SELECT EXISTS(SELECT 1 FROM messages WHERE {where_} AND {not_excluded})"), [], |r| r.get(0))
            .map_err(|e| format!("Failed to check the search index: {e}"))
    };
    if exists("body_cached = 0 AND index_failures < 3")? {
        return Ok(false);
    }
    Ok(!with_attachments || !exists("has_attachments = 1 AND body_cached = 1 AND attachment_state IN (0, 2)")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::messages::{UpsertMessageParams, upsert_message};
    use crate::db::pool::open_test_db;

    fn insert(conn: &Connection, folder: &str, uid: u32, has_attachments: bool, body_cached: bool) {
        conn.execute("INSERT OR IGNORE INTO folders (name) VALUES (?1)", params![folder]).unwrap();
        upsert_message(conn, folder, uid, UpsertMessageParams { message_id: None, in_reply_to: None, references_header: None, subject: "s", from_address: "a@b", from_name: "", to_json: "[]", cc_json: "[]", date: "", date_epoch: i64::from(uid), flags_csv: "", size: 1, has_attachments, snippet: "", reaction: None }).unwrap();
        if body_cached {
            conn.execute("UPDATE messages SET body_cached = 1 WHERE folder = ?1 AND uid = ?2", params![folder, uid]).unwrap();
        }
    }

    #[test]
    fn backlog_progress_and_resume() {
        let conn = open_test_db();
        insert(&conn, "INBOX", 1, true, true);
        insert(&conn, "INBOX", 2, true, true);
        insert(&conn, "INBOX", 3, false, true);
        insert(&conn, "INBOX", 4, true, false); // the deep indexer gets it first
        insert(&conn, "Trash", 5, true, true);
        assert_eq!(pending(&conn, 10, 0).unwrap(), [("INBOX".to_string(), 2), ("INBOX".to_string(), 1)]);
        assert_eq!(progress(&conn).unwrap(), Progress { messages: 3, ..Default::default() });

        mark_done(&conn, "INBOX", 2, 3).unwrap();
        // The state is in the database: a restart carries on with what is left.
        assert_eq!(pending(&conn, 10, 0).unwrap(), [("INBOX".to_string(), 1)]);
        assert_eq!(progress(&conn).unwrap(), Progress { messages: 3, done: 1, attachments: 3, ..Default::default() });

        // Failures wait with a growing backoff, then are given up.
        let now = 1_000_000;
        mark_failed(&conn, "INBOX", 1, 0, now).unwrap();
        assert!(pending(&conn, 10, now).unwrap().is_empty());
        assert_eq!(pending(&conn, 10, now + 15 * 60).unwrap().len(), 1);
        assert_eq!(progress(&conn).unwrap().retrying, 1);
        for _ in 1..MAX_ATTEMPTS {
            mark_failed(&conn, "INBOX", 1, 0, now).unwrap();
        }
        assert!(pending(&conn, 10, i64::MAX).unwrap().is_empty());
        assert_eq!(progress(&conn).unwrap(), Progress { messages: 3, done: 2, failed: 1, attachments: 3, retrying: 0 });

        assert_eq!(reset_all(&conn).unwrap(), 2);
        assert_eq!(pending(&conn, 10, 0).unwrap().len(), 2);
    }

    #[test]
    fn backoff_grows() {
        assert_eq!(backoff_secs(1), 900);
        assert_eq!(backoff_secs(2), 3600);
        assert_eq!(backoff_secs(3), 14400);
    }

    #[test]
    fn completeness() {
        let conn = open_test_db();
        assert!(index_complete(&conn, true).unwrap());
        insert(&conn, "INBOX", 1, true, false);
        assert!(!index_complete(&conn, false).unwrap(), "a body still to fetch");
        conn.execute("UPDATE messages SET body_cached = 1", []).unwrap();
        assert!(index_complete(&conn, false).unwrap());
        assert!(!index_complete(&conn, true).unwrap(), "an attachment still to read");
        mark_done(&conn, "INBOX", 1, 1).unwrap();
        assert!(index_complete(&conn, true).unwrap());
        // Junk and trash are not searched, so they do not count.
        insert(&conn, "Junk", 2, true, false);
        assert!(index_complete(&conn, true).unwrap());
    }

    #[test]
    fn backlog_query_uses_its_partial_index() {
        let conn = open_test_db();
        let plan: Vec<String> = conn
            .prepare(&format!(
                "EXPLAIN QUERY PLAN SELECT folder, uid FROM messages
                 WHERE has_attachments = 1 AND body_cached = 1 AND attachment_state IN (0, 2)
                   AND (attachment_state = 0 OR attachment_retry_at <= 5) AND {}
                 ORDER BY date_epoch DESC LIMIT 20",
                crate::folder_kind::sql_not_excluded(&conn, "folder")
            ))
            .unwrap()
            .query_map([], |r| r.get::<_, String>(3))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert!(plan.iter().any(|p| p.contains("idx_messages_attachments_pending")), "{plan:?}");
    }
}
