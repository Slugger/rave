//! Rooms the user was removed from without sync saying so. Continuwuity's
//! sliding sync lists joined rooms only, so a room the user was kicked from
//! (a bridge deleting its portal) just stops coming, and the client keeps it
//! as joined. Now and then the server's joined rooms are compared with the
//! client's; a room the server no longer has the user in is marked left
//! (`Room::leave` takes the server's "not in this room" as left), so it
//! leaves the chat list, the badge and the search index.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use matrix_sdk::ruma::api::client::membership::{joined_members, joined_rooms};
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::OwnedRoomId;
use matrix_sdk::Client;
use tokio::time::Instant;

use super::short;
use crate::realtime::events::{EventBus, MailEvent};

/// First check after start (sync settles first), then this often.
const FIRST: Duration = Duration::from_secs(60);
const EVERY: Duration = Duration::from_secs(10 * 60);
/// More rooms than this gone at once (or over half of them) looks like the
/// server answering wrong, not portals deleted: nothing is let go then.
const MAX_GONE: usize = 5;
/// A room that could not be marked left is tried again after this.
const RETRY_LEAVE: Duration = Duration::from_secs(6 * 3600);

pub fn spawn(client: Client, bus: Arc<EventBus>, user: String) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        tokio::time::sleep(FIRST).await;
        let mut failed = HashMap::new();
        loop {
            check(&client, &bus, &user, &mut failed).await;
            tokio::time::sleep(EVERY).await;
        }
    })
}

async fn check(client: &Client, bus: &EventBus, user: &str, failed: &mut HashMap<OwnedRoomId, Instant>) {
    let Ok(server) = client.send(joined_rooms::v3::Request::new()).await else { return };
    let server: HashSet<_> = server.joined_rooms.into_iter().collect();
    let Some(me) = client.user_id().map(ToOwned::to_owned) else { return };
    failed.retain(|_, at| at.elapsed() < RETRY_LEAVE);
    let ours = client.joined_rooms();
    let missing: Vec<_> = ours.iter().filter(|r| !server.contains(r.room_id()) && !failed.contains_key(r.room_id())).collect();
    if missing.len() > MAX_GONE || missing.len() * 2 > ours.len() {
        tracing::warn!(user = %short(user), missing = missing.len(), of = ours.len(), "Matrix: too many rooms look gone; none let go");
        return;
    }
    for room in missing {
        // Asked once more, for this room alone, before letting it go: only
        // a clear "not in this room" (or a member list without the user)
        // counts, never a network error.
        let gone = match client.send(joined_members::v3::Request::new(room.room_id().to_owned())).await {
            Ok(r) => !r.joined.contains_key(&me),
            Err(e) => matches!(e.client_api_error_kind(), Some(ErrorKind::Forbidden | ErrorKind::NotFound)),
        };
        if !gone {
            continue;
        }
        let id = room.room_id().to_string();
        if let Err(e) = room.leave().await {
            failed.insert(room.room_id().to_owned(), Instant::now());
            tracing::warn!(user = %short(user), error = %e, "Matrix: could not mark a room left");
            continue;
        }
        tracing::info!(user = %short(user), "Matrix: a room the user was removed from left the list");
        bus.publish(user, MailEvent::ChatRoomGone { room: id }).await;
    }
}
