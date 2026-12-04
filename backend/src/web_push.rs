//! Web Push: notifications that reach a browser or installed app while Rav is
//! not open.
//!
//! - VAPID (RFC 8292): the server signs each push with its own P-256 key, kept
//!   in `data_dir/vapid.key` and generated on first start. Browsers subscribe
//!   with the public half (`GET /api/push/key`).
//! - Message encryption (RFC 8291, `aes128gcm`): the payload is encrypted for
//!   the subscribing browser, so the push service (Google, Mozilla, Apple)
//!   only carries ciphertext.
//! - Subscriptions are kept in each user's database (`push_subscriptions`);
//!   which users have any is kept in memory, read once at startup. A
//!   subscription the push service reports gone (404/410) is dropped.
//!   Subscriptions from before (`data_dir/<user_hash>/push.json`) are moved
//!   into the database at startup; the file is deleted once they are stored.
//!
//! Pushes are sent for new mail in INBOX (after filtering) and for new mail in
//! the other folders picked under Notifications, when notifications are on.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine;
use hkdf::Hkdf;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::elliptic_curve::sec1::ToEncodedPoint;
use p256::{PublicKey, SecretKey};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2_10::Sha256;
use tokio::sync::Mutex;

use crate::db;
use crate::net_guard::PrivateFilterResolver;
use crate::realtime::events::MailEvent;

/// More new messages than this in one sync of a folder is a first load or a
/// bulk move, not mail to be told about.
const MAX_PUSH_COUNT: u32 = 20;

pub struct WebPush {
    store: PushStore,
    vapid: SigningKey,
    /// Uncompressed public key, base64url: the browser's `applicationServerKey`.
    public_key_b64: String,
    subject: String,
    client: reqwest::Client,
    db_pool_manager: Arc<db::pool::DbPoolManager>,
    /// When a push last reached at least one device of each user (Unix
    /// seconds, since the server started).
    last_sent: std::sync::Mutex<std::collections::HashMap<String, i64>>,
}

static GLOBAL: OnceLock<Arc<WebPush>> = OnceLock::new();

/// Set up Web Push at startup (moves subscriptions from old `push.json`
/// files into the users' databases first).
pub async fn init(data_dir: &str, subject: String, db_pool_manager: Arc<db::pool::DbPoolManager>) -> Result<(), String> {
    let secret = crate::link_proxy::load_or_create_key_file(data_dir, "vapid.key")?;
    let secret = SecretKey::from_slice(&secret).map_err(|_| "vapid.key is not a valid P-256 key".to_string())?;
    let public = secret.public_key().to_encoded_point(false);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .dns_resolver(Arc::new(PrivateFilterResolver))
        .https_only(true)
        .build()
        .map_err(|e| format!("Web Push HTTP client: {e}"))?;
    let store = PushStore::new(data_dir, Arc::clone(&db_pool_manager));
    store.load_all().await;
    let _ = GLOBAL.set(Arc::new(WebPush {
        store,
        vapid: SigningKey::from(secret),
        public_key_b64: B64.encode(public.as_bytes()),
        subject,
        client,
        db_pool_manager,
        last_sent: std::sync::Mutex::new(std::collections::HashMap::new()),
    }));
    Ok(())
}

pub fn global() -> Option<&'static Arc<WebPush>> {
    GLOBAL.get()
}

/// A browser's push subscription, as `PushSubscription.toJSON()` gives it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Subscription {
    pub endpoint: String,
    pub keys: SubscriptionKeys,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SubscriptionKeys {
    pub p256dh: String,
    pub auth: String,
}

/// What the service worker gets (encrypted) and shows.
#[derive(Debug, Serialize)]
struct Payload {
    title: String,
    body: String,
    /// One notification per folder: a newer one replaces the older.
    tag: String,
    /// The view to open on click, e.g. `#/mail/INBOX/123`.
    hash: String,
    /// Large and status-bar icons, when not the mail ones.
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    badge: Option<String>,
    /// "reminder" for calendar reminders: the service worker words the body
    /// from `start` in the device's time zone.
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    location: Option<String>,
}

/// Where subscriptions are kept: each user's database, plus the set of users
/// with at least one (read once at startup, kept up to date on every change),
/// so finding who to push to does not open every database.
struct PushStore {
    data_dir: PathBuf,
    db: Arc<db::pool::DbPoolManager>,
    subscribed: std::sync::Mutex<HashSet<String>>,
    /// Serialises changes, so the set follows the databases.
    write_lock: Mutex<()>,
}

const LEGACY_FILE: &str = "push.json";

impl PushStore {
    fn new(data_dir: &str, db: Arc<db::pool::DbPoolManager>) -> Self {
        Self {
            data_dir: PathBuf::from(data_dir),
            db,
            subscribed: std::sync::Mutex::new(HashSet::new()),
            write_lock: Mutex::new(()),
        }
    }

    /// Move old subscription files into the databases and note which users
    /// have subscriptions.
    async fn load_all(&self) {
        let data_dir = self.data_dir.to_string_lossy().into_owned();
        for user in db::pool::users_with_db(&data_dir) {
            if let Err(e) = self.migrate_file(&user).await {
                tracing::warn!(error = %e, "Web Push: could not move push.json into the database, kept");
            }
            match db::pool::with_user_db(&self.db, &user, db::push::count_subscriptions).await {
                Ok(0) => {}
                Ok(_) => {
                    self.subscribed.lock().unwrap().insert(user);
                }
                Err(e) => tracing::warn!(error = %e, "Web Push: could not read subscriptions"),
            }
        }
        tracing::info!(users = self.subscribed.lock().unwrap().len(), "Web Push: subscriptions loaded");
    }

    /// Store the subscriptions of `data_dir/<user>/push.json` and delete the
    /// file once they are committed. A crash before the commit leaves the
    /// file for the next start; one after it stores the same rows again.
    async fn migrate_file(&self, user_hash: &str) -> Result<(), String> {
        let path = self.data_dir.join(user_hash).join(LEGACY_FILE);
        let text = match std::fs::read_to_string(&path) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("read {LEGACY_FILE}: {e}")),
        };
        let subs: Vec<Subscription> = serde_json::from_str(&text).map_err(|e| format!("parse {LEGACY_FILE}: {e}"))?;
        let count = subs.len();
        db::pool::with_user_db(&self.db, user_hash, move |conn| {
            db::push::durable_transaction(conn, |c| subs.iter().try_for_each(|s| db::push::upsert_subscription(c, &s.to_row())))
        })
        .await?;
        std::fs::remove_file(&path).map_err(|e| format!("delete {LEGACY_FILE}: {e}"))?;
        tracing::info!(subscriptions = count, "Web Push: push.json moved into the database");
        Ok(())
    }

    fn users(&self) -> Vec<String> {
        let mut users: Vec<String> = self.subscribed.lock().unwrap().iter().cloned().collect();
        users.sort();
        users
    }

    fn has(&self, user_hash: &str) -> bool {
        self.subscribed.lock().unwrap().contains(user_hash)
    }

    /// The user's subscriptions (none when the database cannot be read).
    async fn list(&self, user_hash: &str) -> Vec<Subscription> {
        if !self.has(user_hash) {
            return Vec::new();
        }
        match db::pool::with_user_db(&self.db, user_hash, db::push::list_subscriptions).await {
            Ok(rows) => rows.into_iter().map(Subscription::from_row).collect(),
            Err(e) => {
                tracing::warn!(error = %e, "Web Push: could not read subscriptions");
                Vec::new()
            }
        }
    }

    async fn add(&self, user_hash: &str, sub: Subscription) -> Result<(), String> {
        let _guard = self.write_lock.lock().await;
        let row = sub.to_row();
        db::pool::with_user_db(&self.db, user_hash, move |c| db::push::upsert_subscription(c, &row))
            .await
            .map_err(|e| format!("push store: {e}"))?;
        self.subscribed.lock().unwrap().insert(user_hash.to_string());
        Ok(())
    }

    async fn remove(&self, user_hash: &str, endpoint: &str) -> Result<(), String> {
        let _guard = self.write_lock.lock().await;
        if !self.has(user_hash) {
            return Ok(());
        }
        let endpoint = endpoint.to_string();
        let left = db::pool::with_user_db(&self.db, user_hash, move |c| db::push::delete_subscription(c, &endpoint))
            .await
            .map_err(|e| format!("push store: {e}"))?;
        if left == 0 {
            self.subscribed.lock().unwrap().remove(user_hash);
        }
        Ok(())
    }

    async fn remove_all(&self, user_hash: &str) {
        let _guard = self.write_lock.lock().await;
        if !self.has(user_hash) {
            return;
        }
        match db::pool::with_user_db(&self.db, user_hash, db::push::delete_all_subscriptions).await {
            Ok(()) => {
                self.subscribed.lock().unwrap().remove(user_hash);
            }
            Err(e) => tracing::warn!(error = %e, "Web Push: could not remove subscriptions"),
        }
    }
}

impl Subscription {
    fn to_row(&self) -> db::push::PushSubscriptionRow {
        db::push::PushSubscriptionRow {
            endpoint: self.endpoint.clone(),
            p256dh: self.keys.p256dh.clone(),
            auth: self.keys.auth.clone(),
        }
    }

    fn from_row(row: db::push::PushSubscriptionRow) -> Self {
        Subscription { endpoint: row.endpoint, keys: SubscriptionKeys { p256dh: row.p256dh, auth: row.auth } }
    }
}

impl WebPush {
    /// Users with at least one push subscription.
    pub fn subscribed_users(&self) -> Vec<String> {
        self.store.users()
    }

    /// Whether the user has at least one push subscription.
    pub fn has_subscriptions(&self, user_hash: &str) -> bool {
        self.store.has(user_hash)
    }

    /// When a push last reached one of the user's devices, if known.
    pub fn last_sent(&self, user_hash: &str) -> Option<i64> {
        self.last_sent.lock().unwrap().get(user_hash).copied()
    }

    pub fn public_key(&self) -> &str {
        &self.public_key_b64
    }

    /// Add or refresh a subscription (the same endpoint replaces the old keys).
    pub async fn subscribe(&self, user_hash: &str, sub: Subscription) -> Result<(), String> {
        if !sub.endpoint.starts_with("https://") {
            return Err("push endpoint must be https".into());
        }
        decode_key(&sub.keys.p256dh, 65)?;
        decode_key(&sub.keys.auth, 16)?;
        self.store.add(user_hash, sub).await
    }

    pub async fn unsubscribe(&self, user_hash: &str, endpoint: &str) -> Result<(), String> {
        self.store.remove(user_hash, endpoint).await
    }

    /// Remove every subscription of the user (the last session signed out).
    pub async fn unsubscribe_all(&self, user_hash: &str) {
        self.store.remove_all(user_hash).await
    }

    /// Decide whether an event is mail to tell the user about, and if so push
    /// it to all their subscriptions in the background.
    pub fn on_event(self: &Arc<Self>, user_hash: &str, event: &MailEvent) {
        let (folder, count, sender, subject, uid) = match event {
            MailEvent::NewMail { folder, count, latest_sender, latest_subject, latest_from_name, latest_uid } => {
                (folder.clone(), *count, latest_from_name.clone().or_else(|| latest_sender.clone()), latest_subject.clone(), *latest_uid)
            }
            // INBOX is announced by NewMail, after filtering.
            MailEvent::FolderStateChanged { folder, count, latest_sender, latest_subject, latest_uid } if folder != "INBOX" => {
                (folder.clone(), *count, latest_sender.clone(), latest_subject.clone(), *latest_uid)
            }
            _ => return,
        };
        if count == 0 || count > MAX_PUSH_COUNT || crate::folder_kind::is_excluded(user_hash, &folder) {
            return;
        }
        let this = Arc::clone(self);
        let user_hash = user_hash.to_string();
        tokio::spawn(async move {
            if let Err(e) = this.notify(&user_hash, folder, count, sender, subject, uid).await {
                tracing::warn!(error = %e, "Web Push failed");
            }
        });
    }

    async fn notify(
        &self,
        user_hash: &str,
        folder: String,
        count: u32,
        sender: Option<String>,
        subject: Option<String>,
        uid: Option<u32>,
    ) -> Result<(), String> {
        let subs = self.store.list(user_hash).await;
        if subs.is_empty() {
            return Ok(());
        }
        let prefs = db::pool::with_user_db(&self.db_pool_manager, user_hash, |conn| {
            db::notification_preferences::get_preferences(conn)
        })
        .await
        .map_err(|e| format!("DB error: {e}"))?;
        if !prefs.enabled || !prefs.folders.contains(&folder) {
            return Ok(());
        }

        let payload = build_payload(&folder, count, sender.as_deref(), subject.as_deref(), uid);
        self.deliver(user_hash, &subs, &payload).await
    }

    /// Push a calendar reminder to all of a user's subscriptions (when
    /// notifications are on).
    pub async fn push_reminder(&self, user_hash: &str, r: &crate::calendar::google::DueReminder) -> Result<(), String> {
        let subs = self.store.list(user_hash).await;
        if subs.is_empty() {
            return Ok(());
        }
        let enabled = db::pool::with_user_db(&self.db_pool_manager, user_hash, |conn| {
            db::notification_preferences::get_preferences(conn).map(|p| p.enabled)
        })
        .await
        .unwrap_or(true);
        if !enabled {
            return Ok(());
        }
        let payload = Payload {
            title: r.title.clone(),
            body: if r.minutes_before == 0 { "Now".to_string() } else { format!("In {} min", r.minutes_before) },
            tag: format!("rav-cal-{}-{}", r.id, r.minutes_before),
            hash: "#/calendar".to_string(),
            icon: Some("/icon-calendar-192.png".to_string()),
            badge: Some("/icon-badge-calendar.png".to_string()),
            kind: Some("reminder".to_string()),
            start: Some(r.start.clone()),
            location: Some(r.location.clone()).filter(|l| !l.is_empty()),
        };
        self.deliver(user_hash, &subs, &payload).await
    }

    /// A snoozed conversation is back (when notifications are on): "Snoozed:
    /// <subject>", opening the message where it now is.
    pub async fn push_snoozed(&self, user_hash: &str, group_id: &str, folder: &str, uid: Option<u32>, subject: &str) -> Result<(), String> {
        let subs = self.store.list(user_hash).await;
        if subs.is_empty() {
            return Ok(());
        }
        let enabled = db::pool::with_user_db(&self.db_pool_manager, user_hash, |conn| {
            db::notification_preferences::get_preferences(conn).map(|p| p.enabled)
        })
        .await
        .unwrap_or(true);
        if !enabled {
            return Ok(());
        }
        self.deliver(user_hash, &subs, &snoozed_payload(group_id, folder, uid, subject)).await
    }

    /// A test notification to all of the user's devices (Settings → Notifications),
    /// stamped with the send time so delivery delay can be measured.
    pub async fn push_test(&self, user_hash: &str) -> Result<usize, String> {
        let subs = self.store.list(user_hash).await;
        let sent = chrono::Utc::now();
        let payload = Payload {
            title: "Rave test notification".to_string(),
            body: format!("Sent {} UTC", sent.format("%H:%M:%S")),
            tag: "rav-test".to_string(),
            hash: "#/settings/notifications".to_string(),
            icon: None,
            badge: None,
            kind: Some("test".to_string()),
            start: None,
            location: None,
        };
        self.deliver(user_hash, &subs, &payload).await?;
        tracing::info!(devices = subs.len(), sent = %sent.to_rfc3339(), "Test push sent");
        Ok(subs.len())
    }

    async fn deliver(&self, user_hash: &str, subs: &[Subscription], payload: &Payload) -> Result<(), String> {
        let body = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
        let mut gone = Vec::new();
        for sub in subs {
            match self.send(sub, &body).await {
                Ok(()) => {
                    let now = chrono::Utc::now().timestamp();
                    self.last_sent.lock().unwrap().insert(user_hash.to_string(), now);
                }
                Err(SendError::Gone) => gone.push(sub.endpoint.clone()),
                Err(SendError::Other(e)) => tracing::warn!(error = %e, "Web Push to one subscription failed"),
            }
        }
        for endpoint in gone {
            tracing::info!("Dropping expired push subscription");
            self.unsubscribe(user_hash, &endpoint).await?;
        }
        Ok(())
    }

    async fn send(&self, sub: &Subscription, payload: &[u8]) -> Result<(), SendError> {
        let ua_public = decode_key(&sub.keys.p256dh, 65).map_err(SendError::Other)?;
        let auth = decode_key(&sub.keys.auth, 16).map_err(SendError::Other)?;
        let body = encrypt(&ua_public, &auth, payload).map_err(SendError::Other)?;
        let jwt = self.vapid_jwt(&sub.endpoint).map_err(SendError::Other)?;
        let resp = self
            .client
            .post(&sub.endpoint)
            .header("TTL", "86400")
            .header("Urgency", "high")
            .header("Content-Encoding", "aes128gcm")
            .header("Content-Type", "application/octet-stream")
            .header("Authorization", format!("vapid t={jwt}, k={}", self.public_key_b64))
            .body(body)
            .send()
            .await
            .map_err(|e| SendError::Other(format!("push request: {e}")))?;
        let status = resp.status().as_u16();
        match status {
            200..=299 => Ok(()),
            404 | 410 => Err(SendError::Gone),
            _ => Err(SendError::Other(format!(
                "push service answered {status}: {}",
                resp.text().await.unwrap_or_default().chars().take(200).collect::<String>()
            ))),
        }
    }

    /// A VAPID JWT for the push service that `endpoint` belongs to.
    fn vapid_jwt(&self, endpoint: &str) -> Result<String, String> {
        let url = reqwest::Url::parse(endpoint).map_err(|e| format!("push endpoint: {e}"))?;
        let aud = url.origin().ascii_serialization();
        let exp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs()
            + 12 * 3600;
        let header = B64.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = B64.encode(serde_json::json!({ "aud": aud, "exp": exp, "sub": self.subject }).to_string());
        let signing_input = format!("{header}.{claims}");
        let sig: Signature = self.vapid.sign(signing_input.as_bytes());
        Ok(format!("{signing_input}.{}", B64.encode(sig.to_bytes())))
    }
}

enum SendError {
    /// The subscription no longer exists.
    Gone,
    Other(String),
}

/// Spam and trash never notify, even when picked under Notifications.
#[cfg(test)]
fn is_junk_or_trash(folder: &str) -> bool {
    crate::folder_kind::is_junk_or_trash_name(folder)
}

fn build_payload(folder: &str, count: u32, sender: Option<&str>, subject: Option<&str>, uid: Option<u32>) -> Payload {
    let folder_label = match folder {
        "INBOX" => "Inbox".to_string(),
        f => crate::imap_utf7::decode(f),
    };
    let subject = subject.filter(|s| !s.is_empty()).unwrap_or("(no subject)");
    let enc_folder = urlencoding_component(folder);
    // Sender and subject go in the title: on Linux, Chrome puts the site's
    // address in front of the body text, which leaves little room there.
    let (title, body, hash) = if count > 1 {
        let latest = match sender {
            Some(s) => format!("{s} – {subject}"),
            None => subject.to_string(),
        };
        (format!("{count} new emails in {folder_label}"), latest, format!("#/mail/{enc_folder}"))
    } else {
        let title = match sender {
            Some(s) => format!("{s} – {subject}"),
            None => subject.to_string(),
        };
        let hash = match uid {
            Some(uid) => format!("#/mail/{enc_folder}/{uid}"),
            None => format!("#/mail/{enc_folder}"),
        };
        (title, folder_label, hash)
    };
    Payload { title, body, tag: format!("rav-{folder}"), hash, icon: None, badge: None, kind: None, start: None, location: None }
}

fn snoozed_payload(group_id: &str, folder: &str, uid: Option<u32>, subject: &str) -> Payload {
    let folder_label = match folder {
        "INBOX" => "Inbox".to_string(),
        f => crate::imap_utf7::decode(f),
    };
    let subject = if subject.is_empty() { "(no subject)" } else { subject };
    let enc_folder = urlencoding_component(folder);
    let hash = match uid {
        Some(uid) => format!("#/mail/{enc_folder}/{uid}"),
        None => format!("#/mail/{enc_folder}"),
    };
    Payload {
        title: format!("Snoozed: {subject}"),
        body: format!("Back in {folder_label}"),
        tag: format!("rav-snooze-{group_id}"),
        hash,
        icon: None,
        badge: None,
        kind: None,
        start: None,
        location: None,
    }
}

/// `encodeURIComponent` for a folder name in the URL hash.
fn urlencoding_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode_key(b64: &str, len: usize) -> Result<Vec<u8>, String> {
    let bytes = B64
        .decode(b64.trim_end_matches('='))
        .map_err(|_| "push key is not base64url".to_string())?;
    if bytes.len() != len {
        return Err(format!("push key must be {len} bytes"));
    }
    Ok(bytes)
}

/// Encrypt a payload for one subscription (RFC 8291, one `aes128gcm` record).
fn encrypt(ua_public: &[u8], auth_secret: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; 16];
    rand::rng().fill_bytes(&mut salt);
    let as_secret = SecretKey::random(&mut p256::elliptic_curve::rand_core::OsRng);
    encrypt_with(ua_public, auth_secret, plaintext, &as_secret, &salt)
}

fn encrypt_with(
    ua_public: &[u8],
    auth_secret: &[u8],
    plaintext: &[u8],
    as_secret: &SecretKey,
    salt: &[u8; 16],
) -> Result<Vec<u8>, String> {
    let ua_key = PublicKey::from_sec1_bytes(ua_public).map_err(|_| "invalid browser push key".to_string())?;
    let as_public = as_secret.public_key().to_encoded_point(false);
    let shared = p256::ecdh::diffie_hellman(as_secret.to_nonzero_scalar(), ua_key.as_affine());

    // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public)
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public.as_bytes());
    let mut ikm = [0u8; 32];
    Hkdf::<Sha256>::new(Some(auth_secret), shared.raw_secret_bytes())
        .expand(&key_info, &mut ikm)
        .map_err(|_| "hkdf".to_string())?;

    let prk = Hkdf::<Sha256>::new(Some(salt), &ikm);
    let mut cek = [0u8; 16];
    let mut nonce = [0u8; 12];
    prk.expand(b"Content-Encoding: aes128gcm\0", &mut cek).map_err(|_| "hkdf".to_string())?;
    prk.expand(b"Content-Encoding: nonce\0", &mut nonce).map_err(|_| "hkdf".to_string())?;

    // A single, last record: the payload followed by the 0x02 delimiter.
    let mut record = plaintext.to_vec();
    record.push(2);
    let cipher = Aes128Gcm::new_from_slice(&cek).map_err(|_| "aes key".to_string())?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce), record.as_slice())
        .map_err(|_| "aes-gcm".to_string())?;

    let mut out = Vec::with_capacity(16 + 4 + 1 + 65 + ciphertext.len());
    out.extend_from_slice(salt);
    out.extend_from_slice(&4096u32.to_be_bytes());
    out.push(as_public.as_bytes().len() as u8);
    out.extend_from_slice(as_public.as_bytes());
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(s: &str) -> Vec<u8> {
        B64.decode(s).unwrap()
    }

    /// The worked example in RFC 8291, appendix A.
    #[test]
    fn encrypts_the_rfc_8291_example() {
        let plaintext = b"When I grow up, I want to be a watermelon";
        let as_private = b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw");
        let ua_public = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let auth = b64("BTBZMqHH6r4Tts7J_aSIgg");
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let expected = b64(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
        );
        let secret = SecretKey::from_slice(&as_private).unwrap();
        let out = encrypt_with(&ua_public, &auth, plaintext, &secret, &salt).unwrap();
        assert_eq!(B64.encode(&out), B64.encode(&expected));
    }

    #[test]
    fn snoozed_payload_names_the_subject_and_opens_the_message() {
        let p = snoozed_payload("g1", "INBOX", Some(12), "Lunch?");
        assert_eq!(p.title, "Snoozed: Lunch?");
        assert_eq!(p.body, "Back in Inbox");
        assert_eq!(p.hash, "#/mail/INBOX/12");
        assert_eq!(p.tag, "rav-snooze-g1");
    }

    #[test]
    fn spam_and_trash_never_notify() {
        assert!(is_junk_or_trash("Spam"));
        assert!(is_junk_or_trash("[Gmail]/Trash"));
        assert!(is_junk_or_trash("INBOX.Junk"));
        assert!(!is_junk_or_trash("INBOX"));
        assert!(!is_junk_or_trash("Nyhetsbrev"));
    }

    #[test]
    fn payload_names_sender_and_subject() {
        let p = build_payload("INBOX", 1, Some("Clas Ohlson"), Some("Jul"), Some(42));
        assert_eq!((p.title.as_str(), p.body.as_str(), p.hash.as_str()), ("Clas Ohlson – Jul", "Inbox", "#/mail/INBOX/42"));
        let p = build_payload("K&APY-p", 3, Some("A"), Some("S"), Some(1));
        assert_eq!(p.title, "3 new emails in Köp");
        assert_eq!(p.body, "A – S");
        assert_eq!(p.hash, "#/mail/K%26APY-p");
    }

    const USER: &str = "ab12";

    fn sub(endpoint: &str, p256dh: &str) -> Subscription {
        Subscription { endpoint: endpoint.into(), keys: SubscriptionKeys { p256dh: p256dh.into(), auth: "auth".into() } }
    }

    /// A data directory with a provisioned user and a pool over it.
    fn setup() -> (tempfile::TempDir, String, Arc<db::pool::DbPoolManager>) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_str().unwrap().to_string();
        crate::auth::user_data::provision_user_data(&dir, USER).unwrap();
        let pool = Arc::new(db::pool::DbPoolManager::new(dir.clone(), 2, Duration::from_secs(600), 50));
        (tmp, dir, pool)
    }

    fn write_legacy(dir: &str, user: &str, subs: &[Subscription]) -> PathBuf {
        let path = PathBuf::from(dir).join(user).join(LEGACY_FILE);
        std::fs::write(&path, serde_json::to_string(subs).unwrap()).unwrap();
        path
    }

    #[tokio::test]
    async fn push_json_moves_into_the_database() {
        let (_tmp, dir, pool) = setup();
        let file = write_legacy(&dir, USER, &[sub("https://a", "k1"), sub("https://b", "k2")]);
        let store = PushStore::new(&dir, pool);
        store.load_all().await;
        assert!(!file.exists());
        assert_eq!(store.users(), vec![USER.to_string()]);
        assert_eq!(store.list(USER).await, vec![sub("https://a", "k1"), sub("https://b", "k2")]);
        // A second start finds nothing to move and the same subscriptions.
        let again = PushStore::new(&dir, Arc::clone(&store.db));
        again.load_all().await;
        assert_eq!(again.list(USER).await.len(), 2);
    }

    /// The rows were committed but the process died before deleting the file:
    /// the next start stores them again (no duplicates) and deletes it.
    #[tokio::test]
    async fn half_done_migration_is_finished_without_duplicates() {
        let (_tmp, dir, pool) = setup();
        let store = PushStore::new(&dir, Arc::clone(&pool));
        store.add(USER, sub("https://a", "k1")).await.unwrap();
        let file = write_legacy(&dir, USER, &[sub("https://a", "k1"), sub("https://b", "k2")]);
        let store = PushStore::new(&dir, pool);
        store.load_all().await;
        assert!(!file.exists());
        assert_eq!(store.list(USER).await, vec![sub("https://a", "k1"), sub("https://b", "k2")]);
    }

    #[tokio::test]
    async fn unreadable_push_json_is_kept() {
        let (_tmp, dir, pool) = setup();
        let file = PathBuf::from(&dir).join(USER).join(LEGACY_FILE);
        std::fs::write(&file, "{ not json").unwrap();
        // A user directory without a database is left alone.
        std::fs::create_dir_all(PathBuf::from(&dir).join("cd34")).unwrap();
        let orphan = write_legacy(&dir, "cd34", &[sub("https://c", "k")]);
        let store = PushStore::new(&dir, pool);
        store.load_all().await;
        assert!(file.exists());
        assert!(orphan.exists());
        assert!(store.users().is_empty());
    }

    #[tokio::test]
    async fn subscribed_users_follow_subscribe_and_unsubscribe() {
        let (_tmp, dir, pool) = setup();
        crate::auth::user_data::provision_user_data(&dir, "cd34").unwrap();
        let store = PushStore::new(&dir, pool);
        store.load_all().await;
        assert!(!store.has(USER));
        store.add(USER, sub("https://a", "k1")).await.unwrap();
        store.add(USER, sub("https://a", "k2")).await.unwrap();
        store.add(USER, sub("https://b", "k3")).await.unwrap();
        store.add("cd34", sub("https://c", "k4")).await.unwrap();
        assert_eq!(store.users(), vec![USER.to_string(), "cd34".to_string()]);
        assert_eq!(store.list(USER).await, vec![sub("https://a", "k2"), sub("https://b", "k3")]);
        store.remove(USER, "https://a").await.unwrap();
        assert!(store.has(USER));
        store.remove(USER, "https://b").await.unwrap();
        assert!(!store.has(USER));
        assert!(store.list(USER).await.is_empty());
        store.remove_all("cd34").await;
        assert!(store.users().is_empty());
        // The index read at startup matches the databases.
        store.add(USER, sub("https://a", "k1")).await.unwrap();
        let fresh = PushStore::new(&dir, Arc::clone(&store.db));
        fresh.load_all().await;
        assert_eq!(fresh.users(), vec![USER.to_string()]);
    }
}
