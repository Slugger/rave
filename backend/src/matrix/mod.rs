//! Matrix chat (spike, feature `matrix`; docs/design/matrix-chat.md): one
//! `matrix_sdk::Client` per Rave user who connects a Matrix account, running
//! as that user's Matrix device on this server.
//!
//! - The SDK's SQLite stores live in `DATA_DIR/<user>/matrix/`, encrypted with
//!   a 32-byte key derived (HKDF) from the server key `matrix_store.key` and
//!   the user, so no passphrase KDF runs on every open. As with the other
//!   server keys, whoever has the whole data directory has the key.
//! - The Matrix session (user id, device id, tokens) is sealed with
//!   [`SecretBox`] (purpose `matrix-session`, bound to the user) in
//!   `matrix/session.bin`, and sealed again whenever the SDK refreshes tokens.
//! - Sync is simplified sliding sync (MSC4186) through matrix-sdk-ui's
//!   `SyncService`; new messages go to the user's WebSocket as
//!   [`MailEvent::ChatMessage`], and those the user's own push rules say to
//!   notify about go to Web Push (`kind: "chat"`).
//! - At most `MATRIX_MAX_CLIENTS` clients run at once (default 20).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use hkdf::Hkdf;
use matrix_sdk::config::RequestConfig;
use matrix_sdk::encryption::{BackupDownloadStrategy, EncryptionSettings};
use matrix_sdk::ruma::events::room::message::{OriginalSyncRoomMessageEvent, RoomMessageEventContent};
use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, AnySyncTimelineEvent};
use matrix_sdk::ruma::{MilliSecondsSinceUnixEpoch, OwnedRoomId, RoomId};
use matrix_sdk::sync::Notification;
use matrix_sdk::{Client, Room, SessionChange};
use matrix_sdk::authentication::matrix::MatrixSession;
use matrix_sdk::SqliteStoreConfig;
use matrix_sdk_ui::sync_service::SyncService;
use matrix_sdk_ui::timeline::{RoomExt, Timeline};
use serde::Serialize;
use sha2_10::Sha256;
use tokio::sync::Mutex;

use crate::realtime::events::{EventBus, MailEvent};
use crate::secret_box::SecretBox;

const KEY_FILE: &str = "matrix_store.key";
const SESSION_FILE: &str = "session.bin";
const DEFAULT_MAX_CLIENTS: usize = 20;
/// Connections per SDK store: the default is four per physical core, far
/// more than one user's sync needs.
const STORE_POOL: usize = 4;

static GLOBAL: OnceLock<Arc<MatrixManager>> = OnceLock::new();

pub fn global() -> Option<&'static Arc<MatrixManager>> {
    GLOBAL.get()
}

/// Set up the manager and start the clients of users who connected before.
pub async fn init(data_dir: &str, event_bus: Arc<EventBus>) -> Result<(), String> {
    let file_key = crate::link_proxy::load_or_create_key_file(data_dir, KEY_FILE)?;
    let max_clients = std::env::var("MATRIX_MAX_CLIENTS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_MAX_CLIENTS);
    let manager = Arc::new(MatrixManager {
        data_dir: PathBuf::from(data_dir),
        session_box: SecretBox::derive(&file_key, "matrix-session", false),
        file_key,
        max_clients,
        clients: Mutex::new(HashMap::new()),
        event_bus,
    });
    GLOBAL.set(manager.clone()).map_err(|_| "Matrix already set up".to_string())?;
    // Users with a stored session opted in: start them in the background.
    tokio::spawn(async move {
        let users = manager.stored_users();
        tracing::info!(users = users.len(), max_clients, "Matrix: starting connected users");
        for user in users {
            if let Err(e) = manager.start(&user).await {
                tracing::warn!(user = %short(&user), error = %e, "Matrix: could not start client");
            }
        }
    });
    Ok(())
}

pub struct MatrixManager {
    data_dir: PathBuf,
    file_key: Vec<u8>,
    session_box: SecretBox,
    max_clients: usize,
    clients: Mutex<HashMap<String, Arc<UserClient>>>,
    event_bus: Arc<EventBus>,
}

/// One user's running Matrix device.
pub struct UserClient {
    pub client: Client,
    sync: SyncService,
    timelines: Mutex<HashMap<OwnedRoomId, Arc<Timeline>>>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
    started: Instant,
    pub stats: Arc<std::sync::Mutex<SyncStats>>,
}

/// What the spike measures about a client's first sync.
#[derive(Default, Clone, Serialize)]
pub struct SyncStats {
    pub started_ms: u64,
    /// From start until the sync service first ran.
    pub first_running_ms: Option<u64>,
    /// From start until the room list had every room.
    pub all_rooms_ms: Option<u64>,
    pub rooms: usize,
    pub messages_seen: u64,
    pub notifications: u64,
}

fn short(user: &str) -> &str {
    &user[..user.len().min(8)]
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl MatrixManager {
    fn matrix_dir(&self, user: &str) -> PathBuf {
        self.data_dir.join(user).join("matrix")
    }

    /// The store key of one user: HKDF of the server key, bound to the user.
    fn store_key(&self, user: &str) -> [u8; 32] {
        let mut key = [0u8; 32];
        Hkdf::<Sha256>::new(Some(b"rave matrix store v1"), &self.file_key)
            .expand(user.as_bytes(), &mut key)
            .expect("32 bytes is a valid HKDF length");
        key
    }

    fn aad(user: &str) -> String {
        format!("matrix-session|{user}")
    }

    fn save_session(&self, user: &str, session: &MatrixSession, homeserver: &str) -> Result<(), String> {
        let plain = serde_json::to_vec(&StoredSession { session: session.clone(), homeserver: homeserver.to_string() })
            .map_err(|e| e.to_string())?;
        let sealed = self.session_box.seal(&Self::aad(user), &plain);
        let path = self.matrix_dir(user).join(SESSION_FILE);
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, sealed).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
    }

    fn load_session(&self, user: &str) -> Result<Option<StoredSession>, String> {
        let path = self.matrix_dir(user).join(SESSION_FILE);
        let Ok(sealed) = std::fs::read(&path) else { return Ok(None) };
        let (plain, _) = self.session_box.open(&Self::aad(user), &sealed).ok_or("session does not open")?;
        serde_json::from_slice(&plain).map(Some).map_err(|e| e.to_string())
    }

    /// Users with a stored Matrix session.
    fn stored_users(&self) -> Vec<String> {
        let Ok(dir) = std::fs::read_dir(&self.data_dir) else { return Vec::new() };
        dir.filter_map(|e| e.ok())
            .filter(|e| e.path().join("matrix").join(SESSION_FILE).is_file())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect()
    }

    async fn builder(&self, user: &str, homeserver: &str) -> Result<Client, String> {
        let dir = self.matrix_dir(user);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let key = self.store_key(user);
        let store = SqliteStoreConfig::new(&dir).key(Some(&key)).pool_max_size(STORE_POOL);
        Client::builder()
            .homeserver_url(homeserver)
            .sqlite_store_with_config_and_cache_path(store, None::<&Path>)
            .handle_refresh_tokens()
            .request_config(RequestConfig::new().timeout(Duration::from_secs(60)))
            .with_encryption_settings(EncryptionSettings {
                auto_enable_cross_signing: false,
                // Recovery imports the backup key: then fetch all room keys once.
                backup_download_strategy: BackupDownloadStrategy::OneShot,
                auto_enable_backups: true,
            })
            .build()
            .await
            .map_err(|e| format!("client: {e}"))
    }

    pub async fn get(&self, user: &str) -> Option<Arc<UserClient>> {
        self.clients.lock().await.get(user).cloned()
    }

    pub async fn running(&self) -> usize {
        self.clients.lock().await.len()
    }

    /// Password login (legacy auth); the password is used once, not kept.
    pub async fn connect_password(&self, user: &str, homeserver: &str, login: &str, password: &str) -> Result<String, String> {
        if self.get(user).await.is_some() {
            return Err("Matrix is already connected".into());
        }
        if self.running().await >= self.max_clients {
            return Err("This server has as many Matrix connections as it allows".into());
        }
        // A new device: never resume an older crypto store against it.
        let dir = self.matrix_dir(user);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        }
        let client = self.builder(user, homeserver).await?;
        client
            .matrix_auth()
            .login_username(login, password)
            .initial_device_display_name("Rave")
            .send()
            .await
            .map_err(|e| format!("login: {e}"))?;
        let session = client.matrix_auth().session().ok_or("no session after login")?;
        self.save_session(user, &session, homeserver)?;
        let device = session.meta.device_id.to_string();
        drop(client);
        self.start(user).await?;
        Ok(device)
    }

    /// Start a user's client from the stored session.
    pub async fn start(&self, user: &str) -> Result<(), String> {
        let mut clients = self.clients.lock().await;
        if clients.contains_key(user) {
            return Ok(());
        }
        if clients.len() >= self.max_clients {
            return Err("Matrix client limit reached".into());
        }
        let stored = self.load_session(user)?.ok_or("not connected")?;
        let started = Instant::now();
        let client = self.builder(user, &stored.homeserver).await?;
        client.restore_session(stored.session).await.map_err(|e| format!("restore: {e}"))?;
        let stats = Arc::new(std::sync::Mutex::new(SyncStats { started_ms: now_ms(), ..Default::default() }));
        let mut tasks = Vec::new();

        // Tokens refreshed: seal them again.
        {
            let mut changes = client.subscribe_to_session_changes();
            let (client, user, homeserver) = (client.clone(), user.to_string(), stored.homeserver.clone());
            let me = global().cloned();
            tasks.push(tokio::spawn(async move {
                while let Ok(change) = changes.recv().await {
                    match change {
                        SessionChange::TokensRefreshed => {
                            if let (Some(me), Some(session)) = (&me, client.matrix_auth().session())
                                && let Err(e) = me.save_session(&user, &session, &homeserver)
                            {
                                tracing::warn!(user = %short(&user), error = %e, "Matrix: could not store refreshed tokens");
                            }
                        }
                        SessionChange::UnknownToken(data) => {
                            let soft_logout = data.soft_logout;
                            tracing::warn!(user = %short(&user), soft_logout, "Matrix: the homeserver rejected the token");
                        }
                    }
                }
            }));
        }

        // Every new message to the user's WebSocket.
        let connected_at = MilliSecondsSinceUnixEpoch::now();
        {
            let (bus, user, stats) = (self.event_bus.clone(), user.to_string(), stats.clone());
            client.add_event_handler(move |ev: OriginalSyncRoomMessageEvent, room: Room| {
                let (bus, user, stats) = (bus.clone(), user.clone(), stats.clone());
                async move {
                    stats.lock().unwrap().messages_seen += 1;
                    if ev.origin_server_ts < connected_at {
                        return;
                    }
                    let latency = now_ms().saturating_sub(u64::from(ev.origin_server_ts.0));
                    tracing::info!(user = %short(&user), latency_ms = latency, event = %ev.event_id, "Matrix: chat_ws_event");
                    bus.publish(
                        &user,
                        MailEvent::ChatMessage {
                            room: room.room_id().to_string(),
                            room_name: room.cached_display_name().map(|n| n.to_string()),
                            sender: ev.sender.to_string(),
                            body: ev.content.body().to_string(),
                            event_id: ev.event_id.to_string(),
                            ts: u64::from(ev.origin_server_ts.0),
                        },
                    )
                    .await;
                }
            });
        }

        // What the user's push rules say to notify about, to Web Push.
        {
            let (user, stats) = (user.to_string(), stats.clone());
            client
                .register_notification_handler(move |n: Notification, room: Room, client: Client| {
                    let (user, stats) = (user.clone(), stats.clone());
                    async move { notify(&user, n, room, client, connected_at, stats).await }
                })
                .await;
        }

        let sync = SyncService::builder(client.clone())
            .build()
            .await
            .map_err(|e| format!("sync service: {e}"))?;
        sync.start().await;

        // Spike measurements: first sync.
        {
            let (state, rls, stats, user) = (sync.state(), sync.room_list_service(), stats.clone(), user.to_string());
            tasks.push(tokio::spawn(async move {
                let mut state = state;
                let mut ran = false;
                let mut list = rls.all_rooms().await.ok();
                let mut loading = list.as_ref().map(|l| l.loading_state());
                loop {
                    tokio::select! {
                        s = state.next() => {
                            let Some(s) = s else { break };
                            tracing::info!(user = %short(&user), state = ?s, "Matrix: sync state");
                            if !ran && matches!(s, matrix_sdk_ui::sync_service::State::Running) {
                                ran = true;
                                stats.lock().unwrap().first_running_ms = Some(started.elapsed().as_millis() as u64);
                            }
                        }
                        l = async { match loading.as_mut() { Some(l) => l.next().await, None => std::future::pending().await } } => {
                            let Some(l) = l else { loading = None; continue };
                            if let matrix_sdk_ui::room_list_service::RoomListLoadingState::Loaded { maximum_number_of_rooms } = l {
                                let rooms = rls.client().joined_rooms().len();
                                let mut st = stats.lock().unwrap();
                                st.rooms = rooms;
                                if st.all_rooms_ms.is_none() && maximum_number_of_rooms.is_some_and(|m| rooms as u32 >= m) {
                                    st.all_rooms_ms = Some(started.elapsed().as_millis() as u64);
                                    tracing::info!(user = %short(&user), rooms, ms = st.all_rooms_ms, "Matrix: all rooms loaded");
                                }
                            }
                        }
                    }
                }
                drop(list.take());
            }));
        }

        clients.insert(
            user.to_string(),
            Arc::new(UserClient { client, sync, timelines: Mutex::new(HashMap::new()), tasks, started, stats }),
        );
        tracing::info!(user = %short(user), running = clients.len(), "Matrix: client started");
        Ok(())
    }

    /// Stop a user's client (shutdown, disable, rename, disconnect).
    pub async fn stop(&self, user: &str) {
        let Some(c) = self.clients.lock().await.remove(user) else { return };
        c.sync.stop().await;
        for t in &c.tasks {
            t.abort();
        }
        tracing::info!(user = %short(user), uptime_s = c.started.elapsed().as_secs(), "Matrix: client stopped");
    }

    /// Disconnect: log the device out at the homeserver and forget it here.
    pub async fn disconnect(&self, user: &str) -> Result<(), String> {
        let client = self.get(user).await.map(|c| c.client.clone());
        self.stop(user).await;
        if let Some(client) = client
            && let Err(e) = client.logout().await
        {
            tracing::warn!(user = %short(user), error = %e, "Matrix: logout failed");
        }
        let dir = self.matrix_dir(user);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Bytes on disk under the user's `matrix/`.
    pub fn store_bytes(&self, user: &str) -> u64 {
        fn walk(p: &Path) -> u64 {
            std::fs::read_dir(p)
                .map(|d| {
                    d.filter_map(|e| e.ok())
                        .map(|e| match e.metadata() {
                            Ok(m) if m.is_dir() => walk(&e.path()),
                            Ok(m) => m.len(),
                            Err(_) => 0,
                        })
                        .sum()
                })
                .unwrap_or(0)
        }
        walk(&self.matrix_dir(user))
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct StoredSession {
    session: MatrixSession,
    homeserver: String,
}

impl UserClient {
    /// The room's timeline, made once and kept while the client runs.
    pub async fn timeline(&self, room_id: &RoomId) -> Result<Arc<Timeline>, String> {
        if let Some(t) = self.timelines.lock().await.get(room_id) {
            return Ok(t.clone());
        }
        let room = self.client.get_room(room_id).ok_or("no such room")?;
        let t = Arc::new(room.timeline().await.map_err(|e| e.to_string())?);
        self.timelines.lock().await.insert(room_id.to_owned(), t.clone());
        Ok(t)
    }

    pub async fn send_text(&self, room_id: &RoomId, body: &str) -> Result<(), String> {
        let t = self.timeline(room_id).await?;
        t.send(RoomMessageEventContent::text_markdown(body).into()).await.map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// The push rules said "notify": tell the user's devices (Web Push, kind
/// `chat`). Only events since the client started.
async fn notify(
    user: &str,
    n: Notification,
    room: Room,
    client: Client,
    connected_at: MilliSecondsSinceUnixEpoch,
    stats: Arc<std::sync::Mutex<SyncStats>>,
) {
    if !n.actions.iter().any(|a| a.should_notify()) {
        return;
    }
    let matrix_sdk::deserialized_responses::RawAnySyncOrStrippedTimelineEvent::Sync(raw) = &n.event else { return };
    let Ok(ev) = raw.deserialize() else { return };
    if ev.origin_server_ts() < connected_at || client.user_id() == Some(ev.sender()) {
        return;
    }
    let body = match &ev {
        AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomMessage(m)) => {
            m.as_original().map(|o| o.content.body().to_string())
        }
        AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomEncrypted(_)) => None,
        _ => return,
    };
    stats.lock().unwrap().notifications += 1;
    let latency = now_ms().saturating_sub(u64::from(ev.origin_server_ts().0));
    let room_name = room.cached_display_name().map(|n| n.to_string()).unwrap_or_else(|| room.room_id().to_string());
    let sender = room
        .get_member_no_sync(ev.sender())
        .await
        .ok()
        .flatten()
        .and_then(|m| m.display_name().map(str::to_string))
        .unwrap_or_else(|| ev.sender().to_string());
    tracing::info!(user = %short(user), latency_ms = latency, encrypted_undecrypted = body.is_none(), "Matrix: chat_push_call");
    if let Some(push) = crate::web_push::global() {
        let room_id = room.room_id().to_string();
        if let Err(e) = push.push_chat(user, &room_id, &room_name, &sender, body.as_deref()).await {
            tracing::warn!(error = %e, "Chat push failed");
        }
    }
}
