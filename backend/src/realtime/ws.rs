use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket};
use axum::extract::WebSocketUpgrade;
use axum::response::{IntoResponse, Response};
use futures::{SinkExt, StreamExt};
use tokio::sync::{broadcast, mpsc};

use crate::auth::session::AccountSession;
use crate::imap::client::ImapCredentials;
use crate::mail_transport::MailTransport;
use crate::realtime::events::EventBus;
use crate::realtime::idle::IdleManager;

/// Largest message or frame a client may send over the WebSocket.
const WS_MAX_INBOUND: usize = 4 * 1024;

fn extract_browser_id(cookie_header: &str) -> Option<String> {
    for segment in cookie_header.split(';') {
        let trimmed = segment.trim();
        if let Some(id) = trimmed.strip_prefix("rav_browser=") {
            let id = id.trim();
            if crate::auth::session::SessionStore::valid_browser_id(id) {
                return Some(id.to_string());
            }
        }
    }
    None
}

fn unix_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Whether the user's last sync cycle finished within one sync round, so a
/// client connecting now may have missed its events.
fn synced_recently(state: &super::worker::SyncState, now: i64) -> bool {
    state.last_ok.is_some_and(|t| now - t <= super::sync::SYNC_INTERVAL_SECS as i64)
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    headers: axum::http::HeaderMap,
    services: crate::routes::AppServices,
) -> Response {
    let crate::routes::AppServices {
        store,
        transport,
        event_bus,
        idle_manager,
        sync_worker_manager,
        db_pool_manager,
        ..
    } = services;
    let browser_id = headers
        .get_all("cookie")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .find_map(extract_browser_id);

    let Some(browser_id) = browser_id else {
        return (
            axum::http::StatusCode::UNAUTHORIZED,
            "Missing browser session",
        )
            .into_response();
    };

    // Only accounts whose own (HttpOnly) session cookie is presented, as
    // auth_guard requires for every API call; the browser cookie alone is
    // readable by page script and must not be enough.
    let tokens = crate::auth::middleware::session_cookies(&headers);
    // Not for a user who must choose a new password or is disabled: nothing
    // is synced for them until then.
    let flags = db_pool_manager.flags();
    let accounts: Vec<AccountSession> = store
        .get_browser_accounts(&browser_id)
        .into_iter()
        .filter(|a| {
            tokens
                .iter()
                .any(|(id, token)| id == &a.account_id && store.get_account_session(&browser_id, id, token).is_some())
                && !flags.must_change(&a.email)
                && !flags.is_disabled(&a.email)
                && !db_pool_manager.gate().is_closed(&a.user_hash)
        })
        .collect();

    if accounts.is_empty() {
        return (
            axum::http::StatusCode::UNAUTHORIZED,
            "No active accounts",
        )
            .into_response();
    }

    // The server only pushes; what a client sends is read for Close and Pong
    // and otherwise ignored, so a few KB per frame is plenty (the default
    // allows 64 MB messages, buffered before they are dropped).
    ws.max_message_size(WS_MAX_INBOUND).max_frame_size(WS_MAX_INBOUND).on_upgrade(move |socket| {
        handle_socket_multi_account(
            socket,
            store,
            accounts,
            transport,
            event_bus,
            idle_manager,
            sync_worker_manager,
        )
    })
}

async fn handle_socket_multi_account(
    socket: WebSocket,
    store: Arc<crate::auth::session::SessionStore>,
    accounts: Vec<AccountSession>,
    transport: Arc<MailTransport>,
    event_bus: Arc<EventBus>,
    idle_manager: Arc<IdleManager>,
    sync_worker_manager: Arc<super::worker::SyncWorkerManager>,
) {
    tracing::info!(account_count = accounts.len(), "WebSocket connected");

    let mut sync_handles: Vec<tokio::task::JoinHandle<()>> = Vec::new();
    let mut forward_handles: Vec<tokio::task::JoinHandle<()>> = Vec::new();

    let (event_tx, mut event_rx) = mpsc::channel::<(String, crate::realtime::events::MailEvent)>(64);

    for session in &accounts {
        let user_hash = session.user_hash.clone();
        let account_id = session.account_id.clone();

        let mut rx = event_bus.subscribe(&user_hash).await;
        let tx = event_tx.clone();
        let aid = account_id.clone();
        // A sync that finished just before this socket subscribed (the one
        // sign-in starts, while the page loaded) sent its events to nobody:
        // have the client reload what it shows.
        if synced_recently(&super::worker::sync_state(&user_hash), unix_now()) {
            let _ = tx.try_send((aid.clone(), crate::realtime::events::MailEvent::FolderUpdated { folder: None }));
        }

        let forward_handle = tokio::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(event) => {
                        if tx.send((aid.clone(), event)).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                }
            }
        });
        forward_handles.push(forward_handle);

        let creds = ImapCredentials {
            host: session.imap_host.clone(),
            port: session.imap_port,
            tls: session.imap_tls,
            email: session.email.clone(),
            password: session.password.clone(),
        };

        if let Some(watch) = super::background::global() {
            watch.remember(&user_hash, creds.clone()).await;
        }

        idle_manager
            .start_idle(
                user_hash.clone(),
                "INBOX".to_string(),
                creds.clone(),
                transport.clone(),
                sync_worker_manager.clone(),
            )
            .await;

        let bell = sync_worker_manager.ensure_worker(user_hash, creds);

        // Keep poking the worker every SYNC_INTERVAL_SECS for as long as this
        // connection is open — the worker itself has no opinion on cadence,
        // it just reacts to wake-ups. Aborted on disconnect below; the worker
        // keeps running for other tabs/callers and self-terminates if nobody
        // rings its bell for a while.
        let keepalive_handle = tokio::spawn(async move {
            let mut interval = tokio::time::interval(
                std::time::Duration::from_secs(super::sync::SYNC_INTERVAL_SECS),
            );
            // The first tick is immediate: a sync at once, so a reconnect
            // (or a page opened after a while) does not wait a whole round.
            loop {
                interval.tick().await;
                bell.notify_one();
            }
        });
        sync_handles.push(keepalive_handle);
    }

    drop(event_tx);

    let (mut ws_tx, mut ws_rx) = socket.split();
    let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(30));
    // The server is stopping: close with "going away", so the client
    // reconnects (to the restarted server) instead of holding up the shutdown.
    let going_away = crate::shutdown::global().requested();
    tokio::pin!(going_away);

    loop {
        tokio::select! {
            _ = &mut going_away => {
                let frame = axum::extract::ws::CloseFrame { code: axum::extract::ws::close_code::AWAY, reason: "".into() };
                let _ = ws_tx.send(Message::Close(Some(frame))).await;
                break;
            }

            Some((account_id, mail_event)) = event_rx.recv() => {
                let msg = serde_json::json!({
                    "accountId": account_id,
                    "event": mail_event,
                });
                if let Ok(json) = serde_json::to_string(&msg)
                    && ws_tx.send(Message::Text(json.into())).await.is_err()
                {
                    break;
                }
            }

            msg = ws_rx.next() => {
                match msg {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Pong(_))) => {}
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }

            _ = ping_interval.tick() => {
                // An account signed out elsewhere (Settings → Security →
                // Sessions): stop sending its mail events; the client
                // reconnects with what is still signed in.
                if accounts.iter().any(|a| !store.account_signed_in(&a.account_id)) {
                    let _ = ws_tx.send(Message::Close(None)).await;
                    break;
                }
                if ws_tx.send(Message::Ping(vec![].into())).await.is_err() {
                    break;
                }
                if let Some(watch) = super::background::global() {
                    for session in &accounts {
                        watch.touch(&session.user_hash).await;
                    }
                }
            }
        }
    }

    tracing::info!("WebSocket disconnected");

    for handle in sync_handles {
        handle.abort();
    }

    for handle in forward_handles {
        handle.abort();
    }

    for session in &accounts {
        idle_manager.stop_idle(&session.user_hash, "INBOX").await;
        event_bus.cleanup(&session.user_hash).await;
    }
}

#[cfg(test)]
mod tests {
    use super::super::worker::SyncState;
    use super::synced_recently;

    /// A client connecting right after a sync (the one sign-in starts) is told
    /// to reload; after a quiet round it is not.
    #[test]
    fn a_sync_within_one_round_counts_as_recent() {
        let now = 1_000_000;
        let at = |t: i64| SyncState { last_ok: Some(t), last_error: None };
        assert!(synced_recently(&at(now - 2), now));
        assert!(synced_recently(&at(now - 30), now));
        assert!(!synced_recently(&at(now - 31), now));
        assert!(!synced_recently(&SyncState::default(), now));
    }
}
