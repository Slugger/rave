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
//! - `MATRIX_MODE=internal` ([`internal`]): Rave runs against its own
//!   non-federated homeserver, registers each user's account there itself
//!   (the password sealed in `matrix-account.bin` next to `matrix/`, so turning
//!   chat off and on again keeps the account and its bridged chats), joins
//!   the portal rooms its bridges invite the user to, and drives bridge logins
//!   ([`bridges`]). No recovery or cross-signing in this mode: the portals are
//!   unencrypted.
//! - External accounts ([`external`]): besides that main account a user may
//!   connect their own account on another homeserver (matrix.org, ...),
//!   [`Account::External`], with its own store in `matrix-ext/`, its own
//!   client, end-to-end encryption with recovery and verification
//!   ([`verify`]). Its rooms join the same chat list.

pub mod bridges;
pub mod external;
pub mod internal;
pub mod rooms;
pub mod verify;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use hkdf::Hkdf;
use matrix_sdk::config::RequestConfig;
use matrix_sdk::encryption::{BackupDownloadStrategy, EncryptionSettings};
use matrix_sdk::ruma::api::client::account::register;
use matrix_sdk::ruma::api::client::uiaa::{AuthData, RegistrationToken};
use matrix_sdk::ruma::api::error::ErrorKind;
use matrix_sdk::ruma::events::room::member::{MembershipState, StrippedRoomMemberEvent};
use matrix_sdk::ruma::events::room::message::{OriginalSyncRoomMessageEvent, RoomMessageEventContent};
use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, AnySyncTimelineEvent};
use matrix_sdk::ruma::{MilliSecondsSinceUnixEpoch, OwnedRoomId, RoomId};
use matrix_sdk::sync::Notification;
use matrix_sdk::{AuthSession, Client, Room, RoomState, SessionChange};
use matrix_sdk::authentication::matrix::MatrixSession;
use matrix_sdk::authentication::oauth::OAuthSession;
use matrix_sdk::encryption::verification::VerificationRequest;
use matrix_sdk::ruma::events::key::verification::request::ToDeviceKeyVerificationRequestEvent;
use matrix_sdk::SqliteStoreConfig;
use matrix_sdk_ui::sync_service::SyncService;
use matrix_sdk_ui::timeline::{RoomExt, Timeline};
use serde::Serialize;
use sha2_10::Sha256;
use tokio::sync::{Mutex, Notify};

use self::bridges::BridgeLogins;
use self::external::External;
use self::internal::InternalConfig;
use self::rooms::{RoomMeta, Throttle};
use crate::realtime::events::{EventBus, MailEvent};
use crate::secret_box::SecretBox;

const KEY_FILE: &str = "matrix_store.key";
const SESSION_FILE: &str = "session.bin";
/// Internal mode: the account Rave registered, outside `matrix/` (which a
/// disconnect removes).
const ACCOUNT_FILE: &str = "matrix-account.bin";
/// How often invites are looked over for bridge portals to join, besides
/// when one arrives.
const INVITE_SWEEP: Duration = Duration::from_secs(10);
/// Joining a portal is tried this often before it is left as an invite.
const MAX_JOIN_ATTEMPTS: u8 = 3;
/// Starting a stored client at boot is retried this often.
const START_RETRIES: u32 = 12;
/// Longest wait between retries (start at boot, sync after an error).
const MAX_BACKOFF: Duration = Duration::from_secs(300);
const DEFAULT_MAX_CLIENTS: usize = 20;
/// Connections per SDK store: the default is four per physical core, far
/// more than one user's sync needs.
const STORE_POOL: usize = 4;
/// At most one `ChatRoomUpdate` per room this often.
const ROOM_UPDATE_GAP: Duration = Duration::from_secs(1);
/// How often the user's own bridge ghosts are looked up again, besides after
/// a bridge login.
const OWN_GHOSTS_REFRESH: Duration = Duration::from_secs(600);

static GLOBAL: OnceLock<Arc<MatrixManager>> = OnceLock::new();

/// Which of a user's Matrix accounts: the main one (internal mode's, on
/// Rave's own homeserver) or their own account on another homeserver.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Account {
    #[default]
    Main,
    External,
}

impl Account {
    pub fn as_str(self) -> &'static str {
        match self {
            Account::Main => "main",
            Account::External => "external",
        }
    }

    /// The store directory in the user's data directory.
    fn dir_name(self) -> &'static str {
        match self {
            Account::Main => "matrix",
            Account::External => "matrix-ext",
        }
    }
}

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
    let (internal, updates) = match InternalConfig::from_env()? {
        Some((cfg, updates)) => (Some(cfg), Some(updates)),
        None => (None, None),
    };
    // Bridge login steps to the user's WebSocket.
    if let Some(mut updates) = updates {
        let bus = event_bus.clone();
        tokio::spawn(async move {
            while let Some(u) = updates.recv().await {
                // A new network login: its ghost is the user from now on.
                if u.step["type"] == "complete"
                    && let Some(c) = match global() {
                        Some(m) => m.get(&u.user).await,
                        None => None,
                    }
                {
                    c.refresh_own.notify_one();
                }
                bus.publish(&u.user, MailEvent::ChatBridgeLogin { bridge: u.bridge, login_id: u.login_id, step: u.step }).await;
            }
        });
    }
    let manager = Arc::new(MatrixManager {
        data_dir: PathBuf::from(data_dir),
        session_box: SecretBox::derive(&file_key, "matrix-session", false),
        file_key,
        max_clients,
        clients: Mutex::new(HashMap::new()),
        external: Mutex::new(HashMap::new()),
        event_bus,
        internal,
        ext: External::from_env()?,
    });
    GLOBAL.set(manager.clone()).map_err(|_| "Matrix already set up".to_string())?;
    // Users with a stored session opted in: start them in the background.
    tokio::spawn(async move {
        let users = manager.stored_users();
        tracing::info!(users = users.len(), max_clients, "Matrix: starting connected users");
        for (user, account) in users {
            if let Err(e) = manager.start_account(&user, account).await {
                tracing::warn!(user = %short(&user), error = %e, "Matrix: could not start client; retrying");
                // The homeserver may still be starting (internal mode): retry
                // with backoff rather than give up.
                let manager = manager.clone();
                tokio::spawn(async move {
                    let mut delay = Duration::from_secs(5);
                    for _ in 0..START_RETRIES {
                        tokio::time::sleep(delay).await;
                        match manager.start_account(&user, account).await {
                            Ok(()) => return,
                            Err(e) => tracing::warn!(user = %short(&user), error = %e, "Matrix: could not start client"),
                        }
                        delay = (delay * 2).min(MAX_BACKOFF);
                    }
                });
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
    /// External accounts (`Account::External`), by user.
    external: Mutex<HashMap<String, Arc<UserClient>>>,
    event_bus: Arc<EventBus>,
    internal: Option<InternalConfig>,
    pub ext: External,
}

/// One user's running Matrix device.
pub struct UserClient {
    pub client: Client,
    sync: Arc<SyncService>,
    timelines: Mutex<HashMap<OwnedRoomId, Arc<Timeline>>>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
    started: Instant,
    pub stats: Arc<std::sync::Mutex<SyncStats>>,
    /// Bridge state, own senders and summaries of the rooms.
    pub meta: Arc<RoomMeta>,
    /// Look the user's own bridge ghosts up again now.
    refresh_own: Arc<Notify>,
    pub account: Account,
    /// Interactive verification of this device (external accounts).
    pub verify: Arc<verify::Verifier>,
    /// The homeserver rejected the token for good: reconnect.
    pub token_rejected: Arc<std::sync::atomic::AtomicBool>,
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

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl MatrixManager {
    fn matrix_dir(&self, user: &str) -> PathBuf {
        self.account_dir(user, Account::Main)
    }

    fn account_dir(&self, user: &str, account: Account) -> PathBuf {
        self.data_dir.join(user).join(account.dir_name())
    }

    /// The store key of one user's account: HKDF of the server key, bound to
    /// the user (and the account).
    fn store_key(&self, user: &str, account: Account) -> [u8; 32] {
        let mut key = [0u8; 32];
        let info = match account {
            Account::Main => user.to_string(),
            Account::External => format!("{user}|external"),
        };
        Hkdf::<Sha256>::new(Some(b"rave matrix store v1"), &self.file_key)
            .expand(info.as_bytes(), &mut key)
            .expect("32 bytes is a valid HKDF length");
        key
    }

    fn aad(user: &str, account: Account) -> String {
        match account {
            Account::Main => format!("matrix-session|{user}"),
            Account::External => format!("matrix-session|{user}|external"),
        }
    }

    fn save_session(&self, user: &str, account: Account, session: &AuthSession, homeserver: &str) -> Result<(), String> {
        let (matrix, oauth) = match session {
            AuthSession::Matrix(s) => (Some(s.clone()), None),
            AuthSession::OAuth(s) => (None, Some((**s).clone())),
            #[allow(unreachable_patterns)]
            _ => return Err("unknown kind of session".into()),
        };
        let plain = serde_json::to_vec(&StoredSession { session: matrix, oauth, homeserver: homeserver.to_string() })
            .map_err(|e| e.to_string())?;
        self.write_sealed(&self.account_dir(user, account).join(SESSION_FILE), &Self::aad(user, account), &plain)
    }

    fn write_sealed(&self, path: &Path, aad: &str, plain: &[u8]) -> Result<(), String> {
        let sealed = self.session_box.seal(aad, plain);
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, sealed).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    }

    fn account_aad(user: &str) -> String {
        format!("matrix-account|{user}")
    }

    fn account_path(&self, user: &str) -> PathBuf {
        self.data_dir.join(user).join(ACCOUNT_FILE)
    }

    fn load_account(&self, user: &str) -> Option<InternalAccount> {
        let sealed = std::fs::read(self.account_path(user)).ok()?;
        let (plain, _) = self.session_box.open(&Self::account_aad(user), &sealed)?;
        serde_json::from_slice(&plain).ok()
    }

    /// Internal mode, if this server runs it.
    pub fn internal(&self) -> Option<&InternalConfig> {
        self.internal.as_ref()
    }

    /// The bridges of internal mode, if any.
    pub fn bridges(&self) -> Option<&Arc<BridgeLogins>> {
        self.internal.as_ref().map(|i| &i.bridges)
    }

    fn load_session(&self, user: &str, account: Account) -> Result<Option<StoredSession>, String> {
        let path = self.account_dir(user, account).join(SESSION_FILE);
        let Ok(sealed) = std::fs::read(&path) else { return Ok(None) };
        let (plain, _) = self.session_box.open(&Self::aad(user, account), &sealed).ok_or("session does not open")?;
        serde_json::from_slice(&plain).map(Some).map_err(|e| e.to_string())
    }

    /// Users' accounts with a stored Matrix session.
    fn stored_users(&self) -> Vec<(String, Account)> {
        let Ok(dir) = std::fs::read_dir(&self.data_dir) else { return Vec::new() };
        let mut out = Vec::new();
        for e in dir.filter_map(|e| e.ok()) {
            let Ok(name) = e.file_name().into_string() else { continue };
            for account in [Account::Main, Account::External] {
                if e.path().join(account.dir_name()).join(SESSION_FILE).is_file() {
                    out.push((name.clone(), account));
                }
            }
        }
        out
    }

    async fn builder(&self, user: &str, account: Account, homeserver: &str) -> Result<Client, String> {
        let dir = self.account_dir(user, account);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let key = self.store_key(user, account);
        let store = SqliteStoreConfig::new(&dir).key(Some(&key)).pool_max_size(STORE_POOL);
        let mut b = Client::builder()
            .homeserver_url(homeserver)
            .sqlite_store_with_config_and_cache_path(store, None::<&Path>)
            .handle_refresh_tokens()
            .request_config(RequestConfig::new().timeout(Duration::from_secs(60)));
        // An external homeserver is named by the user: through the guard.
        if account == Account::External {
            b = b.http_client(self.ext.net.http()?);
        }
        b.with_encryption_settings(EncryptionSettings {
                auto_enable_cross_signing: false,
                // Recovery or verification brings the backup key: then fetch
                // all room keys once.
                backup_download_strategy: BackupDownloadStrategy::OneShot,
                // Internal mode has no recovery, so no key backup either. An
                // external account turns backups on only when recovery or
                // verification brings the key (never a new backup of its own).
                auto_enable_backups: account == Account::Main && self.internal.is_none(),
            })
            .build()
            .await
            .map_err(|e| format!("client: {e}"))
    }

    fn map(&self, account: Account) -> &Mutex<HashMap<String, Arc<UserClient>>> {
        match account {
            Account::Main => &self.clients,
            Account::External => &self.external,
        }
    }

    /// The user's main account's client.
    pub async fn get(&self, user: &str) -> Option<Arc<UserClient>> {
        self.clients.lock().await.get(user).cloned()
    }

    pub async fn get_account(&self, user: &str, account: Account) -> Option<Arc<UserClient>> {
        self.map(account).lock().await.get(user).cloned()
    }

    /// Every running client of the user (main first).
    pub async fn all(&self, user: &str) -> Vec<Arc<UserClient>> {
        let mut out = Vec::new();
        for account in [Account::Main, Account::External] {
            if let Some(c) = self.get_account(user, account).await {
                out.push(c);
            }
        }
        out
    }

    pub async fn running(&self) -> usize {
        self.clients.lock().await.len() + self.external.lock().await.len()
    }

    /// Internal mode: turn chat on. Signs in to the account Rave registered
    /// for this user before, or registers one (`@<localpart>:<server>`, local
    /// part from the Rave login, random password kept sealed). Returns the
    /// Matrix user id.
    pub async fn connect_internal(&self, user: &str, login: &str) -> Result<String, String> {
        let cfg = self.internal.as_ref().ok_or("This server has no chat server of its own")?;
        if self.get(user).await.is_some() {
            return Err("Chat is already on".into());
        }
        if self.running().await >= self.max_clients {
            return Err("This server has as many Matrix connections as it allows".into());
        }
        let dir = self.matrix_dir(user);
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
        }
        let mut client = self.builder(user, Account::Main, &cfg.homeserver).await?;
        let mut signed_in = false;
        if let Some(account) = self.load_account(user) {
            match client
                .matrix_auth()
                .login_username(&account.user_id, &account.password)
                .initial_device_display_name("Rave")
                .send()
                .await
            {
                Ok(_) => signed_in = true,
                // The homeserver lost the account (reset): register again.
                Err(e) if e.client_api_error_kind() == Some(&ErrorKind::Forbidden) => {
                    tracing::warn!(user = %short(user), "Matrix: the stored internal account was refused; registering a new one");
                    drop(client);
                    std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
                    client = self.builder(user, Account::Main, &cfg.homeserver).await?;
                }
                Err(e) => return Err(format!("login: {e}")),
            }
        }
        if !signed_in {
            let password = random_password();
            let localpart = register_internal(&client, cfg, &cfg.localparts(login, user), &password).await?;
            let user_id = format!("@{localpart}:{}", cfg.server_name);
            let plain = serde_json::to_vec(&InternalAccount { user_id: user_id.clone(), password }).map_err(|e| e.to_string())?;
            self.write_sealed(&self.account_path(user), &Self::account_aad(user), &plain)?;
            tracing::info!(user = %short(user), "Matrix: registered an internal account");
        }
        let session = client.matrix_auth().session().ok_or("no session after sign-in")?;
        self.save_session(user, Account::Main, &AuthSession::Matrix(session.clone()), &cfg.homeserver)?;
        let user_id = session.meta.user_id.to_string();
        drop(client);
        self.start(user).await?;
        Ok(user_id)
    }

    /// Start a user's main client from the stored session.
    pub async fn start(&self, user: &str) -> Result<(), String> {
        self.start_account(user, Account::Main).await
    }

    /// Start one of a user's clients from the stored session.
    pub async fn start_account(&self, user: &str, account: Account) -> Result<(), String> {
        let others = match account {
            Account::Main => self.external.lock().await.len(),
            Account::External => self.clients.lock().await.len(),
        };
        let mut clients = self.map(account).lock().await;
        if clients.contains_key(user) {
            return Ok(());
        }
        if clients.len() + others >= self.max_clients {
            return Err("Matrix client limit reached".into());
        }
        let stored = self.load_session(user, account)?.ok_or("not connected")?;
        let started = Instant::now();
        let client = self.builder(user, account, &stored.homeserver).await?;
        let session: AuthSession = match (stored.oauth, stored.session) {
            (Some(o), _) => o.into(),
            (None, Some(m)) => m.into(),
            (None, None) => return Err("stored session is empty".into()),
        };
        client.restore_session(session).await.map_err(|e| format!("restore: {e}"))?;
        let token_rejected = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stats = Arc::new(std::sync::Mutex::new(SyncStats { started_ms: now_ms(), ..Default::default() }));
        let mut tasks = Vec::new();

        // Tokens refreshed: seal them again.
        {
            let mut changes = client.subscribe_to_session_changes();
            let (client, user, homeserver) = (client.clone(), user.to_string(), stored.homeserver.clone());
            let rejected = token_rejected.clone();
            let me = global().cloned();
            tasks.push(tokio::spawn(async move {
                while let Ok(change) = changes.recv().await {
                    match change {
                        SessionChange::TokensRefreshed => {
                            if let (Some(me), Some(session)) = (&me, client.session())
                                && let Err(e) = me.save_session(&user, account, &session, &homeserver)
                            {
                                tracing::warn!(user = %short(&user), error = %e, "Matrix: could not store refreshed tokens");
                            }
                        }
                        SessionChange::UnknownToken(data) => {
                            let soft_logout = data.soft_logout;
                            rejected.store(true, std::sync::atomic::Ordering::Relaxed);
                            tracing::warn!(user = %short(&user), soft_logout, account = account.as_str(), "Matrix: the homeserver rejected the token");
                        }
                    }
                }
            }));
        }

        let main = account == Account::Main;
        let bots = if main { self.bridges().map(|b| b.configs().map(|c| c.bot_mxid.clone()).collect()).unwrap_or_default() } else { Vec::new() };
        let mut meta = RoomMeta::new(client.clone(), main && self.internal.is_some(), bots);
        if !main {
            meta = meta.external(client.user_id().map(|u| u.server_name().to_string()).unwrap_or_default());
        }
        let meta = Arc::new(meta);
        let refresh_own = Arc::new(Notify::new());

        // Another of the user's devices asks to verify this one.
        let verifier = Arc::new(verify::Verifier::default());
        if !main {
            let verifier = verifier.clone();
            client.add_event_handler(move |ev: ToDeviceKeyVerificationRequestEvent, client: Client| {
                let verifier = verifier.clone();
                async move {
                    let request: Option<VerificationRequest> =
                        client.encryption().get_verification_request(&ev.sender, &ev.content.transaction_id).await;
                    if let Some(request) = request {
                        verifier.incoming(request);
                    }
                }
            });
        }

        // Every new message to the user's WebSocket.
        let connected_at = MilliSecondsSinceUnixEpoch::now();
        {
            let (bus, user, stats, meta) = (self.event_bus.clone(), user.to_string(), stats.clone(), meta.clone());
            client.add_event_handler(move |ev: OriginalSyncRoomMessageEvent, room: Room| {
                let (bus, user, stats, meta) = (bus.clone(), user.clone(), stats.clone(), meta.clone());
                async move {
                    stats.lock().unwrap().messages_seen += 1;
                    if ev.origin_server_ts < connected_at {
                        return;
                    }
                    let latency = now_ms().saturating_sub(u64::from(ev.origin_server_ts.0));
                    tracing::info!(user = %short(&user), latency_ms = latency, event = %ev.event_id, "Matrix: chat_ws_event");
                    let content = serde_json::to_value(&ev.content).unwrap_or_default();
                    let (_, msgtype, formatted) = rooms::content_fields(&content);
                    let shown = rooms::message_shown(&content);
                    let kind = match &shown {
                        _ if content["m.relates_to"]["rel_type"] == "m.replace" => "edit",
                        Some(s) => s.kind,
                        None => "other",
                    };
                    let sender = ev.sender.to_string();
                    bus.publish(
                        &user,
                        MailEvent::ChatMessage {
                            room: room.room_id().to_string(),
                            room_name: room.cached_display_name().map(|n| n.to_string()),
                            sender_name: meta.sender_name(&room, &sender).await,
                            own: meta.is_own(&sender),
                            network: meta.network(&room).await,
                            body: rooms::cap(ev.content.body(), rooms::MAX_BODY),
                            formatted,
                            msgtype: msgtype.unwrap_or_default(),
                            kind: kind.to_string(),
                            filename: shown.and_then(|s| s.filename),
                            sender,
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

        // Offline mode: when the homeserver cannot be reached (not up yet,
        // restarting) the service checks /versions and syncs again by itself.
        let sync = Arc::new(
            SyncService::builder(client.clone())
                .with_offline_mode()
                .build()
                .await
                .map_err(|e| format!("sync service: {e}"))?,
        );
        sync.start().await;

        // Other sync errors stop the service: start it again with backoff.
        {
            let (sync, user) = (sync.clone(), user.to_string());
            tasks.push(tokio::spawn(async move {
                let mut delay = Duration::from_secs(5);
                loop {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    match sync.state().get() {
                        matrix_sdk_ui::sync_service::State::Error(e) => {
                            tracing::warn!(user = %short(&user), error = %e, retry_s = delay.as_secs(), "Matrix: sync failed");
                            tokio::time::sleep(delay).await;
                            sync.start().await;
                            delay = (delay * 2).min(MAX_BACKOFF);
                        }
                        matrix_sdk_ui::sync_service::State::Running => delay = Duration::from_secs(5),
                        _ => {}
                    }
                }
            }));
        }

        // A room's summary changed (last message, unread, name): to the
        // user's WebSocket, at most once a second per room and only when
        // what the chat list shows is different.
        {
            let mut notable = client.room_info_notable_update_receiver();
            let (client, meta, bus, user) = (client.clone(), meta.clone(), self.event_bus.clone(), user.to_string());
            tasks.push(tokio::spawn(async move {
                let mut throttle = Throttle::new(ROOM_UPDATE_GAP);
                let mut sent: HashMap<OwnedRoomId, serde_json::Value> = HashMap::new();
                let mut tick = tokio::time::interval(Duration::from_millis(250));
                tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                loop {
                    tokio::select! {
                        u = notable.recv() => match u {
                            Ok(u) => throttle.mark(u.room_id),
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                                for r in client.joined_rooms() {
                                    throttle.mark(r.room_id().to_owned());
                                }
                            }
                            Err(_) => return,
                        },
                        _ = tick.tick() => {
                            for id in throttle.due(Instant::now()) {
                                let Some(room) = client.get_room(&id) else { continue };
                                if room.state() != RoomState::Joined {
                                    continue;
                                }
                                let summary = meta.summary(&room).await;
                                if sent.get(&id) == Some(&summary) {
                                    continue;
                                }
                                sent.insert(id, summary.clone());
                                bus.publish(&user, MailEvent::ChatRoomUpdate { room: summary }).await;
                            }
                        }
                    }
                }
            }));
        }

        // Internal mode: the bridge ghosts of the user's own network
        // accounts (their messages from the phone are the user's own).
        if let (Some(bridges), Some(cfg)) = (self.bridges().cloned().filter(|_| main), self.internal.as_ref())
            && bridges.configs().next().is_some()
        {
            let (client, meta, wake, server) = (client.clone(), meta.clone(), refresh_own.clone(), cfg.server_name.clone());
            tasks.push(tokio::spawn(async move {
                loop {
                    if let Some(mxid) = client.user_id().map(|u| u.to_string()) {
                        let mut ghosts = HashSet::new();
                        for b in bridges.configs() {
                            let Some(p) = bridges.provisioner(&b.id) else { continue };
                            match p.whoami(&mxid).await {
                                Ok(w) => ghosts.extend(bridges::own_ghosts(b, &w, &server)),
                                Err(e) => tracing::debug!(bridge = %b.id, error = %e, "Matrix: whoami for own ghosts"),
                            }
                        }
                        meta.set_own_ghosts(ghosts);
                    }
                    tokio::select! {
                        _ = wake.notified() => {}
                        _ = tokio::time::sleep(OWN_GHOSTS_REFRESH) => {}
                    }
                }
            }));
        }

        // Internal mode: join the portal rooms the bridges invite the user to.
        if let Some(bridges) = self.bridges().filter(|b| main && b.configs().next().is_some()) {
            let wake = Arc::new(Notify::new());
            {
                let wake = wake.clone();
                client.add_event_handler(move |ev: StrippedRoomMemberEvent, client: Client| {
                    let wake = wake.clone();
                    async move {
                        if ev.content.membership == MembershipState::Invite && client.user_id() == Some(&*ev.state_key) {
                            wake.notify_one();
                        }
                    }
                });
            }
            let (client, bridges, user) = (client.clone(), bridges.clone(), user.to_string());
            tasks.push(tokio::spawn(async move {
                let mut attempts: HashMap<OwnedRoomId, u8> = HashMap::new();
                loop {
                    join_bridge_invites(&client, &bridges, &user, &mut attempts).await;
                    tokio::select! {
                        _ = wake.notified() => {}
                        _ = tokio::time::sleep(INVITE_SWEEP) => {}
                    }
                }
            }));
        }

        // Spike measurements: first sync (polled; the state may change before
        // a subscriber sees it).
        {
            let (state, rls, stats, user) = (sync.state(), sync.room_list_service(), stats.clone(), user.to_string());
            tasks.push(tokio::spawn(async move {
                let list = rls.all_rooms().await.ok();
                let loading = list.as_ref().map(|l| l.loading_state());
                let mut last_state = None;
                let mut tick = tokio::time::interval(Duration::from_millis(200));
                loop {
                    tick.tick().await;
                    let s = state.get();
                    if last_state.as_ref() != Some(&format!("{s:?}")) {
                        tracing::info!(user = %short(&user), state = ?s, "Matrix: sync state");
                        last_state = Some(format!("{s:?}"));
                    }
                    let max = match loading.as_ref().map(|l| l.get()) {
                        Some(matrix_sdk_ui::room_list_service::RoomListLoadingState::Loaded { maximum_number_of_rooms }) => maximum_number_of_rooms,
                        _ => None,
                    };
                    let rooms = rls.client().joined_rooms().len();
                    let mut st = stats.lock().unwrap();
                    st.rooms = rooms;
                    if st.first_running_ms.is_none() && matches!(s, matrix_sdk_ui::sync_service::State::Running) {
                        st.first_running_ms = Some(started.elapsed().as_millis() as u64);
                    }
                    if st.all_rooms_ms.is_none() && max.is_some_and(|m| rooms as u32 >= m) {
                        st.all_rooms_ms = Some(started.elapsed().as_millis() as u64);
                        tracing::info!(user = %short(&user), rooms, ms = st.all_rooms_ms, "Matrix: all rooms loaded");
                    }
                    if st.all_rooms_ms.is_some() && st.first_running_ms.is_some() {
                        break;
                    }
                }
                drop(list);
            }));
        }

        clients.insert(
            user.to_string(),
            Arc::new(UserClient {
                client,
                sync,
                timelines: Mutex::new(HashMap::new()),
                tasks,
                started,
                stats,
                meta,
                refresh_own,
                account,
                verify: verifier,
                token_rejected,
            }),
        );
        tracing::info!(user = %short(user), account = account.as_str(), running = clients.len() + others, "Matrix: client started");
        Ok(())
    }

    /// Stop a user's main client (shutdown, disable, rename, disconnect).
    pub async fn stop(&self, user: &str) {
        self.stop_account(user, Account::Main).await
    }

    /// Stop all of a user's clients.
    #[cfg(test)]
    pub async fn stop_all(&self, user: &str) {
        for account in [Account::Main, Account::External] {
            self.stop_account(user, account).await;
        }
    }

    pub async fn stop_account(&self, user: &str, account: Account) {
        let Some(c) = self.map(account).lock().await.remove(user) else { return };
        c.sync.stop().await;
        for t in &c.tasks {
            t.abort();
        }
        tracing::info!(user = %short(user), account = account.as_str(), uptime_s = c.started.elapsed().as_secs(), "Matrix: client stopped");
    }

    /// Disconnect: log the device out at the homeserver and forget it here.
    /// In internal mode the account itself stays (and so do its bridge
    /// logins and chats); logins in progress are cancelled.
    pub async fn disconnect(&self, user: &str) -> Result<(), String> {
        if let Some(bridges) = self.bridges() {
            bridges.cancel_all(user).await;
        }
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

    /// Bytes on disk under the user's `matrix/` and `matrix-ext/`.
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
        walk(&self.matrix_dir(user)) + walk(&self.account_dir(user, Account::External))
    }
}

/// Internal mode: the account Rave registered for a user.
#[derive(serde::Serialize, serde::Deserialize)]
struct InternalAccount {
    user_id: String,
    password: String,
}

fn random_password() -> String {
    use base64::Engine;
    let bytes: [u8; 32] = rand::random();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Register the first free local part with the registration token (UIA
/// `m.login.registration_token`). On success the client holds the session.
async fn register_internal(client: &Client, cfg: &InternalConfig, localparts: &[String], password: &str) -> Result<String, String> {
    for localpart in localparts {
        let mut uia_session: Option<String> = None;
        // First without auth (the server answers with a UIA session), then
        // with the token.
        for attempt in 0..2 {
            let mut req = register::v3::Request::new();
            req.username = Some(localpart.clone());
            req.password = Some(password.to_string());
            req.initial_device_display_name = Some("Rave".to_string());
            if attempt > 0 {
                let mut token = RegistrationToken::new(cfg.registration_token().to_string());
                token.session = uia_session.clone();
                req.auth = Some(AuthData::RegistrationToken(token));
            }
            match client.matrix_auth().register(req).await {
                Ok(_) => return Ok(localpart.clone()),
                Err(e) => {
                    if let Some(uiaa) = e.as_uiaa_response() {
                        if attempt == 0 {
                            uia_session = uiaa.session.clone();
                            continue;
                        }
                        return Err("the chat server refused the registration token".into());
                    }
                    match e.client_api_error_kind() {
                        Some(ErrorKind::UserInUse | ErrorKind::Exclusive | ErrorKind::InvalidUsername) => break,
                        _ => return Err(format!("register: {e}")),
                    }
                }
            }
        }
    }
    Err("no free chat user name".into())
}

/// Join the rooms a configured bridge (bot or ghost) invited the user to;
/// other invites stay invites. A room that will not join is tried a few
/// times, then left.
async fn join_bridge_invites(client: &Client, bridges: &BridgeLogins, user: &str, attempts: &mut HashMap<OwnedRoomId, u8>) {
    let invited = client.invited_rooms();
    let current: HashSet<OwnedRoomId> = invited.iter().map(|r| r.room_id().to_owned()).collect();
    attempts.retain(|id, _| current.contains(id));
    for room in invited {
        let tries = attempts.entry(room.room_id().to_owned()).or_insert(0);
        if *tries >= MAX_JOIN_ATTEMPTS {
            continue;
        }
        let Ok(invite) = room.invite_details().await else { continue };
        let Some(bridge) = bridges.bridge_of(invite.inviter_id.as_str()) else {
            *tries = MAX_JOIN_ATTEMPTS;
            continue;
        };
        *tries += 1;
        match room.join().await {
            Ok(()) => tracing::info!(user = %short(user), bridge = %bridge.id, "Matrix: joined a bridge portal"),
            Err(e) => tracing::warn!(user = %short(user), bridge = %bridge.id, error = %e, "Matrix: could not join a bridge portal"),
        }
    }
}

/// A stored session: native Matrix (password, internal mode) or OAuth.
#[derive(serde::Serialize, serde::Deserialize)]
struct StoredSession {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    session: Option<MatrixSession>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    oauth: Option<OAuthSession>,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_random_and_long() {
        let (a, b) = (random_password(), random_password());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
    }
}
