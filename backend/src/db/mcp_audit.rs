//! The AI agents' audit log (table `mcp_audit`, V088): one row per MCP tool
//! call, shown in Settings → AI agents. See `crate::mcp`.

use rusqlite::{Connection, params};
use serde::Serialize;

/// Rows are kept this long (seconds).
pub const KEEP_SECS: i64 = 30 * 24 * 3600;
/// And at most this many, newest kept.
pub const MAX_ROWS: i64 = 5000;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AuditEntry {
    pub id: i64,
    /// Unix seconds.
    pub at: i64,
    pub token_id: String,
    pub token_name: String,
    pub tool: String,
    pub args_summary: String,
    /// "ok" or "error".
    pub outcome: String,
    pub result_count: Option<i64>,
    pub error: Option<String>,
    pub duration_ms: i64,
}

/// What a tool call adds (the id is the database's).
pub struct NewEntry<'a> {
    pub at: i64,
    pub token_id: &'a str,
    pub token_name: &'a str,
    pub tool: &'a str,
    pub args_summary: &'a str,
    pub ok: bool,
    pub result_count: Option<i64>,
    pub error: Option<&'a str>,
    pub duration_ms: i64,
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

/// Record a call, and drop rows past [`KEEP_SECS`] or [`MAX_ROWS`].
pub fn record(conn: &Connection, e: &NewEntry) -> Result<(), String> {
    conn.execute(
        "INSERT INTO mcp_audit (at, token_id, token_name, tool, args_summary, outcome, result_count, error, duration_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            e.at,
            e.token_id,
            e.token_name,
            e.tool,
            e.args_summary,
            if e.ok { "ok" } else { "error" },
            e.result_count,
            e.error,
            e.duration_ms
        ],
    )
    .map_err(sql)?;
    conn.execute("DELETE FROM mcp_audit WHERE at < ?1", [e.at - KEEP_SECS]).map_err(sql)?;
    conn.execute(
        "DELETE FROM mcp_audit WHERE id <= (SELECT id FROM mcp_audit ORDER BY id DESC LIMIT 1 OFFSET ?1)",
        [MAX_ROWS],
    )
    .map_err(sql)?;
    Ok(())
}

/// The newest `limit` calls, newest first.
pub fn recent(conn: &Connection, limit: u32) -> Result<Vec<AuditEntry>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, at, token_id, token_name, tool, args_summary, outcome, result_count, error, duration_ms
             FROM mcp_audit ORDER BY id DESC LIMIT ?1",
        )
        .map_err(sql)?;
    let rows = stmt
        .query_map([limit], |r| {
            Ok(AuditEntry {
                id: r.get(0)?,
                at: r.get(1)?,
                token_id: r.get(2)?,
                token_name: r.get(3)?,
                tool: r.get(4)?,
                args_summary: r.get(5)?,
                outcome: r.get(6)?,
                result_count: r.get(7)?,
                error: r.get(8)?,
                duration_ms: r.get(9)?,
            })
        })
        .map_err(sql)?;
    rows.collect::<Result<_, _>>().map_err(sql)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::auth::user_data::run_user_migrations(&mut conn).unwrap();
        conn
    }

    fn entry(at: i64, tool: &str) -> NewEntry<'_> {
        NewEntry {
            at,
            token_id: "ab",
            token_name: "Laptop",
            tool,
            args_summary: "{}",
            ok: true,
            result_count: Some(3),
            error: None,
            duration_ms: 12,
        }
    }

    #[test]
    fn records_newest_first_and_forgets_after_thirty_days() {
        let conn = db();
        let now = 2_000_000_000;
        record(&conn, &entry(now - KEEP_SECS - 10, "old")).unwrap();
        record(&conn, &entry(now - 60, "search_mail")).unwrap();
        record(&conn, &NewEntry { ok: false, error: Some("boom"), result_count: None, ..entry(now, "get_message") }).unwrap();
        let rows = recent(&conn, 10).unwrap();
        assert_eq!(rows.iter().map(|r| r.tool.as_str()).collect::<Vec<_>>(), ["get_message", "search_mail"]);
        assert_eq!(rows[0].outcome, "error");
        assert_eq!(rows[0].error.as_deref(), Some("boom"));
        assert_eq!(rows[1].result_count, Some(3));
        assert_eq!(recent(&conn, 1).unwrap().len(), 1);
    }
}
