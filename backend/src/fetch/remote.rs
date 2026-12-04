//! The other account's IMAP server: what fetching and cleanup need from it,
//! behind a trait so tests can use an in-memory server (`fake.rs`).
//!
//! The real connection resolves the host once, refuses ports and (unless
//! allowed) addresses the server admin did not allow, and checks the TLS
//! certificate strictly against the system's trusted roots (no "accept
//! invalid certificates"). STARTTLS is supported; plain IMAP only when the
//! admin set `FETCH_ALLOW_PLAIN_IMAP` (for test servers).

use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, FixedOffset};
use futures::StreamExt;
use tokio::sync::Notify;

use super::FetchError;
use crate::error::ConnectError;
use crate::imap::connection::ImapStream;

/// How the connection is secured.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Security {
    /// TLS from the first byte (port 993).
    Tls,
    /// Plain connection upgraded with STARTTLS (port 143).
    StartTls,
    /// No encryption: only with `FETCH_ALLOW_PLAIN_IMAP`, for test servers.
    Plain,
}

impl Security {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "tls" => Some(Security::Tls),
            "starttls" => Some(Security::StartTls),
            "plain" => Some(Security::Plain),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Security::Tls => "tls",
            Security::StartTls => "starttls",
            Security::Plain => "plain",
        }
    }
}

/// How to reach and log in to the other account.
#[derive(Clone)]
pub struct RemoteLogin {
    pub host: String,
    pub port: u16,
    pub security: Security,
    pub username: String,
    /// The password, or the OAuth access token when `xoauth2` is set.
    pub password: String,
    /// Log in with SASL XOAUTH2 (Google, Microsoft) instead of LOGIN.
    pub xoauth2: bool,
}

/// SASL XOAUTH2: `user=<user>^Aauth=Bearer <token>^A^A`.
struct XOAuth2 {
    user: String,
    token: String,
}

impl async_imap::Authenticator for XOAuth2 {
    type Response = String;
    fn process(&mut self, _challenge: &[u8]) -> Self::Response {
        format!("user={}\x01auth=Bearer {}\x01\x01", self.user, self.token)
    }
}

impl std::fmt::Debug for RemoteLogin {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemoteLogin")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("security", &self.security)
            .field("username", &self.username)
            .finish_non_exhaustive()
    }
}

/// A folder on the other server.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteFolder {
    pub name: String,
    /// LIST attributes, e.g. `\All`, `\Trash`, `\Junk`, `\Noselect`.
    pub attributes: Vec<String>,
}

impl RemoteFolder {
    pub fn has(&self, attr: &str) -> bool {
        self.attributes.iter().any(|a| a.eq_ignore_ascii_case(attr))
    }
}

/// What SELECT says about a folder.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Selected {
    pub uid_validity: u32,
    pub uid_next: u32,
    pub exists: u32,
}

/// What fetching needs to know about a message before downloading it.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteMeta {
    pub uid: u32,
    pub size: u32,
    pub internal_date: Option<DateTime<FixedOffset>>,
    pub flags: Vec<String>,
    /// With angle brackets, as Rave's cache keeps it.
    pub message_id: Option<String>,
    pub date: String,
    pub from: String,
    pub subject: String,
}

/// Opens connections to other accounts.
#[async_trait]
pub trait RemoteConnector: Send + Sync {
    async fn connect(&self, login: &RemoteLogin) -> Result<Box<dyn RemoteSession>, FetchError>;
}

/// A logged-in connection to the other account.
#[async_trait]
pub trait RemoteSession: Send {
    async fn list_folders(&mut self) -> Result<Vec<RemoteFolder>, FetchError>;
    /// Open a folder read-write.
    async fn select(&mut self, folder: &str) -> Result<Selected, FetchError>;
    /// UIDs above `last_uid` in the selected folder, ascending.
    async fn uids_after(&mut self, last_uid: u32) -> Result<Vec<u32>, FetchError>;
    /// UIDs of messages that arrived on or after this day (`SEARCH SINCE`), ascending.
    async fn uids_since(&mut self, day: chrono::NaiveDate) -> Result<Vec<u32>, FetchError>;
    /// UIDs of messages that arrived before this day (`SEARCH BEFORE`), ascending.
    async fn uids_before(&mut self, day: chrono::NaiveDate) -> Result<Vec<u32>, FetchError>;
    async fn fetch_meta(&mut self, uids: &[u32]) -> Result<Vec<RemoteMeta>, FetchError>;
    /// UIDs in the selected folder with this Message-ID (with `<>`), ascending.
    async fn search_message_id(&mut self, message_id: &str) -> Result<Vec<u32>, FetchError>;
    /// The whole message, without setting `\Seen`; `None` when it is longer
    /// than `max` bytes (only `max + 1` bytes are asked for).
    async fn fetch_raw(&mut self, uid: u32, max: u32) -> Result<Option<Vec<u8>>, FetchError>;
    /// Move messages of the selected folder (UID MOVE, or COPY + delete).
    async fn move_to(&mut self, uids: &[u32], folder: &str) -> Result<(), FetchError>;
    /// Delete messages of the selected folder for good.
    async fn delete(&mut self, uids: &[u32]) -> Result<(), FetchError>;
    /// IDLE in the selected folder until the server reports a change (true),
    /// `timeout` passes or `wake` is notified (false). Servers without IDLE
    /// just wait.
    async fn idle(&mut self, timeout: Duration, wake: &Notify) -> Result<bool, FetchError>;
    async fn logout(&mut self);
}

/// The message key used for deduplication: the Message-ID, or for mail
/// without one a hash of Date, From, Subject and size.
pub fn message_key(meta: &RemoteMeta) -> String {
    match &meta.message_id {
        Some(id) if id.len() > 2 => id.clone(),
        _ => {
            use sha2::{Digest, Sha256};
            let mut h = Sha256::new();
            h.update(meta.date.trim().as_bytes());
            h.update([0]);
            h.update(meta.from.trim().as_bytes());
            h.update([0]);
            h.update(meta.subject.trim().as_bytes());
            h.update([0]);
            h.update(meta.size.to_le_bytes());
            let hex: String = h.finalize().iter().map(|b| format!("{b:02x}")).collect();
            format!("hash:{hex}")
        }
    }
}

/// A compact UID set (`1:3,7`).
pub fn uid_set(uids: &[u32]) -> String {
    let mut sorted = uids.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let mut parts = Vec::new();
    let mut i = 0;
    while i < sorted.len() {
        let start = sorted[i];
        let mut end = start;
        while i + 1 < sorted.len() && sorted[i + 1] == end + 1 {
            i += 1;
            end = sorted[i];
        }
        parts.push(if start == end { start.to_string() } else { format!("{start}:{end}") });
        i += 1;
    }
    parts.join(",")
}

/// An IMAP date for SEARCH (`1-Feb-2026`).
pub fn imap_day(day: chrono::NaiveDate) -> String {
    day.format("%-d-%b-%Y").to_string()
}

/// Read the meta of one FETCH response.
fn meta_from_fetch(fetch: &async_imap::types::Fetch) -> Option<RemoteMeta> {
    let uid = fetch.uid?;
    let parsed = fetch.header().and_then(|raw| mail_parser::MessageParser::default().parse_headers(raw));
    let header_text = |name: &str| -> String {
        parsed
            .as_ref()
            .and_then(|p| p.header_raw(name))
            .map(|s| s.trim().to_string())
            .unwrap_or_default()
    };
    // An ID that is not plain printable ASCII is treated as missing (the hash
    // key is used), so it never reaches an IMAP command.
    let message_id = parsed
        .as_ref()
        .and_then(|p| p.message_id())
        .map(|s| format!("<{s}>"))
        .filter(|id| crate::imap::parse::safe_message_id(id));
    Some(RemoteMeta {
        uid,
        size: fetch.size.unwrap_or(0),
        internal_date: fetch.internal_date(),
        flags: fetch.flags().map(|f| crate::imap::parse::flag_to_string(&f)).collect(),
        message_id,
        date: header_text("Date"),
        from: header_text("From"),
        subject: header_text("Subject"),
    })
}

// ---------------------------------------------------------------------------
// Real connections
// ---------------------------------------------------------------------------

/// What the admin allows other accounts to connect to.
#[derive(Debug, Clone)]
pub struct NetPolicy {
    pub allowed_ports: Vec<u16>,
    pub allow_private: bool,
    pub allow_plain: bool,
}

impl NetPolicy {
    pub fn from_config(config: &crate::config::AppConfig) -> Self {
        NetPolicy {
            allowed_ports: config
                .fetch_allowed_ports
                .split(',')
                .filter_map(|p| p.trim().parse().ok())
                .collect(),
            allow_private: config.fetch_allow_private_hosts,
            allow_plain: config.fetch_allow_plain_imap,
        }
    }

    /// Refuse what the policy does not allow before any connection is made.
    pub fn check(&self, login: &RemoteLogin) -> Result<(), FetchError> {
        if !self.allowed_ports.contains(&login.port) {
            return Err(FetchError::new(super::codes::PORT_NOT_ALLOWED, "This port is not allowed for other accounts")
                .with_detail(login.port.to_string()));
        }
        if login.security == Security::Plain && !self.allow_plain {
            return Err(FetchError::new(super::codes::PLAIN_NOT_ALLOWED, "Unencrypted IMAP is not allowed"));
        }
        Ok(())
    }
}

/// Connects for real.
pub struct RealConnector {
    pub policy: NetPolicy,
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Most UIDs a search keeps, folders a listing keeps.
const MAX_SEARCH: usize = 200_000;
const MAX_FOLDERS: usize = 10_000;
/// Any one command; a big message on a slow link gets the same.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(120);

fn connect_failed(e: ConnectError) -> FetchError {
    FetchError::new(e.code(), &e.to_string())
}

fn protocol(e: async_imap::error::Error) -> FetchError {
    match crate::imap::connection::map_imap_error(e) {
        crate::imap::error::ImapError::ConnectionFailed(c) => connect_failed(c),
        other => FetchError::new(super::codes::PROTOCOL, &other.to_string()),
    }
}

async fn timed<T>(f: impl std::future::Future<Output = Result<T, async_imap::error::Error>>) -> Result<T, FetchError> {
    match tokio::time::timeout(COMMAND_TIMEOUT, f).await {
        Ok(r) => r.map_err(protocol),
        Err(_) => Err(connect_failed(ConnectError::Timeout)),
    }
}

#[async_trait]
impl RemoteConnector for RealConnector {
    async fn connect(&self, login: &RemoteLogin) -> Result<Box<dyn RemoteSession>, FetchError> {
        self.policy.check(login)?;
        // Resolve once, check the addresses and connect to exactly those (no
        // second lookup that could answer differently).
        let addrs: Vec<std::net::SocketAddr> = tokio::time::timeout(
            CONNECT_TIMEOUT,
            tokio::net::lookup_host((login.host.as_str(), login.port)),
        )
        .await
        .map_err(|_| connect_failed(ConnectError::Timeout))?
        .map_err(|_| connect_failed(ConnectError::Unreachable))?
        .collect();
        if addrs.is_empty() {
            return Err(connect_failed(ConnectError::Unreachable));
        }
        if !self.policy.allow_private && addrs.iter().any(|a| crate::net_guard::is_non_public_ip(a.ip())) {
            return Err(FetchError::new(super::codes::HOST_NOT_ALLOWED, "This address is on a private network"));
        }
        let tcp = tokio::time::timeout(CONNECT_TIMEOUT, tokio::net::TcpStream::connect(&addrs[..]))
            .await
            .map_err(|_| connect_failed(ConnectError::Timeout))?
            .map_err(|e| connect_failed(ConnectError::from_io(&e)))?;

        // Strict certificate checks against the system roots only.
        let tls = async_native_tls::TlsConnector::new();
        let client = match login.security {
            Security::Tls => {
                let stream = tokio::time::timeout(CONNECT_TIMEOUT, tls.connect(&login.host, tcp))
                    .await
                    .map_err(|_| connect_failed(ConnectError::Timeout))?
                    .map_err(|_| connect_failed(ConnectError::TlsHandshake))?;
                let mut client = async_imap::Client::new(ImapStream::Tls(stream));
                read_greeting(&mut client).await?;
                client
            }
            Security::StartTls => {
                let mut client = async_imap::Client::new(ImapStream::Plain(tcp));
                read_greeting(&mut client).await?;
                timed(client.run_command_and_check_ok("STARTTLS", None)).await.map_err(|_| {
                    FetchError::new(super::codes::STARTTLS_FAILED, "The server does not offer STARTTLS")
                })?;
                let ImapStream::Plain(tcp) = client.into_inner() else { unreachable!() };
                let stream = tokio::time::timeout(CONNECT_TIMEOUT, tls.connect(&login.host, tcp))
                    .await
                    .map_err(|_| connect_failed(ConnectError::Timeout))?
                    .map_err(|_| connect_failed(ConnectError::TlsHandshake))?;
                async_imap::Client::new(ImapStream::Tls(stream))
            }
            Security::Plain => {
                let mut client = async_imap::Client::new(ImapStream::Plain(tcp));
                read_greeting(&mut client).await?;
                client
            }
        };
        let attempt = async {
            if login.xoauth2 {
                let auth = XOAuth2 { user: login.username.clone(), token: login.password.clone() };
                client.authenticate("XOAUTH2", auth).await
            } else {
                client.login(&login.username, &login.password).await
            }
        };
        let session = match tokio::time::timeout(COMMAND_TIMEOUT, attempt).await {
            Err(_) => return Err(connect_failed(ConnectError::Timeout)),
            Ok(Err((async_imap::error::Error::No(_), _))) => {
                return Err(FetchError::new(super::codes::AUTH_FAILED, "The other server rejected the login"));
            }
            Ok(Err((e, _))) => return Err(protocol(e)),
            Ok(Ok(s)) => s,
        };
        Ok(Box::new(RealSession { session: Some(session), idle_capable: None }))
    }
}

async fn read_greeting(client: &mut async_imap::Client<ImapStream>) -> Result<(), FetchError> {
    match tokio::time::timeout(CONNECT_TIMEOUT, client.read_response()).await {
        Ok(Ok(Some(_))) => Ok(()),
        Ok(_) => Err(connect_failed(ConnectError::BadServerResponse)),
        Err(_) => Err(connect_failed(ConnectError::Timeout)),
    }
}

struct RealSession {
    /// `None` only while IDLE holds it.
    session: Option<async_imap::Session<ImapStream>>,
    idle_capable: Option<bool>,
}

impl RealSession {
    fn s(&mut self) -> Result<&mut async_imap::Session<ImapStream>, FetchError> {
        self.session
            .as_mut()
            .ok_or_else(|| connect_failed(ConnectError::Unreachable))
    }

    async fn search(&mut self, query: String) -> Result<Vec<u32>, FetchError> {
        let s = self.s()?;
        let mut uids: Vec<u32> = timed(s.uid_search(query)).await?.into_iter().collect();
        uids.sort_unstable();
        uids.truncate(MAX_SEARCH);
        Ok(uids)
    }
}

#[async_trait]
impl RemoteSession for RealSession {
    async fn list_folders(&mut self) -> Result<Vec<RemoteFolder>, FetchError> {
        let s = self.s()?;
        let names: Vec<_> = timed(async {
            let stream = s.list(Some(""), Some("*")).await?;
            Ok(stream.take(MAX_FOLDERS).collect::<Vec<_>>().await)
        })
        .await?;
        let mut out = Vec::new();
        for n in names {
            let n = n.map_err(protocol)?;
            out.push(RemoteFolder {
                name: n.name().to_string(),
                attributes: n.attributes().iter().map(crate::imap::parse::name_attribute_to_string).collect(),
            });
        }
        Ok(out)
    }

    async fn select(&mut self, folder: &str) -> Result<Selected, FetchError> {
        let s = self.s()?;
        let mb = timed(s.select(folder)).await?;
        Ok(Selected {
            uid_validity: mb.uid_validity.unwrap_or(0),
            uid_next: mb.uid_next.unwrap_or(0),
            exists: mb.exists,
        })
    }

    async fn uids_after(&mut self, last_uid: u32) -> Result<Vec<u32>, FetchError> {
        // `n:*` also matches the highest UID when it is below n.
        let uids = self.search(format!("UID {}:*", last_uid.saturating_add(1))).await?;
        Ok(uids.into_iter().filter(|&u| u > last_uid).collect())
    }

    async fn uids_since(&mut self, day: chrono::NaiveDate) -> Result<Vec<u32>, FetchError> {
        self.search(format!("SINCE {}", imap_day(day))).await
    }

    async fn uids_before(&mut self, day: chrono::NaiveDate) -> Result<Vec<u32>, FetchError> {
        self.search(format!("BEFORE {}", imap_day(day))).await
    }

    async fn search_message_id(&mut self, message_id: &str) -> Result<Vec<u32>, FetchError> {
        let quoted = crate::imap::parse::quoted_message_id(message_id)
            .ok_or_else(|| FetchError::new(super::codes::INVALID, "Message-ID cannot be searched for").with_detail("message_id"))?;
        self.search(format!("HEADER Message-ID {quoted}")).await
    }

    async fn fetch_meta(&mut self, uids: &[u32]) -> Result<Vec<RemoteMeta>, FetchError> {
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let set = uid_set(uids);
        let s = self.s()?;
        let fetches: Vec<_> = timed(async {
            let stream = s
                .uid_fetch(
                    &set,
                    "(UID RFC822.SIZE INTERNALDATE FLAGS BODY.PEEK[HEADER.FIELDS (MESSAGE-ID DATE FROM SUBJECT)])",
                )
                .await?;
            // No more answers than UIDs asked for (a server may send others).
            Ok(stream.take(uids.len() + 16).collect::<Vec<_>>().await)
        })
        .await?;
        let mut out = Vec::new();
        for f in fetches {
            if let Some(m) = meta_from_fetch(&f.map_err(protocol)?) {
                out.push(m);
            }
        }
        out.sort_by_key(|m| m.uid);
        Ok(out)
    }

    async fn fetch_raw(&mut self, uid: u32, max: u32) -> Result<Option<Vec<u8>>, FetchError> {
        let s = self.s()?;
        // A partial fetch: an honest server sends at most max + 1 bytes even
        // when RFC822.SIZE was understated.
        let query = format!("BODY.PEEK[]<0.{}>", max as u64 + 1);
        let fetches: Vec<_> = timed(async {
            let stream = s.uid_fetch(uid.to_string(), &query).await?;
            Ok(stream.take(4).collect::<Vec<_>>().await)
        })
        .await?;
        for f in fetches {
            let f = f.map_err(protocol)?;
            if f.uid == Some(uid)
                && let Some(body) = f.body()
            {
                return Ok((body.len() <= max as usize).then(|| body.to_vec()));
            }
        }
        Err(FetchError::new(super::codes::PROTOCOL, &format!("Message {uid} is gone")))
    }

    async fn move_to(&mut self, uids: &[u32], folder: &str) -> Result<(), FetchError> {
        if uids.is_empty() {
            return Ok(());
        }
        let set = uid_set(uids);
        let s = self.s()?;
        match tokio::time::timeout(COMMAND_TIMEOUT, s.uid_mv(&set, folder)).await {
            Err(_) => Err(connect_failed(ConnectError::Timeout)),
            Ok(Ok(())) => Ok(()),
            // No MOVE extension: copy, then delete the originals.
            Ok(Err(async_imap::error::Error::Bad(_) | async_imap::error::Error::No(_))) => {
                timed(s.uid_copy(&set, folder)).await?;
                self.delete(uids).await
            }
            Ok(Err(e)) => Err(protocol(e)),
        }
    }

    async fn delete(&mut self, uids: &[u32]) -> Result<(), FetchError> {
        if uids.is_empty() {
            return Ok(());
        }
        let set = uid_set(uids);
        let s = self.s()?;
        timed(async {
            let stream = s.uid_store(&set, "+FLAGS.SILENT (\\Deleted)").await?;
            let _ = stream.collect::<Vec<_>>().await;
            Ok(())
        })
        .await?;
        // UID EXPUNGE (UIDPLUS) removes only these; a plain EXPUNGE would also
        // remove other messages someone marked \Deleted.
        let uid_expunge = timed(async {
            let stream = s.uid_expunge(&set).await?;
            let _ = stream.collect::<Vec<_>>().await;
            Ok(())
        })
        .await;
        if uid_expunge.is_err() {
            timed(async {
                let stream = s.expunge().await?;
                let _ = stream.collect::<Vec<_>>().await;
                Ok(())
            })
            .await?;
        }
        Ok(())
    }

    async fn idle(&mut self, timeout: Duration, wake: &Notify) -> Result<bool, FetchError> {
        if self.idle_capable.is_none() {
            let s = self.s()?;
            let caps = timed(s.capabilities()).await?;
            self.idle_capable = Some(caps.has_str("IDLE"));
        }
        if self.idle_capable == Some(false) {
            tokio::select! {
                _ = tokio::time::sleep(timeout) => {}
                _ = wake.notified() => {}
            }
            return Ok(false);
        }
        let session = self.session.take().ok_or_else(|| connect_failed(ConnectError::Unreachable))?;
        let mut handle = session.idle();
        timed(handle.init()).await?;
        let new_data = {
            // Dropping `stop` ends the wait.
            let (wait, stop) = handle.wait();
            let r = tokio::select! {
                r = tokio::time::timeout(timeout, wait) => match r {
                    Ok(Ok(async_imap::extensions::idle::IdleResponse::NewData(_))) => Ok(true),
                    Ok(Ok(_)) | Err(_) => Ok(false),
                    Ok(Err(e)) => Err(protocol(e)),
                },
                _ = wake.notified() => Ok(false),
            };
            drop(stop);
            r
        };
        let session = timed(handle.done()).await?;
        self.session = Some(session);
        new_data
    }

    async fn logout(&mut self) {
        if let Some(s) = self.session.as_mut() {
            let _ = tokio::time::timeout(Duration::from_secs(5), s.logout()).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(id: Option<&str>) -> RemoteMeta {
        RemoteMeta {
            uid: 1,
            size: 10,
            internal_date: None,
            flags: vec![],
            message_id: id.map(str::to_string),
            date: "Mon, 1 Dec 2026 10:00:00 +0100".into(),
            from: "a@b".into(),
            subject: "Hi".into(),
        }
    }

    #[test]
    fn keys_are_message_ids_or_hashes() {
        assert_eq!(message_key(&meta(Some("<x@y>"))), "<x@y>");
        let k = message_key(&meta(None));
        assert!(k.starts_with("hash:") && k.len() == 5 + 64);
        assert_eq!(k, message_key(&meta(None)));
        let mut other = meta(None);
        other.size = 11;
        assert_ne!(k, message_key(&other));
    }

    #[test]
    fn uid_sets_and_days() {
        assert_eq!(uid_set(&[5, 1, 2, 3, 9, 10]), "1:3,5,9:10");
        assert_eq!(imap_day(chrono::NaiveDate::from_ymd_opt(2026, 2, 1).unwrap()), "1-Feb-2026");
    }

    #[test]
    fn policy_refuses_ports_and_plain() {
        let p = NetPolicy { allowed_ports: vec![993, 143], allow_private: false, allow_plain: false };
        let mut l = RemoteLogin { host: "h".into(), port: 993, security: Security::Tls, username: "u".into(), password: "p".into(), xoauth2: false };
        assert!(p.check(&l).is_ok());
        l.port = 22;
        assert_eq!(p.check(&l).unwrap_err().code, super::super::codes::PORT_NOT_ALLOWED);
        l.port = 143;
        l.security = Security::Plain;
        assert_eq!(p.check(&l).unwrap_err().code, super::super::codes::PLAIN_NOT_ALLOWED);
        assert!(!format!("{l:?}").contains("\"p\""), "the password is not logged");
    }

    #[tokio::test]
    async fn private_hosts_are_refused() {
        let c = RealConnector { policy: NetPolicy { allowed_ports: vec![993], allow_private: false, allow_plain: false } };
        let l = RemoteLogin { host: "127.0.0.1".into(), port: 993, security: Security::Tls, username: "u".into(), password: "p".into(), xoauth2: false };
        let e = c.connect(&l).await.err().unwrap();
        assert_eq!(e.code, super::super::codes::HOST_NOT_ALLOWED);
    }
}
