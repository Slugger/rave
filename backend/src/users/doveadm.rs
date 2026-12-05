//! Dovecot's doveadm HTTP API, for what Administration does to a user's
//! mail: list their folders (and where they are on disk), read their Sieve
//! scripts, and remove all of it when a deletion is purged.
//!
//! The API answers `POST <url>` with a JSON array of commands,
//! `[["mailboxList", {"user": ...}, "tag"]]`, authenticated with
//! `Authorization: X-Dovecot-API <base64 of the key>`. It does not carry the
//! messages themselves faithfully: every text field is JSON, so bytes that
//! are not UTF-8 (8-bit Latin-1 bodies, binary parts) come back as U+FFFD
//! (checked against Dovecot 2.4.5). Export therefore reads the Maildir files
//! (read-only, at the paths `mailboxPath` gives) and uses the API for the
//! rest.

use std::path::PathBuf;
use std::time::Duration;

use base64::Engine;
use serde_json::{Value, json};

use crate::config::AppConfig;

/// doveadm's exit code for an unknown user (EX_NOUSER).
const EX_NOUSER: i64 = 67;

#[derive(Debug, PartialEq)]
pub enum DoveadmError {
    /// The mail server does not know the user.
    NoUser,
    /// The API could not be reached or refused the key.
    Unavailable(String),
    /// A command failed.
    Failed(String),
}

impl std::fmt::Display for DoveadmError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DoveadmError::NoUser => write!(f, "no such user on the mail server"),
            DoveadmError::Unavailable(e) => write!(f, "doveadm API unavailable: {e}"),
            DoveadmError::Failed(e) => write!(f, "doveadm command failed: {e}"),
        }
    }
}

#[derive(Clone)]
enum Key {
    Inline(String),
    File(PathBuf),
}

/// A client of the doveadm HTTP API (DOVEADM_API_URL with a key).
#[derive(Clone)]
pub struct Doveadm {
    url: String,
    key: Key,
    http: reqwest::Client,
}

/// One of the user's folders.
#[derive(Debug, Clone, PartialEq)]
pub struct Mailbox {
    /// The name in UTF-8, `/` between levels (the stack's separator).
    pub name: String,
    /// Its Maildir on the mail server's disk.
    pub path: PathBuf,
}

/// A Sieve script of the user's.
#[derive(Debug, Clone, PartialEq)]
pub struct SieveScript {
    pub name: String,
    pub active: bool,
    pub script: String,
}

impl Doveadm {
    /// The API, when DOVEADM_API_URL and a key (DOVEADM_API_KEY_FILE or
    /// DOVEADM_API_KEY) are set.
    pub fn from_config(config: &AppConfig) -> Option<Self> {
        let url = config.doveadm_api_url.clone().filter(|u| !u.trim().is_empty())?;
        let key = match (&config.doveadm_api_key, &config.doveadm_api_key_file) {
            (Some(k), _) if !k.trim().is_empty() => Key::Inline(k.trim().to_string()),
            (_, Some(f)) if !f.trim().is_empty() => Key::File(PathBuf::from(f.trim())),
            _ => return None,
        };
        Some(Self::new(url, key))
    }

    #[cfg(test)]
    pub fn with_key(url: &str, key: &str) -> Self {
        Self::new(url.to_string(), Key::Inline(key.to_string()))
    }

    fn new(url: String, key: Key) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            // Expunging a large mailbox takes a while; nothing here streams.
            .timeout(Duration::from_secs(600))
            .build()
            .expect("HTTP client");
        Self { url, key, http }
    }

    /// The key, read from its file on every call: the stack writes it at
    /// Dovecot's first start, which may come after Rave's.
    async fn key(&self) -> Result<String, DoveadmError> {
        match &self.key {
            Key::Inline(k) => Ok(k.clone()),
            Key::File(path) => {
                let k = tokio::fs::read_to_string(path)
                    .await
                    .map_err(|e| DoveadmError::Unavailable(format!("cannot read the key {}: {e}", path.display())))?;
                let k = k.trim().to_string();
                if k.is_empty() {
                    return Err(DoveadmError::Unavailable(format!("the key file {} is empty", path.display())));
                }
                Ok(k)
            }
        }
    }

    /// Run commands in one request; one result per command, in order.
    async fn batch(&self, commands: Vec<(&str, Value)>) -> Result<Vec<Result<Value, DoveadmError>>, DoveadmError> {
        let auth = format!("X-Dovecot-API {}", base64::engine::general_purpose::STANDARD.encode(self.key().await?));
        let body: Vec<Value> =
            commands.iter().enumerate().map(|(i, (cmd, params))| json!([cmd, params, format!("c{i}")])).collect();
        let resp = self
            .http
            .post(&self.url)
            .header(reqwest::header::AUTHORIZATION, auth)
            .json(&body)
            .send()
            .await
            .map_err(|e| DoveadmError::Unavailable(e.to_string()))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(DoveadmError::Unavailable(format!("HTTP {status}")));
        }
        let answers: Vec<Value> = resp.json().await.map_err(|e| DoveadmError::Failed(format!("unreadable answer: {e}")))?;
        if answers.len() != commands.len() {
            return Err(DoveadmError::Failed(format!("{} answers to {} commands", answers.len(), commands.len())));
        }
        Ok(answers
            .into_iter()
            .map(|a| match (a.get(0).and_then(Value::as_str), a.get(1)) {
                (Some("doveadmResponse"), Some(data)) => Ok(data.clone()),
                (Some("error"), Some(e)) if e.get("exitCode").and_then(Value::as_i64) == Some(EX_NOUSER) => {
                    Err(DoveadmError::NoUser)
                }
                (_, e) => Err(DoveadmError::Failed(e.map(Value::to_string).unwrap_or_default())),
            })
            .collect())
    }

    async fn call(&self, cmd: &str, params: Value) -> Result<Value, DoveadmError> {
        self.batch(vec![(cmd, params)]).await?.pop().expect("one answer")
    }

    /// The user's folders and their Maildirs, INBOX first.
    pub async fn mailboxes(&self, user: &str) -> Result<Vec<Mailbox>, DoveadmError> {
        let mut names = strings(&self.call("mailboxList", json!({ "user": user })).await?, "mailbox");
        names.sort_by_key(|n| (n != "INBOX", n.clone()));
        names.dedup();
        if names.is_empty() {
            return Ok(Vec::new());
        }
        let commands = names.iter().map(|n| ("mailboxPath", json!({ "user": user, "mailbox": n }))).collect();
        let paths = self.batch(commands).await?;
        names
            .into_iter()
            .zip(paths)
            .map(|(name, path)| {
                let path = strings(&path?, "path").pop().ok_or_else(|| DoveadmError::Failed(format!("no path for {name}")))?;
                Ok(Mailbox { name, path: PathBuf::from(path) })
            })
            .collect()
    }

    /// Messages in all of the user's folders.
    pub async fn message_count(&self, user: &str) -> Result<u64, DoveadmError> {
        let status = self.call("mailboxStatus", json!({ "user": user, "field": ["messages"], "mailboxMask": ["*"] })).await?;
        Ok(strings(&status, "messages").iter().filter_map(|n| n.parse::<u64>().ok()).sum())
    }

    /// The user's Sieve scripts (their filters).
    pub async fn sieve_scripts(&self, user: &str) -> Result<Vec<SieveScript>, DoveadmError> {
        let listed = self.call("sieveList", json!({ "user": user })).await?;
        let entries: Vec<(String, bool)> = listed
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let name = e.get("script")?.as_str()?.to_string();
                Some((name, e.get("active").and_then(Value::as_str).is_some_and(|a| a.eq_ignore_ascii_case("active"))))
            })
            .collect();
        if entries.is_empty() {
            return Ok(Vec::new());
        }
        let commands =
            entries.iter().map(|(n, _)| ("sieveGet", json!({ "user": user, "scriptname": n }))).collect();
        let scripts = self.batch(commands).await?;
        entries
            .into_iter()
            .zip(scripts)
            .map(|((name, active), s)| {
                let script = strings(&s?, "sieve script").pop().unwrap_or_default();
                Ok(SieveScript { name, active, script })
            })
            .collect()
    }

    /// Remove all of the user's mail: every message, every folder but INBOX
    /// (which cannot be), and their Sieve scripts. What stays in their home
    /// is an empty INBOX's index files and the folder list's log; the
    /// command line (`rave-stack purge`) removes the home itself. Ends with
    /// a count, so a purge that left a message is an error, not a success.
    /// `NoUser` when the mail server does not know them (purged already).
    pub async fn purge_mail(&self, user: &str) -> Result<(), DoveadmError> {
        let mailboxes = strings(&self.call("mailboxList", json!({ "user": user })).await?, "mailbox");
        self.call("expunge", json!({ "user": user, "query": ["mailbox", "*", "all"] })).await?;

        // Deepest first, each on its own: a folder's children go with it
        // (recursive), and one that is already gone fails alone.
        let mut folders: Vec<String> = mailboxes.into_iter().filter(|n| n != "INBOX").collect();
        folders.sort_by_key(|n| std::cmp::Reverse(n.matches('/').count()));
        if !folders.is_empty() {
            let commands = folders
                .iter()
                .map(|n| ("mailboxDelete", json!({ "user": user, "recursive": true, "unsafe": true, "mailbox": [n] })))
                .collect();
            for (name, r) in folders.iter().zip(self.batch(commands).await?) {
                if let Err(e) = r {
                    tracing::debug!(error = %e, folder = %name, "Purge: folder not deleted (maybe gone with its parent)");
                }
            }
        }

        let scripts = self.sieve_scripts(user).await?;
        if !scripts.is_empty() {
            let _ = self.call("sieveDeactivate", json!({ "user": user })).await;
            let names: Vec<&str> = scripts.iter().map(|s| s.name.as_str()).collect();
            self.call("sieveDelete", json!({ "user": user, "ignoreActive": true, "scriptname": names })).await?;
        }

        match self.message_count(user).await? {
            0 => Ok(()),
            n => Err(DoveadmError::Failed(format!("{n} message(s) left after the purge"))),
        }
    }
}

/// The string values of `field` in a response's list of objects (doveadm
/// gives every value as a string).
fn strings(data: &Value, field: &str) -> Vec<String> {
    data.as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| o.get(field).and_then(Value::as_str).map(str::to_string))
        .collect()
}

/// A stand-in for Dovecot's doveadm HTTP API in tests: users with folders
/// (Maildirs under a directory) and Sieve scripts, answering the commands
/// above as Dovecot 2.4.5 does.
#[cfg(test)]
pub mod mock {
    use std::collections::BTreeMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use axum::Json;
    use axum::extract::State;
    use axum::http::{HeaderMap, StatusCode};
    use axum::response::{IntoResponse, Response};
    use serde_json::{Value, json};

    pub const KEY: &str = "test-doveadm-key";

    #[derive(Default)]
    pub struct MockUser {
        /// Folder name → its Maildir.
        pub folders: BTreeMap<String, PathBuf>,
        /// Script name → (active, text).
        pub sieve: BTreeMap<String, (bool, String)>,
    }

    #[derive(Default)]
    pub struct MockState {
        pub users: BTreeMap<String, MockUser>,
        /// Every command run, in order.
        pub commands: Vec<String>,
    }

    pub type Shared = Arc<Mutex<MockState>>;

    /// A Maildir at `root/<dir>` with `messages` as (file name, bytes) in cur/.
    pub fn maildir(root: &Path, dir: &str, messages: &[(&str, &[u8])]) -> PathBuf {
        let path = root.join(dir);
        for sub in ["cur", "new", "tmp"] {
            std::fs::create_dir_all(path.join(sub)).unwrap();
        }
        for (name, bytes) in messages {
            std::fs::write(path.join("cur").join(name), bytes).unwrap();
        }
        path
    }

    fn count(dir: &Path) -> usize {
        ["cur", "new"].iter().map(|s| std::fs::read_dir(dir.join(s)).map(|d| d.count()).unwrap_or(0)).sum()
    }

    async fn handle(State(state): State<Shared>, headers: HeaderMap, Json(cmds): Json<Vec<Value>>) -> Response {
        let expected = format!("X-Dovecot-API {}", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, KEY));
        if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(expected.as_str()) {
            return StatusCode::UNAUTHORIZED.into_response();
        }
        let mut st = state.lock().unwrap();
        let mut out = Vec::new();
        for c in cmds {
            let (cmd, p, tag) = (c[0].as_str().unwrap().to_string(), c[1].clone(), c[2].clone());
            st.commands.push(cmd.clone());
            let user_name = p["user"].as_str().unwrap_or_default().to_string();
            let Some(user) = st.users.get_mut(&user_name) else {
                out.push(json!(["error", {"type": "exitCode", "exitCode": 67}, tag]));
                continue;
            };
            let data = match cmd.as_str() {
                "mailboxList" => {
                    // INBOX always exists; listed last, as Dovecot does.
                    let mut v: Vec<Value> =
                        user.folders.keys().filter(|n| *n != "INBOX").map(|n| json!({ "mailbox": n })).collect();
                    v.push(json!({ "mailbox": "INBOX" }));
                    json!(v)
                }
                "mailboxPath" => match user.folders.get(p["mailbox"].as_str().unwrap_or_default()) {
                    Some(path) => json!([{ "path": path.to_string_lossy() }]),
                    None => {
                        out.push(json!(["error", {"type": "exitCode", "exitCode": 68}, tag]));
                        continue;
                    }
                },
                "mailboxStatus" => json!(
                    user.folders.iter().map(|(n, d)| json!({ "mailbox": n, "messages": count(d).to_string() })).collect::<Vec<_>>()
                ),
                "sieveList" => json!(
                    user.sieve
                        .iter()
                        .map(|(n, (a, _))| json!({ "script": n, "active": if *a { "ACTIVE" } else { "" } }))
                        .collect::<Vec<_>>()
                ),
                "sieveGet" => {
                    let s = user.sieve.get(p["scriptname"].as_str().unwrap_or_default()).map(|s| s.1.clone());
                    json!([{ "sieve script": s.unwrap_or_default() }])
                }
                "expunge" => {
                    for d in user.folders.values() {
                        for s in ["cur", "new"] {
                            for e in std::fs::read_dir(d.join(s)).into_iter().flatten().flatten() {
                                let _ = std::fs::remove_file(e.path());
                            }
                        }
                    }
                    json!([])
                }
                "mailboxDelete" => {
                    let name = p["mailbox"][0].as_str().unwrap_or_default().to_string();
                    let gone: Vec<String> =
                        user.folders.keys().filter(|n| **n == name || n.starts_with(&format!("{name}/"))).cloned().collect();
                    if gone.is_empty() {
                        out.push(json!(["error", {"type": "exitCode", "exitCode": 68}, tag]));
                        continue;
                    }
                    for n in gone {
                        if let Some(d) = user.folders.remove(&n) {
                            let _ = std::fs::remove_dir_all(d);
                        }
                    }
                    json!([])
                }
                "sieveDeactivate" => {
                    user.sieve.values_mut().for_each(|s| s.0 = false);
                    json!([])
                }
                "sieveDelete" => {
                    for n in p["scriptname"].as_array().into_iter().flatten() {
                        user.sieve.remove(n.as_str().unwrap_or_default());
                    }
                    json!([])
                }
                _ => {
                    out.push(json!(["error", {"type": "unknownCommand"}, tag]));
                    continue;
                }
            };
            out.push(json!(["doveadmResponse", data, tag]));
        }
        Json(out).into_response()
    }

    /// Serve the mock on a free local port; the URL and its state.
    pub async fn serve(state: MockState) -> (String, Shared) {
        let shared: Shared = Arc::new(Mutex::new(state));
        let app = axum::Router::new().route("/doveadm/v1", axum::routing::post(handle)).with_state(shared.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}/doveadm/v1"), shared)
    }
}

#[cfg(test)]
mod tests {
    use super::mock::*;
    use super::*;

    async fn anna() -> (tempfile::TempDir, String, Shared) {
        let tmp = tempfile::tempdir().unwrap();
        let mut user = MockUser::default();
        user.folders.insert("INBOX".into(), maildir(tmp.path(), "Maildir", &[("1.a:2,S", b"Subject: a\n\nx\n")]));
        user.folders.insert("Köp".into(), maildir(tmp.path(), "Maildir/.K&APY-p", &[("2.b:2,", b"Subject: b\n\ny\n")]));
        user.folders.insert("Archive/2024".into(), maildir(tmp.path(), "Maildir/.Archive.2024", &[]));
        user.sieve.insert("active".into(), (true, "keep;\n".into()));
        let mut state = MockState::default();
        state.users.insert("anna@example.com".into(), user);
        let (url, shared) = serve(state).await;
        (tmp, url, shared)
    }

    #[tokio::test]
    async fn lists_folders_with_paths_inbox_first() {
        let (tmp, url, _) = anna().await;
        let api = Doveadm::with_key(&url, KEY);
        let boxes = api.mailboxes("anna@example.com").await.unwrap();
        assert_eq!(boxes.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["INBOX", "Archive/2024", "Köp"]);
        assert_eq!(boxes[2].path, tmp.path().join("Maildir/.K&APY-p"));
        assert_eq!(api.message_count("anna@example.com").await.unwrap(), 2);
        let sieve = api.sieve_scripts("anna@example.com").await.unwrap();
        assert_eq!(sieve, [SieveScript { name: "active".into(), active: true, script: "keep;\n".into() }]);
    }

    #[tokio::test]
    async fn unknown_user_and_wrong_key() {
        let (_tmp, url, _) = anna().await;
        assert_eq!(Doveadm::with_key(&url, KEY).mailboxes("nobody@example.com").await, Err(DoveadmError::NoUser));
        assert!(matches!(
            Doveadm::with_key(&url, "wrong").mailboxes("anna@example.com").await,
            Err(DoveadmError::Unavailable(_))
        ));
    }

    #[tokio::test]
    async fn purge_removes_messages_folders_and_scripts() {
        let (tmp, url, state) = anna().await;
        let api = Doveadm::with_key(&url, KEY);
        api.purge_mail("anna@example.com").await.unwrap();
        assert_eq!(api.message_count("anna@example.com").await.unwrap(), 0);
        {
            let st = state.lock().unwrap();
            let user = &st.users["anna@example.com"];
            assert_eq!(user.folders.keys().collect::<Vec<_>>(), ["INBOX"]);
            assert!(user.sieve.is_empty());
        }
        assert!(!tmp.path().join("Maildir/.K&APY-p").exists());
        // Again: nothing to do, still fine.
        api.purge_mail("anna@example.com").await.unwrap();
        assert_eq!(api.purge_mail("nobody@example.com").await, Err(DoveadmError::NoUser));
    }

    #[tokio::test]
    async fn key_from_a_file_read_on_use() {
        let (_tmp, url, _) = anna().await;
        let dir = tempfile::tempdir().unwrap();
        let key_file = dir.path().join("doveadm-api.key");
        let config: AppConfig = figment::Figment::new()
            .merge(("doveadm_api_url", url.as_str()))
            .merge(("doveadm_api_key_file", key_file.to_str().unwrap()))
            .extract()
            .unwrap();
        let api = Doveadm::from_config(&config).unwrap();
        assert!(matches!(api.mailboxes("anna@example.com").await, Err(DoveadmError::Unavailable(_))));
        std::fs::write(&key_file, format!("{KEY}\n")).unwrap();
        assert_eq!(api.mailboxes("anna@example.com").await.unwrap().len(), 3);
        let none: AppConfig = figment::Figment::new().merge(("doveadm_api_url", url.as_str())).extract().unwrap();
        assert!(Doveadm::from_config(&none).is_none(), "no key, no API");
    }
}
