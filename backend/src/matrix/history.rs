//! A personal history removal is a position in the homeserver's room
//! stream. Event timestamps describe when a message was sent, which can be
//! very different from when a bridge adds it to the room.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use matrix_sdk::{Client, Room, room::MessagesOptions};
use matrix_sdk::ruma::api::client::{filter::FilterDefinition, sync::sync_events::v3};
use matrix_sdk::ruma::presence::PresenceState;
use rusqlite::{Connection, OptionalExtension, params};

use crate::db;
use super::index;

const PAGE_LIMIT: usize = 4;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct Visibility {
    pub events: HashSet<String>,
    pub latest: Option<String>,
}

pub fn visible(history: Option<&Visibility>, event: Option<&str>) -> bool {
    history.is_none_or(|h| event.is_some_and(|id| h.events.contains(id)))
}

pub async fn rooms(user: &str, client: &Client, room: Option<String>) -> Result<HashMap<String, Visibility>, String> {
    let identity = client.user_id().ok_or("Chat identity unavailable")?.to_string();
    db::pool::with_user_db(index::history_db()?, user, move |conn| read_rooms(conn, &identity, room.as_deref(), None)).await
}

pub async fn for_events(user: &str, client: &Client, events: Vec<String>) -> Result<HashMap<String, Visibility>, String> {
    let identity = client.user_id().ok_or("Chat identity unavailable")?.to_string();
    let events = serde_json::to_string(&events).map_err(|e| e.to_string())?;
    db::pool::with_user_db(index::history_db()?, user, move |conn| read_rooms(conn, &identity, None, Some(&events))).await
}

pub(super) async fn cleared_rooms(user: &str, client: &Client) -> Result<HashSet<String>, String> {
    let identity = client.user_id().ok_or("Chat identity unavailable")?.to_string();
    db::pool::with_user_db(index::history_db()?, user, move |conn| {
        let mut stmt = conn.prepare("SELECT room FROM chat_history WHERE identity=? AND cutoff>0").map_err(|e| e.to_string())?;
        stmt.query_map([identity], |row| row.get(0)).map_err(|e| e.to_string())?
            .collect::<Result<HashSet<_>,_>>().map_err(|e| e.to_string())
    }).await
}

fn read_rooms(conn: &Connection, identity: &str, room: Option<&str>, events: Option<&str>) -> Result<HashMap<String, Visibility>, String> {
    let mut stmt = conn.prepare(
        "SELECT h.room, e.event, e.preview_ts FROM chat_history h LEFT JOIN chat_history_events e
         ON e.identity=h.identity AND e.room=h.room AND (?3 IS NULL OR e.event IN (SELECT value FROM json_each(?3)))
         WHERE h.identity=?1 AND h.cutoff>0 AND (?2 IS NULL OR h.room=?2)
         ORDER BY e.preview_ts, e.position"
    ).map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![identity, room, events]).map_err(|e| e.to_string())?;
    let mut rooms = HashMap::<String, Visibility>::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let id = row.get::<_, String>(0).map_err(|e| e.to_string())?;
        let visibility = rooms.entry(id).or_default();
        if let Some(event) = row.get::<_, Option<String>>(1).map_err(|e| e.to_string())? {
            if row.get::<_, Option<i64>>(2).map_err(|e| e.to_string())?.is_some() {
                visibility.latest = Some(event.clone());
            }
            visibility.events.insert(event);
        }
    }
    Ok(rooms)
}

/// Get a live stream token without changing the SDK's sliding sync state
/// or requesting any room data from the homeserver.
pub async fn boundary(client: &Client) -> Result<String, String> {
    let mut request = v3::Request::new();
    request.filter = Some(FilterDefinition::ignore_all().into());
    request.set_presence = PresenceState::Offline;
    let response = tokio::time::timeout(REQUEST_TIMEOUT, client.send(request)).await
        .map_err(|_| "Timed out reading the chat position".to_string())?
        .map_err(|e| e.to_string())?;
    if response.next_batch.is_empty() { return Err("No chat position returned".into()) }
    Ok(response.next_batch)
}

struct Position {
    cursor: Option<String>,
    pending: Option<(String, String)>,
    observed_at: Option<u64>,
}

async fn position(db: &db::pool::DbPoolManager, user: &str, identity: &str, room: &str, event: Option<&str>) -> Result<Option<Position>, String> {
    let (identity, room, event) = (identity.to_owned(), room.to_owned(), event.map(str::to_owned));
    db::pool::with_user_db(db, user, move |conn| {
        conn.query_row(
            "SELECT cursor,page_from,page_end,(SELECT e.observed_at FROM chat_history_events e WHERE
             e.identity=h.identity AND e.room=h.room AND e.event=?3)
             FROM chat_history h WHERE identity=?1 AND room=?2 AND cutoff>0",
            params![identity, room, event], |r| Ok(Position {
                cursor: r.get(0)?,
                pending: r.get::<_, Option<String>>(1)?.zip(r.get(2)?),
                observed_at: r.get(3)?,
            }),
        ).optional().map_err(|e| e.to_string())
    }).await
}

fn record_page(
    conn: &Connection, identity: &str, room: &str, events: &[(String, Option<i64>, u8)],
    end: &str, next: Option<&str>, now: u64,
) -> Result<(), String> {
    let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
    {
        let mut insert = tx.prepare("INSERT OR IGNORE INTO chat_history_events(identity,room,event,preview_ts,observed_at,indexable) VALUES (?,?,?,?,?,?)")
            .map_err(|e| e.to_string())?;
        for (event, preview, indexable) in events {
            insert.execute(params![identity, room, event, preview, now, indexable]).map_err(|e| e.to_string())?;
        }
    }
    tx.execute("UPDATE chat_history SET
        cursor=CASE WHEN ?1 IS NULL THEN ?2 ELSE cursor END,
        page_from=?1,page_end=CASE WHEN ?1 IS NULL THEN NULL ELSE ?2 END WHERE identity=?3 AND room=?4",
        params![next, end, identity, room]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// Verify an event from sync, or catch up a room being opened after a gap.
/// Keep the previous live token as the lower limit of every backward page:
/// a continuation token on its own may represent a historical position.
pub async fn refresh(user: &str, room: &Room, account: &str, event: Option<&str>) -> Result<bool, String> {
    refresh_with_db(index::history_db()?, user, room, account, event).await
}

async fn refresh_with_db(db: &db::pool::DbPoolManager, user: &str, room: &Room, account: &str, event: Option<&str>) -> Result<bool, String> {
    let identity = room.own_user_id().as_str();
    let id = room.room_id().as_str();
    if position(db, user, identity, id, event).await?.is_none_or(|p| p.observed_at.is_some()) {
        return Ok(true);
    }
    let _guard = index::history_lock(user, account).await;
    let Some(position) = position(db, user, identity, id, event).await? else { return Ok(true) };
    if position.observed_at.is_some() { return Ok(true) }
    let Some(mut cursor) = position.cursor else {
        // If the account was disconnected, the first verifiable position
        // becomes the boundary. Events already present stay hidden.
        let start = boundary(&room.client()).await?;
        index::remove_room_index(user, account, id)?;
        let (identity, id) = (identity.to_owned(), id.to_owned());
        db::pool::with_user_db(db, user, move |conn| {
            record_page(conn, &identity, &id, &[], &start, None, super::now_ms())
        }).await?;
        return Ok(event.is_none());
    };
    let mut follow_pending = position.pending.is_some() && event.is_some();
    let (mut from, mut end) = match position.pending {
        Some(pending) => pending,
        None => {
            let end = boundary(&room.client()).await?;
            if cursor == end { return Ok(event.is_none()) }
            (end.clone(), end)
        }
    };
    for _ in 0..PAGE_LIMIT {
        let mut request = MessagesOptions::backward();
        request.from = Some(from.clone());
        request.to = Some(cursor.clone());
        request.limit = 100u32.into();
        let page = tokio::time::timeout(REQUEST_TIMEOUT, room.messages(request)).await
            .map_err(|_| "Timed out reading newer chat events".to_string())?
            .map_err(|e| e.to_string())?;
        let events: Vec<_> = page.chunk.iter().rev().filter_map(|ev| {
            let id = ev.event_id()?.to_string();
            let raw: serde_json::Value = ev.raw().deserialize_as().ok()?;
            let preview = super::rooms::event_shown(&raw, ev.kind.is_utd()).and_then(|_| raw["origin_server_ts"].as_i64());
            let indexable = match raw["type"].as_str() {
                Some("m.room.message") if raw["content"]["m.relates_to"]["rel_type"] == "m.replace" => 2,
                Some("m.room.redaction") => 3,
                Some("m.room.message" | "m.room.encrypted") => 1,
                _ => 0,
            };
            Some((id, preview, indexable))
        }).collect();
        let found = event.is_some_and(|target| events.iter().any(|(id, _, _)| id == target));
        let next = page.end.filter(|next| next != &cursor);
        if next.as_ref() == Some(&from) { return Err("Chat position did not advance".into()) }
        {
            let (identity, id, end, next) = (identity.to_owned(), id.to_owned(), end.clone(), next.clone());
            db::pool::with_user_db(db, user, move |conn| {
                record_page(conn, &identity, &id, &events, &end, next.as_deref(), super::now_ms())
            }).await?;
        }
        if found { return Ok(true) }
        if let Some(next) = next {
            from = next;
        } else if follow_pending {
            follow_pending = false;
            cursor = end;
            end = boundary(&room.client()).await?;
            if cursor == end { return Ok(false) }
            from = end.clone();
        } else {
            return Ok(event.is_none());
        }
    }
    Ok(false)
}

/// Once history is removed, the index works through verified event IDs.
/// A reconnect or index rebuild has no reason to page the removed history.
pub(super) fn finish_backfill(conn: &Connection, identity: &str, account: &str) -> Result<(), String> {
    conn.execute("UPDATE chat_index_rooms SET done=1,token=NULL,synced_ts=last_ts
        WHERE account=?1 AND (done=0 OR synced_ts!=last_ts)
        AND room_id IN (SELECT room FROM chat_history WHERE identity=?2 AND cutoff>0)",
        params![account, identity]).map(|_| ()).map_err(|e| e.to_string())
}

pub(super) fn pending_index(
    conn: &Connection, identity: &str, account: &str,
) -> Result<Option<(String, Vec<String>)>, String> {
    let room: Option<String> = conn.query_row(
        "SELECT e.room FROM chat_history_events e JOIN chat_index_rooms r ON r.account=?2 AND r.room_id=e.room
         JOIN chat_history h ON h.identity=e.identity AND h.room=e.room
         WHERE e.identity=?1 AND e.indexable>0 AND e.indexed=0 AND (e.indexable=1 OR h.page_from IS NULL)
         ORDER BY e.position LIMIT 1",
        params![identity, account], |r| r.get(0),
    ).optional().map_err(|e| e.to_string())?;
    let Some(room) = room else { return Ok(None) };
    let mut stmt = conn.prepare("SELECT e.event FROM chat_history_events e JOIN chat_history h ON h.identity=e.identity AND h.room=e.room
        WHERE e.identity=?1 AND e.room=?2 AND e.indexable>0 AND e.indexed=0 AND (e.indexable=1 OR h.page_from IS NULL)
        ORDER BY e.indexable,e.position LIMIT 50").map_err(|e| e.to_string())?;
    let events = stmt.query_map(params![identity,room], |r| r.get(0)).map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())?;
    Ok(Some((room, events)))
}

pub(super) fn mark_indexed(conn: &Connection, identity: &str, events: &[String]) -> Result<(), String> {
    if events.is_empty() { return Ok(()) }
    let events = serde_json::to_string(events).map_err(|e| e.to_string())?;
    conn.execute("UPDATE chat_history_events SET indexed=1 WHERE identity=?1 AND indexed=0 AND indexable>0
        AND event IN (SELECT value FROM json_each(?2))", params![identity, events]).map(|_| ()).map_err(|e| e.to_string())
}

pub(super) fn reset_index(conn: &Connection, identity: &str) -> Result<(), String> {
    conn.execute("UPDATE chat_history_events SET indexed=0 WHERE identity=? AND indexable>0 AND indexed=1", [identity])
        .map(|_| ()).map_err(|e| e.to_string())
}

pub async fn known(user: &str, room: &Room, event: &str) -> Result<bool, String> {
    Ok(position(index::history_db()?, user, room.own_user_id().as_str(), room.room_id().as_str(), Some(event)).await?
        .is_none_or(|p| p.observed_at.is_some()))
}

/// Preserve the startup notification gate for ordinary rooms. For a cleared
/// room use the time the event was verified, even when its sender clock is old.
pub async fn live(user: &str, room: &Room, account: &str, event: &str, sent_at: u64, started_at: u64) -> bool {
    let decision = match index::history_db() {
        Ok(db) => live_with_db(db, user, room, account, event, sent_at, started_at).await,
        Err(error) => Err(error),
    };
    decision.unwrap_or_else(|error| {
        tracing::warn!(user = %super::short(user), %error, "Chat: could not verify live history");
        false
    })
}

async fn live_with_db(
    db: &db::pool::DbPoolManager, user: &str, room: &Room, account: &str, event: &str, sent_at: u64, started_at: u64,
) -> Result<bool, String> {
    let Some(p) = position(db, user, room.own_user_id().as_str(), room.room_id().as_str(), Some(event)).await? else {
        return Ok(sent_at >= started_at);
    };
    match p.observed_at {
        Some(observed) => Ok(observed >= started_at),
        None => refresh_with_db(db, user, room, account, Some(event)).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};
    use axum::{Json, Router, extract::Query, routing::get};
    use serde_json::json;
    use matrix_sdk::ruma::{room_id, user_id};

    #[tokio::test]
    async fn history_position_hides_future_dated_events_and_accepts_late_arrivals() {
        const USER: &str = "position-test";
        let room_id = room_id!("!room:example.com");
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().to_str().unwrap();
        crate::auth::user_data::provision_user_data(data, USER).unwrap();
        let db = db::pool::DbPoolManager::new(data.into(), 1, Duration::from_secs(60), 1);

        let calls = Arc::new(AtomicUsize::new(0));
        let app = Router::new()
            .route("/_matrix/client/versions", get(|| async { Json(json!({"versions":["v1.11"]})) }))
            .route("/_matrix/client/v3/sync", get(move |Query(q): Query<HashMap<String,String>>| {
                let calls = calls.clone();
                async move {
                    if q.get("filter").is_some_and(|filter| filter.contains(r#""rooms":[]"#)) {
                        let token = if calls.fetch_add(1, Ordering::SeqCst) == 0 { "cut" } else { "high" };
                        return Json(json!({"next_batch":token}));
                    }
                    Json(json!({"next_batch":"sdk", "rooms":{"join":{(room_id.as_str()):{
                        "state":{"events":[{"type":"m.room.member","state_key":"@alice:example.com",
                            "sender":"@alice:example.com","event_id":"$join","origin_server_ts":1,"content":{"membership":"join"}}]},
                        "timeline":{"events":[{"type":"m.room.message","event_id":"$future","sender":"@bob:example.com",
                            "origin_server_ts":9000,"content":{"msgtype":"m.text","body":"Earlier arrival"}}]}
                    }}}}))
                }
            }))
            .route("/_matrix/client/v3/rooms/{room}/messages", get(move |Query(q): Query<HashMap<String,String>>| async move {
                assert_eq!(q["to"], "cut");
                assert_eq!(q["dir"], "b");
                match q["from"].as_str() {
                    "high" => Json(json!({"start":"high","end":"more","chunk":[]})),
                    "more" => Json(json!({"start":"more","end":"cut","chunk":[{"type":"m.room.message",
                        "event_id":"$late","room_id":room_id.as_str(),"sender":"@bob:example.com","origin_server_ts":2,
                        "content":{"msgtype":"m.text","body":"Later arrival"}}]})),
                    other => panic!("Unexpected position {other}"),
                }
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = Client::builder().homeserver_url(&url).build().await.unwrap();
        client.restore_session(matrix_sdk::authentication::matrix::MatrixSession {
            meta: matrix_sdk::SessionMeta { user_id: user_id!("@alice:example.com").to_owned(), device_id: "TEST".into() },
            tokens: matrix_sdk::SessionTokens { access_token: "test".into(), refresh_token: None },
        }).await.unwrap();
        client.sync_once(matrix_sdk::config::SyncSettings::default()).await.unwrap();
        let room = client.get_room(room_id).unwrap();
        let cut = boundary(&client).await.unwrap();
        assert_eq!(cut, "cut");
        db::pool::with_user_db(&db, USER, move |conn| {
            conn.execute("INSERT INTO chat_history(identity,account,room,name,network,receiver,shared,latest,cutoff,cursor,active)
                VALUES ('@alice:example.com','main',?,'','matrix','',1,9000,10,?,0)", params![room_id.as_str(),cut])
                .map(|_| ()).map_err(|e| e.to_string())
        }).await.unwrap();

        assert!(live_with_db(&db, USER, &room, "main", "$late", 2, 10).await.unwrap());
        assert!(!live_with_db(&db, USER, &room, "main", "$future", 9000, 10).await.unwrap());
        let rooms = db::pool::with_user_db(&db, USER, |conn| read_rooms(conn, "@alice:example.com", None, None)).await.unwrap();
        let history = rooms.get(room_id.as_str()).unwrap();
        assert!(visible(Some(history), Some("$late")));
        assert!(!visible(Some(history), Some("$future")));
        assert_eq!(history.latest.as_deref(), Some("$late"));
        server.abort();
    }
}
