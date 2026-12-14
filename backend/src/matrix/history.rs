//! A personal history removal is a position in the homeserver's room
//! stream. Event timestamps describe when a message was sent, which can be
//! very different from when a bridge adds it to the room.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use matrix_sdk::{Client, Room, room::MessagesOptions};
use rusqlite::{Connection, OptionalExtension, params};

use crate::db;
use super::index;

const PAGE_LIMIT: usize = 4;
/// Most refreshes find a few new events or none: keep the first page small.
const FIRST_PAGE: u32 = 20;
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
    let mut rooms = HashMap::<String, Visibility>::new();
    if let Some(events) = events {
        let mut stmt = conn.prepare(
            "SELECT h.room,e.event FROM chat_history h LEFT JOIN chat_history_events e
             ON e.identity=h.identity AND e.room=h.room AND e.verified=1
             AND e.event IN (SELECT value FROM json_each(?2))
             WHERE h.identity=?1 AND h.cutoff>0"
        ).map_err(|e| e.to_string())?;
        let mut rows = stmt.query(params![identity, events]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let id = row.get::<_, String>(0).map_err(|e| e.to_string())?;
            let visibility = rooms.entry(id).or_default();
            if let Some(event) = row.get::<_, Option<String>>(1).map_err(|e| e.to_string())? {
                visibility.events.insert(event);
            }
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT h.room,(SELECT e.event FROM chat_history_events e WHERE e.identity=h.identity
               AND e.room=h.room AND e.verified=1 AND e.preview_ts IS NOT NULL
               ORDER BY e.preview_ts DESC,e.position DESC LIMIT 1)
             FROM chat_history h WHERE h.identity=?1 AND h.cutoff>0 AND (?2 IS NULL OR h.room=?2)"
        ).map_err(|e| e.to_string())?;
        let mut rows = stmt.query(params![identity, room]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let id = row.get::<_, String>(0).map_err(|e| e.to_string())?;
            let latest: Option<String> = row.get(1).map_err(|e| e.to_string())?;
            rooms.insert(id, Visibility { events: latest.iter().cloned().collect(), latest });
        }
    }
    Ok(rooms)
}

/// Capture an event in the room at the position being removed. Keep the
/// newest event as the stop, including state and encrypted events.
///
/// Page back from the live end of the room (`/messages` without `from`), not
/// from a `/sync` token: Synapse caches identical `/sync` responses (two
/// minutes by default), so a token read that way can be older than events
/// the user has already seen.
pub async fn anchor(room: &Room) -> Result<String, String> {
    let mut from = None;
    for _ in 0..PAGE_LIMIT {
        let page = backward(room, from.as_deref(), 1).await?;
        if let Some(id) = page.chunk.iter().find_map(|event| event.event_id()) {
            return Ok(id.to_string());
        }
        let Some(next) = page.end.filter(|next| Some(next) != from.as_ref()) else { break };
        from = Some(next);
    }
    Err("No room event available to anchor the removal".into())
}

/// Page back from `from`, or from the live end of the room.
async fn backward(room: &Room, from: Option<&str>, limit: u32) -> Result<matrix_sdk::room::Messages, String> {
    let mut request = MessagesOptions::backward();
    request.from = from.map(str::to_owned);
    request.limit = limit.into();
    tokio::time::timeout(REQUEST_TIMEOUT, room.messages(request)).await
        .map_err(|_| "Timed out reading chat history".to_string())?
        .map_err(|e| e.to_string())
}

struct Position {
    anchor: Option<String>,
    pending: Option<String>,
    page_anchor: Option<String>,
    observed_at: Option<u64>,
}

async fn position(db: &db::pool::DbPoolManager, user: &str, identity: &str, room: &str, event: Option<&str>) -> Result<Option<Position>, String> {
    let (identity, room, event) = (identity.to_owned(), room.to_owned(), event.map(str::to_owned));
    db::pool::with_user_db(db, user, move |conn| {
        conn.query_row(
            "SELECT anchor,page_from,page_anchor,
             (SELECT e.observed_at FROM chat_history_events e WHERE
              e.identity=h.identity AND e.room=h.room AND e.event=?3 AND e.verified=1)
             FROM chat_history h WHERE identity=?1 AND room=?2 AND cutoff>0",
            params![identity, room, event], |r| Ok(Position {
                anchor: r.get(0)?,
                pending: r.get(1)?,
                page_anchor: r.get(2)?,
                observed_at: r.get(3)?,
            }),
        ).optional().map_err(|e| e.to_string())
    }).await
}

type HistoryEvent = (String, Option<i64>, u8);

struct Scan {
    newest: Option<String>,
}

fn record_page(
    conn: &Connection, identity: &str, room: &str, events: &[HistoryEvent], scan: &Scan, next: Option<&str>,
) -> Result<(), String> {
    let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
    {
        let mut insert = tx.prepare("INSERT OR IGNORE INTO chat_history_events(identity,room,event,preview_ts,observed_at,indexable,verified)
            VALUES (?,?,?,?,?,?,0)").map_err(|e| e.to_string())?;
        for (event, preview, indexable) in events {
            insert.execute(params![identity, room, event, preview, super::now_ms(), indexable]).map_err(|e| e.to_string())?;
        }
    }
    if let Some(next) = next {
        tx.execute("UPDATE chat_history SET page_from=?1,page_anchor=?2 WHERE identity=?3 AND room=?4",
            params![next,scan.newest,identity,room]).map_err(|e| e.to_string())?;
    } else {
        tx.execute("UPDATE chat_history_events SET verified=1 WHERE identity=? AND room=? AND verified=0",
            [identity,room]).map_err(|e| e.to_string())?;
        tx.execute("UPDATE chat_history SET anchor=COALESCE(?1,anchor),page_from=NULL,page_anchor=NULL
            WHERE identity=?2 AND room=?3", params![scan.newest,identity,room]).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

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
    let Some(saved) = position(db, user, identity, id, event).await? else { return Ok(true) };
    if saved.observed_at.is_some() { return Ok(true) }
    let mut stop = match saved.anchor {
        Some(stop) => stop,
        // Earlier versions allowed removal with a disconnected account.
        None => {
            let stop = anchor(room).await?;
            // Discard documents previously indexed with an unverified boundary.
            index::remove_room_index(user, account, id)?;
            let (identity, id, stop_for_db) = (identity.to_owned(), id.to_owned(), stop.clone());
            db::pool::with_user_db(db, user, move |conn| {
                conn.execute("UPDATE chat_history SET anchor=? WHERE identity=? AND room=?",
                    params![stop_for_db,identity,id]).map(|_| ()).map_err(|e| e.to_string())
            }).await?;
            stop
        }
    };
    let mut follow_pending = saved.pending.is_some() && event.is_some();
    // A scan starts at the live end of the room and goes back to the anchor.
    // An unfinished one continues from where it stopped.
    let mut from = saved.pending;
    let mut scan = Scan { newest: saved.page_anchor };
    for _ in 0..PAGE_LIMIT {
        let page = backward(room, from.as_deref(), if from.is_none() { FIRST_PAGE } else { 100 }).await?;
        // The newest event is still the anchor: nothing new since the last scan.
        if from.is_none() && page.chunk.iter().find_map(|ev| ev.event_id()).is_some_and(|id| id.as_str() == stop) {
            return Ok(event.is_none());
        }
        let mut reached = false;
        let mut events = Vec::new();
        for ev in &page.chunk {
            let Some(id) = ev.event_id() else { continue };
            if id.as_str() == stop {
                reached = true;
                break;
            }
            scan.newest.get_or_insert_with(|| id.to_string());
            let Ok(raw) = ev.raw().deserialize_as::<serde_json::Value>() else { continue };
            if raw.get("state_key").is_some() { continue }
            let preview = super::rooms::event_shown(&raw, ev.kind.is_utd()).and_then(|_| raw["origin_server_ts"].as_i64());
            let indexable = match raw["type"].as_str() {
                Some("m.room.message") if raw["content"]["m.relates_to"]["rel_type"] == "m.replace" => 2,
                Some("m.room.redaction") => 3,
                Some("m.room.message" | "m.room.encrypted") => 1,
                _ => 0,
            };
            events.push((id.to_string(), preview, indexable));
        }
        let next = if reached {
            None
        } else if let Some(next) = page.end.filter(|next| Some(next) != from.as_ref()) {
            Some(next)
        } else {
            // A missing anchor cannot prove that any of these events came
            // after removal. Discard the provisional rows as well.
            let (identity, id) = (identity.to_owned(), id.to_owned());
            db::pool::with_user_db(db, user, move |conn| {
                let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
                tx.execute("DELETE FROM chat_history_events WHERE identity=? AND room=? AND verified=0", [&identity,&id])
                    .map_err(|e| e.to_string())?;
                tx.execute("UPDATE chat_history SET page_from=NULL,page_anchor=NULL WHERE identity=? AND room=?",
                    [&identity,&id]).map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())
            }).await?;
            return Err("Chat history anchor was not found".into());
        };
        events.reverse();
        let (identity_owned, room_owned, next_for_db, scan_for_db) =
            (identity.to_owned(), id.to_owned(), next.clone(), Scan { newest: scan.newest.clone() });
        db::pool::with_user_db(db, user, move |conn| {
            record_page(conn, &identity_owned, &room_owned, &events, &scan_for_db, next_for_db.as_deref())
        }).await?;
        if let Some(next) = next {
            from = Some(next);
        } else {
            if event.is_none() || position(db, user, identity, id, event).await?.is_some_and(|p| p.observed_at.is_some()) {
                return Ok(true);
            }
            if !follow_pending { return Ok(false) }
            // The event arrived after the scan that was being continued
            // began: scan again from the live end.
            follow_pending = false;
            stop = scan.newest.unwrap_or(stop);
            from = None;
            scan = Scan { newest: None };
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
         WHERE e.identity=?1 AND e.verified=1 AND e.indexable>0 AND e.indexed=0 AND (e.indexable=1 OR h.page_from IS NULL)
         ORDER BY e.position LIMIT 1",
        params![identity, account], |r| r.get(0),
    ).optional().map_err(|e| e.to_string())?;
    let Some(room) = room else { return Ok(None) };
    let mut stmt = conn.prepare("SELECT e.event FROM chat_history_events e JOIN chat_history h ON h.identity=e.identity AND h.room=e.room
        WHERE e.identity=?1 AND e.room=?2 AND e.verified=1 AND e.indexable>0 AND e.indexed=0 AND (e.indexable=1 OR h.page_from IS NULL)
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

pub(super) type Delivery = futures::future::BoxFuture<'static, ()>;

/// Keep homeserver pagination off the SDK's sync loop. Ordinary rooms keep
/// their existing delivery path; cleared rooms share one bounded worker.
pub(super) async fn dispatch<F>(
    user: String, room: Room, queue: &tokio::sync::mpsc::Sender<Delivery>,
    job: impl FnOnce(String, Room, bool) -> F,
) where F: std::future::Future<Output = ()> + Send + 'static {
    let result = match index::history_db() {
        Ok(db) => position(db, &user, room.own_user_id().as_str(), room.room_id().as_str(), None).await,
        Err(error) => Err(error),
    };
    match result {
        Ok(None) => job(user, room, false).await,
        Ok(Some(_)) => {
            if queue.try_send(Box::pin(job(user, room, true))).is_err() {
                tracing::warn!("Chat: dropped live delivery while history verification was busy");
            }
        }
        Err(error) => tracing::warn!(%error, "Chat: could not check whether delivery needs history verification"),
    }
}

pub async fn known(user: &str, room: &Room, event: &str) -> Result<bool, String> {
    Ok(position(index::history_db()?, user, room.own_user_id().as_str(), room.room_id().as_str(), Some(event)).await?
        .is_none_or(|p| p.observed_at.is_some()))
}

/// Preserve the startup notification gate for ordinary rooms. For a cleared
/// room use the time the event was verified, even when its sender clock is old.
pub(super) async fn live(user: &str, room: &Room, account: &str, event: &str, sent_at: u64, window: (u64, bool)) -> bool {
    let decision = match index::history_db() {
        Ok(db) => live_with_db(db, user, room, account, event, sent_at, window).await,
        Err(error) => Err(error),
    };
    decision.unwrap_or_else(|error| {
        tracing::warn!(user = %super::short(user), %error, "Chat: could not verify live history");
        false
    })
}

async fn live_with_db(
    db: &db::pool::DbPoolManager, user: &str, room: &Room, account: &str, event: &str, sent_at: u64, (started_at, background): (u64, bool),
) -> Result<bool, String> {
    let Some(p) = position(db, user, room.own_user_id().as_str(), room.room_id().as_str(), Some(event)).await? else {
        return Ok(sent_at >= started_at);
    };
    match p.observed_at {
        Some(observed) => Ok(observed >= started_at),
        None if background => refresh_with_db(db, user, room, account, Some(event)).await,
        // A removal raced with the SDK callback. The background sync and
        // indexer will pick up the event without blocking that callback.
        None => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};
    use axum::{Json, Router, extract::Query, routing::get};
    use serde_json::json;
    use matrix_sdk::ruma::{room_id, user_id};

    type Timeline = Arc<std::sync::Mutex<Vec<serde_json::Value>>>;

    const ALICE: &str = "@alice:example.com";

    fn message(id: &str, ts: u64) -> serde_json::Value {
        json!({"type":"m.room.message","event_id":id,"room_id":"!room:example.com","sender":"@bob:example.com",
            "origin_server_ts":ts,"content":{"msgtype":"m.text","body":id}})
    }

    struct Homeserver {
        client: Client,
        timeline: Timeline,
        requests: Arc<AtomicUsize>,
        server: tokio::task::JoinHandle<()>,
    }

    impl Drop for Homeserver {
        fn drop(&mut self) { self.server.abort() }
    }

    /// A homeserver whose `/messages` pages back through `timeline` (oldest
    /// first); `from` is `t<n>`, the index above the next event to return.
    async fn homeserver(membership: &'static str) -> Homeserver {
        let room_id = room_id!("!room:example.com");
        let timeline: Timeline = Default::default();
        let requests = Arc::new(AtomicUsize::new(0));
        let (events, count) = (timeline.clone(), requests.clone());
        let member = json!({"type":"m.room.member","state_key":ALICE,"sender":ALICE,"event_id":"$member",
            "origin_server_ts":1,"content":{"membership":membership}});
        let rooms = match membership {
            "join" => json!({"join":{(room_id.as_str()):{"state":{"events":[member]}}}}),
            _ => json!({"leave":{(room_id.as_str()):{"timeline":{"events":[member]}}}}),
        };
        let app = Router::new()
            .route("/_matrix/client/versions", get(|| async { Json(json!({"versions":["v1.11"]})) }))
            .route("/_matrix/client/v3/sync", get(move || {
                let rooms = rooms.clone();
                async move { Json(json!({"next_batch":"sdk","rooms":rooms})) }
            }))
            .route("/_matrix/client/v3/rooms/{room}/messages", get(move |Query(q): Query<HashMap<String,String>>| {
                let (events, count) = (events.clone(), count.clone());
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    assert_eq!(q["dir"], "b");
                    assert!(!q.contains_key("to"));
                    let events = events.lock().unwrap();
                    let high = q.get("from").map_or(events.len(), |from| from[1..].parse().unwrap());
                    let low = high.saturating_sub(q["limit"].parse().unwrap());
                    let chunk: Vec<_> = events[low..high].iter().rev().cloned().collect();
                    match low {
                        0 => Json(json!({"start":format!("t{high}"),"chunk":chunk})),
                        _ => Json(json!({"start":format!("t{high}"),"end":format!("t{low}"),"chunk":chunk})),
                    }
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
        Homeserver { client, timeline, requests, server }
    }

    impl Homeserver {
        fn room(&self) -> Room { self.client.get_room(room_id!("!room:example.com")).unwrap() }
        fn send(&self, events: impl IntoIterator<Item = serde_json::Value>) { self.timeline.lock().unwrap().extend(events) }
    }

    fn user_db(user: &str) -> (tempfile::TempDir, db::pool::DbPoolManager) {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().to_str().unwrap();
        crate::auth::user_data::provision_user_data(data, user).unwrap();
        let db = db::pool::DbPoolManager::new(data.into(), 1, Duration::from_secs(60), 1);
        (temp, db)
    }

    async fn remove(db: &db::pool::DbPoolManager, user: &str, anchor: Option<String>) {
        db::pool::with_user_db(db, user, move |conn| {
            conn.execute("INSERT INTO chat_history(identity,account,room,name,network,receiver,shared,latest,cutoff,anchor,active)
                VALUES (?,'main','!room:example.com','','matrix','',1,0,10,?,0)", params![ALICE,anchor])
                .map(|_| ()).map_err(|e| e.to_string())
        }).await.unwrap();
    }

    async fn shown(db: &db::pool::DbPoolManager, user: &str, events: &[&str]) -> Vec<String> {
        let events = serde_json::to_string(events).unwrap();
        let rooms = db::pool::with_user_db(db, user, move |conn| read_rooms(conn, ALICE, None, Some(&events))).await.unwrap();
        let mut shown: Vec<_> = rooms["!room:example.com"].events.iter().cloned().collect();
        shown.sort();
        shown
    }

    #[tokio::test]
    async fn anchor_follows_the_live_end_of_the_room() {
        // Synapse answers an identical /sync request from a cache for two
        // minutes (caches.sync_response_cache_duration), so a stream token
        // read twice can be the same stale one and miss $m1 here. The mock
        // cannot reproduce that cache: it checks that the anchor comes from
        // the live end of /messages, which is not cached.
        let hs = homeserver("join").await;
        hs.send([message("$m0", 1)]);
        assert_eq!(anchor(&hs.room()).await.unwrap(), "$m0");
        hs.send([message("$m1", 2)]);
        assert_eq!(anchor(&hs.room()).await.unwrap(), "$m1");
    }

    #[tokio::test]
    async fn history_position_hides_future_dated_events_and_accepts_late_arrivals() {
        const USER: &str = "position-test";
        let (_temp, db) = user_db(USER);
        let hs = homeserver("join").await;
        let room = hs.room();
        hs.send([message("$older", 1), message("$future", 9000)]);
        let stop = anchor(&room).await.unwrap();
        assert_eq!(stop, "$future");
        remove(&db, USER, Some(stop)).await;

        // Nothing new: one small request, nothing shown.
        let before = hs.requests.load(Ordering::SeqCst);
        assert!(refresh_with_db(&db, USER, &room, "main", None).await.unwrap());
        assert_eq!(hs.requests.load(Ordering::SeqCst), before + 1);

        hs.send([message("$late", 2)]);
        assert!(live_with_db(&db, USER, &room, "main", "$late", 2, (10, true)).await.unwrap());
        assert!(!live_with_db(&db, USER, &room, "main", "$future", 9000, (10, true)).await.unwrap());
        let rooms = db::pool::with_user_db(&db, USER, |conn| read_rooms(conn, ALICE, None, None)).await.unwrap();
        let history = rooms.get("!room:example.com").unwrap();
        assert!(visible(Some(history), Some("$late")));
        assert!(!visible(Some(history), Some("$future")));
        assert!(!visible(Some(history), Some("$older")));
        assert_eq!(history.latest.as_deref(), Some("$late"));

        // The second scan stops at the first one's newest event.
        hs.send([message("$next", 3)]);
        assert!(refresh_with_db(&db, USER, &room, "main", Some("$next")).await.unwrap());
        assert_eq!(shown(&db, USER, &["$older", "$future", "$late", "$next"]).await, ["$late", "$next"]);
    }

    #[tokio::test]
    async fn history_scan_crosses_pages_back_to_the_anchor() {
        const USER: &str = "pages-test";
        let (_temp, db) = user_db(USER);
        let hs = homeserver("join").await;
        let room = hs.room();
        hs.send((0..250).map(|i| message(&format!("$old{i}"), i)));
        remove(&db, USER, Some(anchor(&room).await.unwrap())).await;
        hs.send((0..130).map(|i| message(&format!("$new{i}"), 1000 + i)));
        assert!(refresh_with_db(&db, USER, &room, "main", Some("$new129")).await.unwrap());
        let ids: Vec<String> = (0..250).map(|i| format!("$old{i}")).chain((0..130).map(|i| format!("$new{i}"))).collect();
        let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        let shown = shown(&db, USER, &ids).await;
        assert_eq!(shown.len(), 130);
        assert!(shown.iter().all(|id| id.starts_with("$new")));
    }

    #[test]
    fn provisional_events_stay_hidden_until_the_room_anchor_is_reached() {
        let conn = db::pool::open_test_db();
        let identity = "@alice:example.com";
        let room = "!room:example.com";
        conn.execute("INSERT INTO chat_history(identity,account,room,name,network,receiver,shared,latest,cutoff,anchor,active)
            VALUES (?,'main',?,'','matrix','',1,0,10,'$old',0)", params![identity,room]).unwrap();
        db::chat_index::clear_history(&conn, "main", room).unwrap();
        let scan = Scan { newest: Some("$late".into()) };
        record_page(&conn, identity, room, &[("$late".into(), Some(2), 1)], &scan, Some("more")).unwrap();
        assert!(read_rooms(&conn, identity, None, None).unwrap()[room].latest.is_none());
        assert!(!visible(read_rooms(&conn, identity, None, Some(r#"["$late"]"#)).unwrap().get(room), Some("$late")));
        assert!(pending_index(&conn, identity, "main").unwrap().is_none());
        record_page(&conn, identity, room, &[], &scan, None).unwrap();
        assert_eq!(read_rooms(&conn, identity, None, None).unwrap()[room].latest.as_deref(), Some("$late"));
        assert_eq!(pending_index(&conn, identity, "main").unwrap(), Some((room.into(), vec!["$late".into()])));
    }

}
