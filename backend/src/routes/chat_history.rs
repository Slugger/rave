//! Personal history only. Never leave a Matrix room or redact an event.
use std::sync::Arc;

use axum::{Extension, Json};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::auth::session::SessionState;
use crate::db::{self, pool::DbPoolManager};
use crate::error::AppError;
use crate::realtime::events::{EventBus, MailEvent};
use crate::matrix::{self, index};

fn remember(conn: &Connection, identity: &str, account: &str, rooms: &mut [Value]) -> Result<(), String> {
    let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
    for room in rooms {
        if room["bridge_room"].is_string() { continue; }
        // A portal receiver is authoritative. The only currently active login
        // on a network is not enough to identify an old conversation.
        let receiver = if account == "external" { identity } else { room["history_receiver"].as_str().unwrap_or_default() };
        let id = room["id"].as_str().unwrap_or_default();
        let latest = room["ts"].as_i64().unwrap_or_default();
        let name = room["name"].as_str().unwrap_or(id);
        let network = room["network"].as_str().unwrap_or("matrix");
        let shared = room["is_group"].as_bool().unwrap_or(true);
        let existing: Option<(i64, i64, i64)> = tx.query_row(
            "SELECT id,cutoff,latest FROM chat_history WHERE identity=? AND room=?", [identity,id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(|e| e.to_string())?;
        let mut cutoff = 0;
        if let Some((key, through, last)) = existing {
            if through > 0 && latest <= through {
                *room = Value::Null;
                continue;
            }
            if through == 0 || last > through {
                tx.execute("UPDATE chat_history SET name=?1,network=?2,receiver=?3,shared=?4,latest=?5
                    WHERE id=?6 AND (name,network,receiver,shared,latest) != (?1,?2,?3,?4,?5)",
                    params![name,network,receiver,shared,latest,key]).map_err(|e| e.to_string())?;
                room["history_id"] = json!(key);
                continue;
            }
            // A delayed retry must not remove messages that arrived after
            // the previous removal. Give the new conversation a fresh id.
            cutoff = through;
            tx.execute("DELETE FROM chat_history WHERE id=?", [key]).map_err(|e| e.to_string())?;
        }
        tx.execute("INSERT INTO chat_history(identity,account,room,name,network,receiver,shared,latest,cutoff)
            VALUES (?,?,?,?,?,?,?,?,?)", params![identity,account,id,name,network,receiver,shared,latest,cutoff]).map_err(|e| e.to_string())?;
        let key = tx.last_insert_rowid();
        room["history_id"] = json!(key);
    }
    tx.commit().map_err(|e| e.to_string())
}

pub(crate) async fn observe(user: &str, identity: String, account: &'static str, mut rooms: Vec<Value>) -> Result<Vec<Value>, AppError> {
    if rooms.is_empty() { return Ok(rooms); }
    let db = index::history_db().map_err(AppError::InternalError)?;
    db::pool::with_user_db(db, user, move |conn| {
        remember(conn, &identity, account, &mut rooms)?;
        rooms.retain(|r| !r.is_null());
        for room in &mut rooms {
            if let Some(obj) = room.as_object_mut() { obj.remove("history_receiver"); }
        }
        Ok(rooms)
    }).await.map_err(AppError::InternalError)
}

pub async fn list(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<DbPoolManager>>,
) -> Result<Json<Value>, AppError> {
    // Refresh even if the user opened Settings before opening the chat tab.
    if matrix::global().is_some() {
        match super::chat::rooms(Extension(session.clone())).await {
            Ok(_) | Err(AppError::NotFound(_)) => {}
            Err(e) => return Err(e),
        }
    }
    // Upgrades can encounter portals that were already left. Recover their
    // metadata when the SDK still knows them, without joining or importing.
    if let Some(manager) = matrix::global() {
        for c in manager.all(&session.user_hash).await {
            let Some(identity) = c.client.user_id() else { continue };
            let left: Vec<_> = c.client.rooms().into_iter().filter(|r| r.state() == matrix_sdk::RoomState::Left).collect();
            let metadata = futures::future::join_all(left.iter().map(|r| c.meta.left_bridge_history(r))).await;
            observe(&session.user_hash, identity.to_string(), c.account.as_str(), metadata.into_iter().flatten().collect()).await?;
        }
    }
    let rooms = db::pool::with_user_db(&pool, &session.user_hash, |conn| {
        let mut stmt = conn.prepare("SELECT id,name,network,receiver,shared FROM chat_history
            WHERE cutoff=0 OR latest>cutoff ORDER BY network,receiver,name COLLATE NOCASE,id").map_err(|e| e.to_string())?;
        stmt.query_map([], |r| Ok(json!({"history_id": r.get::<_,i64>(0)?, "name": r.get::<_,String>(1)?,
            "network": r.get::<_,String>(2)?, "receiver": r.get::<_,String>(3)?, "shared": r.get::<_,bool>(4)?})))
            .map_err(|e| e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
    }).await.map_err(AppError::InternalError)?;
    Ok(Json(json!({"rooms": rooms})))
}

#[derive(Deserialize)]
pub struct Selection {
    ids: Vec<i64>,
}

async fn remove_one(pool: &DbPoolManager, user: &str, id: i64) -> Result<Option<String>, String> {
    let account: String = db::pool::with_user_db(pool, user, move |conn| {
        conn.query_row("SELECT account FROM chat_history WHERE id=?", [id], |r| r.get(0)).map_err(|e| e.to_string())
    }).await?;
    let guard = index::history_lock(user, &account).await;
    let owner = user.to_owned();
    db::pool::with_user_db(pool, user, move |conn| {
        let _guard = guard;
        let tx = db::write_tx(conn).map_err(|e| e.to_string())?;
        let Some(room) = clear(&tx, id, &account, matrix::now_ms() as i64)? else { return Ok(None) };
        // A failed index write rolls back the selection so it remains retryable.
        index::remove_room_index(&owner, &account, &room)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Some(room))
    }).await
}

fn clear(conn: &Connection, id: i64, account: &str, now: i64) -> Result<Option<String>, String> {
    let room: Option<String> = conn.query_row("UPDATE chat_history SET cutoff=max(?,latest),name='',receiver=''
        WHERE id=? AND account=? AND (cutoff=0 OR latest>cutoff) RETURNING room",
        params![now,id,account], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if let Some(ref room) = room {
        super::chat_actions::clear_room_history(conn, room)?;
        db::chat_index::clear_room(conn, account, room)?;
    }
    Ok(room)
}

pub async fn remove(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<DbPoolManager>>,
    Extension(bus): Extension<Arc<EventBus>>,
    Json(mut b): Json<Selection>,
) -> Result<Json<Value>, AppError> {
    b.ids.sort_unstable();
    b.ids.dedup();
    if b.ids.is_empty() || b.ids.len() > 100 {
        return Err(AppError::BadRequest("Select 1 to 100 conversations".into()));
    }
    let mut failed = Vec::new();
    for id in b.ids {
        match remove_one(&pool, &session.user_hash, id).await {
            Ok(Some(room)) => { bus.publish(&session.user_hash, MailEvent::ChatRoomGone { room }).await; }
            Ok(None) => {}
            Err(_) => failed.push(id),
        }
    }
    Ok(Json(json!({"failed": failed})))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn summary(ts: i64) -> Value {
        json!({"id": "!r:example.com", "name": "Team", "network": "signal", "is_group": true,
            "logins": ["signal:alice"], "ts": ts})
    }

    #[test]
    fn chat_history_is_private_and_new_messages_do_not_restore_old_history() {
        let conn = crate::db::pool::open_test_db();
        let alice = "@alice:example.com";
        let mut rooms = [summary(10)];
        remember(&conn, alice, "main", &mut rooms).unwrap();
        let id = rooms[0]["history_id"].as_i64().unwrap();
        let receiver: String = conn.query_row("SELECT receiver FROM chat_history", [], |r| r.get(0)).unwrap();
        assert!(receiver.is_empty()); // The only login left is not a reliable match.
        assert_eq!(clear(&conn, id, "main", 20).unwrap().as_deref(), Some("!r:example.com"));
        assert!(clear(&conn, id, "main", 30).unwrap().is_none());
        remember(&conn, alice, "main", &mut rooms).unwrap();
        assert!(rooms[0].is_null());
        let mut other = [summary(10)];
        remember(&conn, "@bob:example.com", "external", &mut other).unwrap();
        assert!(!other[0].is_null());
        let mut new = [summary(21)];
        remember(&conn, alice, "main", &mut new).unwrap();
        assert_ne!(new[0]["history_id"], id);
        assert!(clear(&conn, id, "main", 40).unwrap().is_none());
        let cutoff: i64 = conn.query_row("SELECT cutoff FROM chat_history WHERE identity=?", [alice], |r| r.get(0)).unwrap();
        assert_eq!(cutoff, 20);
    }

    #[test]
    fn chat_history_keeps_other_rooms_and_clears_only_selected_index_state() {
        let conn = crate::db::pool::open_test_db();
        let mut rooms = [summary(10), summary(15)];
        rooms[1]["id"] = json!("!other:example.com");
        rooms[1]["history_receiver"] = json!("bob");
        remember(&conn, "@alice:example.com", "main", &mut rooms).unwrap();
        db::chat_index::add_rooms(&conn, "main", &[("!r:example.com".into(), 10), ("!other:example.com".into(), 15)]).unwrap();
        clear(&conn, rooms[0]["history_id"].as_i64().unwrap(), "main", 20).unwrap();
        assert_eq!(db::chat_index::rooms(&conn, "main").unwrap(), ["!other:example.com"]);
        assert_eq!(conn.query_row("SELECT receiver FROM chat_history WHERE cutoff=0", [], |r| r.get::<_,String>(0)).unwrap(), "bob");
    }
}
