//! Background watch: keeps IMAP IDLE and the sync worker running for users
//! who want mail push notifications or the vacation responder, also while no
//! Rav window is open (normally both only run while a WebSocket is connected).
//! It also keeps the outbox worker running for users with mail scheduled for
//! later ("Send later"), so it goes on time without a client and after a
//! server restart (the outbox worker itself only holds the login in memory).
//!
//! - A user is remembered when a WebSocket connects, with the IMAP login of
//!   that session. The login is kept AES-256-GCM encrypted with a server key
//!   in `data_dir/background.key`, one file per user
//!   (`data_dir/<user_hash>/background.bin`), so the watch survives restarts.
//!   Whoever has the whole data directory can decrypt it; that is the price of
//!   watching without a browser.
//! - Every minute each remembered user is checked: watched while they have a
//!   push subscription, the vacation responder on or snoozed mail, released
//!   otherwise; the outbox worker is (re)started while they have scheduled
//!   mail waiting, and when a snooze is due the user's sync worker is rung at
//!   once (it moves the mail back, see `crate::snooze`). The first check runs
//!   right after startup.
//! - A user is forgotten when the last session of the mailbox signs out, when
//!   no Rav client has been connected for the session timeout (not while
//!   scheduled mail still waits), and when the server rejects the stored
//!   password (changed elsewhere). Mail scheduled by a forgotten user waits
//!   for their next sign-in.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::task::JoinHandle;

use crate::db;
use crate::imap::client::ImapCredentials;
use crate::mail_transport::MailTransport;
use crate::realtime::idle::IdleManager;
use crate::realtime::outbox_worker::OutboxWorkerManager;
use crate::realtime::worker::SyncWorkerManager;

const FILE_NAME: &str = "background.bin";
const TICK: Duration = Duration::from_secs(60);
/// While a client stays connected, `last_seen` is written to disk this often.
const SAVE_SEEN_EVERY: u64 = 3600;

static GLOBAL: OnceLock<Arc<BackgroundWatch>> = OnceLock::new();

/// The running watch, once [`init`] has been called.
pub fn global() -> Option<&'static Arc<BackgroundWatch>> {
    GLOBAL.get()
}

#[derive(Serialize, Deserialize)]
struct Stored {
    host: String,
    port: u16,
    tls: bool,
    email: String,
    password: String,
    /// Last time a Rav client connected (Unix seconds).
    last_seen: u64,
}

struct Watch {
    creds: ImapCredentials,
    last_seen: u64,
    /// When `last_seen` was last written to disk.
    saved_seen: u64,
    /// Set while the watch holds an IDLE subscription and rings the worker.
    keepalive: Option<JoinHandle<()>>,
}

pub struct BackgroundWatch {
    data_dir: String,
    cipher: Aes256Gcm,
    timeout: Duration,
    idle_manager: Arc<IdleManager>,
    sync_worker_manager: Arc<SyncWorkerManager>,
    outbox_worker_manager: Arc<OutboxWorkerManager>,
    transport: Arc<MailTransport>,
    db_pool_manager: Arc<db::pool::DbPoolManager>,
    users: Mutex<HashMap<String, Watch>>,
    /// One check (hold/release) at a time: the minute tick and a connecting
    /// client could otherwise both take an IDLE subscription and leave a
    /// keepalive task running that nothing stops.
    check_lock: tokio::sync::Mutex<()>,
}

/// Load remembered users and start the minute loop.
pub fn init(
    data_dir: &str,
    timeout: Duration,
    idle_manager: Arc<IdleManager>,
    sync_worker_manager: Arc<SyncWorkerManager>,
    outbox_worker_manager: Arc<OutboxWorkerManager>,
    transport: Arc<MailTransport>,
    db_pool_manager: Arc<db::pool::DbPoolManager>,
) -> Result<(), String> {
    let key = crate::link_proxy::load_or_create_key_file(data_dir, "background.key")?;
    let watch = Arc::new(BackgroundWatch {
        data_dir: data_dir.to_string(),
        cipher: Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key)),
        timeout,
        idle_manager,
        sync_worker_manager,
        outbox_worker_manager,
        transport,
        db_pool_manager,
        users: Mutex::new(HashMap::new()),
        check_lock: tokio::sync::Mutex::new(()),
    });
    watch.load_all();
    let _ = GLOBAL.set(Arc::clone(&watch));
    tokio::spawn(async move {
        // The first tick fires at once: scheduled mail that came due while
        // the server was down goes right after startup.
        let mut interval = tokio::time::interval(TICK);
        loop {
            interval.tick().await;
            watch.tick().await;
        }
    });
    Ok(())
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// User directories are hex hashes; anything else is not ours to read.
fn valid_user_hash(user_hash: &str) -> bool {
    !user_hash.is_empty()
        && user_hash.len() <= 128
        && user_hash.chars().all(|c| c.is_ascii_hexdigit())
}

impl BackgroundWatch {
    fn path(&self, user_hash: &str) -> std::path::PathBuf {
        std::path::Path::new(&self.data_dir)
            .join(user_hash)
            .join(FILE_NAME)
    }

    fn encrypt(&self, plain: &[u8]) -> Vec<u8> {
        let mut nonce = [0u8; 12];
        rand::rng().fill_bytes(&mut nonce);
        let mut out = nonce.to_vec();
        out.extend(
            self.cipher
                .encrypt(Nonce::from_slice(&nonce), plain)
                .expect("AES-GCM encrypt"),
        );
        out
    }

    fn decrypt(&self, data: &[u8]) -> Option<Vec<u8>> {
        if data.len() < 12 {
            return None;
        }
        let (nonce, ct) = data.split_at(12);
        self.cipher.decrypt(Nonce::from_slice(nonce), ct).ok()
    }

    fn save(&self, user_hash: &str, creds: &ImapCredentials, last_seen: u64) {
        let stored = Stored {
            host: creds.host.clone(),
            port: creds.port,
            tls: creds.tls,
            email: creds.email.clone(),
            password: creds.password.clone(),
            last_seen,
        };
        let Ok(json) = serde_json::to_vec(&stored) else {
            return;
        };
        let path = self.path(user_hash);
        let tmp = path.with_extension("tmp");
        let written = std::fs::write(&tmp, self.encrypt(&json)).and_then(|_| {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
            }
            std::fs::rename(&tmp, &path)
        });
        if let Err(e) = written {
            tracing::warn!(error = %e, "Background watch: could not save the login");
        }
    }

    fn load_all(&self) {
        let Ok(dirs) = std::fs::read_dir(&self.data_dir) else {
            return;
        };
        let mut users = self.users.lock().unwrap();
        for entry in dirs.flatten() {
            let Ok(user_hash) = entry.file_name().into_string() else {
                continue;
            };
            if !valid_user_hash(&user_hash) {
                continue;
            }
            let Ok(data) = std::fs::read(self.path(&user_hash)) else {
                continue;
            };
            let Some(stored) = self
                .decrypt(&data)
                .and_then(|p| serde_json::from_slice::<Stored>(&p).ok())
            else {
                tracing::warn!("Background watch: unreadable login file, ignored");
                continue;
            };
            users.insert(
                user_hash,
                Watch {
                    creds: ImapCredentials {
                        host: stored.host,
                        port: stored.port,
                        tls: stored.tls,
                        email: stored.email,
                        password: stored.password,
                    },
                    last_seen: stored.last_seen,
                    saved_seen: stored.last_seen,
                    keepalive: None,
                },
            );
        }
        tracing::info!(users = users.len(), "Background watch: logins loaded");
    }

    /// A Rav client connected for this user: keep (or refresh) their login so
    /// mail can be watched after the client goes away.
    pub async fn remember(self: &Arc<Self>, user_hash: &str, creds: ImapCredentials) {
        if !valid_user_hash(user_hash) {
            return;
        }
        let seen = now();
        self.save(user_hash, &creds, seen);
        let restart = {
            let mut users = self.users.lock().unwrap();
            match users.get_mut(user_hash) {
                Some(w) => {
                    w.last_seen = seen;
                    w.saved_seen = seen;
                    let changed = w.creds.password != creds.password || w.creds.host != creds.host;
                    w.creds = creds;
                    changed && w.keepalive.is_some()
                }
                None => {
                    users.insert(
                        user_hash.to_string(),
                        Watch {
                            creds,
                            last_seen: seen,
                            saved_seen: seen,
                            keepalive: None,
                        },
                    );
                    false
                }
            }
        };
        if restart {
            self.release(user_hash).await;
        }
        self.check(user_hash).await;
    }

    /// A connected client is still there (called on its WebSocket pings), so the
    /// login is not dropped as unused while a tab stays open for days.
    pub fn touch(&self, user_hash: &str) {
        let seen = now();
        let save = {
            let mut users = self.users.lock().unwrap();
            let Some(w) = users.get_mut(user_hash) else { return };
            w.last_seen = seen;
            if seen.saturating_sub(w.saved_seen) >= SAVE_SEEN_EVERY {
                w.saved_seen = seen;
                Some(w.creds.clone())
            } else {
                None
            }
        };
        if let Some(creds) = save {
            self.save(user_hash, &creds, seen);
        }
    }

    /// The mailbox password was changed in Rav: keep watching with the new one.
    pub async fn update_password(self: &Arc<Self>, user_hash: &str, password: &str) {
        let creds = {
            let mut users = self.users.lock().unwrap();
            let Some(w) = users.get_mut(user_hash) else { return };
            w.creds.password = password.to_string();
            w.creds.clone()
        };
        self.remember(user_hash, creds).await;
    }

    /// The server rejected this password. If it is the stored one, the login
    /// is useless (the password was changed elsewhere): forget it rather than
    /// keep retrying it. A client signing in again stores the new one.
    pub async fn login_rejected(&self, user_hash: &str, password: &str) {
        let stored = self
            .users
            .lock()
            .unwrap()
            .get(user_hash)
            .is_some_and(|w| w.creds.password == password);
        if stored {
            tracing::warn!("Background watch: stored login rejected by the server, forgotten");
            self.forget(user_hash).await;
        }
    }

    /// Logged out: stop watching and delete the stored login.
    pub async fn forget(&self, user_hash: &str) {
        if !valid_user_hash(user_hash) {
            return;
        }
        self.release(user_hash).await;
        self.users.lock().unwrap().remove(user_hash);
        let _ = std::fs::remove_file(self.path(user_hash));
    }

    async fn tick(self: &Arc<Self>) {
        let users: Vec<String> = self.users.lock().unwrap().keys().cloned().collect();
        for user_hash in users {
            self.check(&user_hash).await;
        }
    }

    /// Whether the user wants mail watched without a client (push, vacation
    /// responder, or snoozed mail to bring back).
    async fn wanted(&self, user_hash: &str) -> bool {
        let push = crate::web_push::global().is_some_and(|p| p.has_subscriptions(user_hash));
        if push {
            return true;
        }
        db::pool::with_user_db(&self.db_pool_manager, user_hash, |conn| {
            Ok(db::vacation::get_vacation(conn)
                .map(|v| v.enabled)
                .unwrap_or(false)
                || db::snooze::has_pending(conn))
        })
        .await
        .unwrap_or(false)
    }

    /// Whether the user has mail scheduled for later still waiting to go.
    async fn has_scheduled_mail(&self, user_hash: &str) -> bool {
        db::pool::with_user_db(&self.db_pool_manager, user_hash, db::outbox::has_scheduled)
            .await
            .unwrap_or(false)
    }

    /// Make sure an outbox worker with the stored login is running for the
    /// user and have it look at its queue (it sleeps until the next send
    /// time, so the ring only matters right after a restart or a reaped worker).
    fn kick_outbox(&self, user_hash: &str) {
        let Some(creds) = self.users.lock().unwrap().get(user_hash).map(|w| w.creds.clone()) else {
            return;
        };
        self.outbox_worker_manager
            .ensure_worker(user_hash.to_string(), creds.email, creds.password)
            .notify_one();
    }

    async fn check(self: &Arc<Self>, user_hash: &str) {
        let _one_at_a_time = self.check_lock.lock().await;
        let scheduled = self.has_scheduled_mail(user_hash).await;
        if scheduled {
            self.kick_outbox(user_hash);
        }
        let (expired, watching) = {
            let users = self.users.lock().unwrap();
            let Some(w) = users.get(user_hash) else {
                return;
            };
            (
                now().saturating_sub(w.last_seen) > self.timeout.as_secs(),
                w.keepalive.is_some(),
            )
        };
        if expired && !scheduled {
            tracing::info!("Background watch: no client for the session timeout, login dropped");
            self.forget(user_hash).await;
            return;
        }
        let wanted = self.wanted(user_hash).await;
        if wanted && !watching {
            self.hold(user_hash).await;
        } else if !wanted && watching {
            self.release(user_hash).await;
        }
        self.ring_if_snooze_due(user_hash).await;
    }

    /// A snooze is due: let the sync worker run now (it wakes snoozes after
    /// each cycle) rather than at its next keepalive.
    async fn ring_if_snooze_due(&self, user_hash: &str) {
        let due = db::pool::with_user_db(&self.db_pool_manager, user_hash, |conn| {
            Ok(db::snooze::has_due(conn, crate::snooze::now()))
        })
        .await
        .unwrap_or(false);
        if !due {
            return;
        }
        let Some(creds) = self.users.lock().unwrap().get(user_hash).map(|w| w.creds.clone()) else {
            return;
        };
        self.sync_worker_manager.ensure_worker(user_hash.to_string(), creds).notify_one();
    }

    /// Take an IDLE subscription and ring the sync worker like an open client.
    async fn hold(&self, user_hash: &str) {
        let Some(creds) = self
            .users
            .lock()
            .unwrap()
            .get(user_hash)
            .map(|w| w.creds.clone())
        else {
            return;
        };
        self.idle_manager
            .start_idle(
                user_hash.to_string(),
                "INBOX".to_string(),
                creds.clone(),
                self.transport.clone(),
                self.sync_worker_manager.clone(),
            )
            .await;
        let sync = self.sync_worker_manager.clone();
        let user = user_hash.to_string();
        let handle = tokio::spawn(async move {
            let mut interval =
                tokio::time::interval(Duration::from_secs(super::sync::SYNC_INTERVAL_SECS));
            loop {
                interval.tick().await;
                // ensure_worker respawns the worker if it reaped itself.
                sync.ensure_worker(user.clone(), creds.clone()).notify_one();
            }
        });
        let mut users = self.users.lock().unwrap();
        match users.get_mut(user_hash) {
            Some(w) => w.keepalive = Some(handle),
            None => handle.abort(),
        }
        tracing::info!("Background watch: watching mail without a client");
    }

    async fn release(&self, user_hash: &str) {
        let handle = self
            .users
            .lock()
            .unwrap()
            .get_mut(user_hash)
            .and_then(|w| w.keepalive.take());
        if let Some(handle) = handle {
            handle.abort();
            self.idle_manager.stop_idle(user_hash, "INBOX").await;
            tracing::info!("Background watch: released");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::valid_user_hash;

    #[test]
    fn only_hex_user_hashes() {
        assert!(valid_user_hash("156b3451d54e8f66"));
        assert!(!valid_user_hash("../etc"));
        assert!(!valid_user_hash(""));
    }
}
