//! Background fetching: one task per (user, account, remote folder).
//!
//! Each task logs in, fetches what is new, then IDLEs in the folder for up
//! to 5 minutes (the poll that catches what IDLE missed, and the only check
//! on servers without IDLE) and fetches again. A dropped connection is
//! reconnected with backoff (5 s doubling to 10 min; a rejected login waits
//! 30 minutes so the other server does not lock the account).
//!
//! A supervisor checks every minute that the tasks of every user with
//! accounts are running with the current settings, and starts the daily
//! cleanup of accounts that have one. Users with accounts are found once at
//! startup (one look at each database) and added when they save an account.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::Notify;
use tokio::task::JoinHandle;

use super::cycle;
use super::deliver::Role;
use super::{codes, FetchError, FetchService};
use crate::db;

/// How long a task IDLEs before checking anyway.
pub const POLL: Duration = Duration::from_secs(5 * 60);
const TICK: Duration = Duration::from_secs(60);
const MAX_BACKOFF: Duration = Duration::from_secs(600);
const AUTH_RETRY: Duration = Duration::from_secs(30 * 60);
/// Daily, the first a day after the setting was saved (time to preview).
const CLEANUP_EVERY: i64 = 24 * 3600;

struct AccountTasks {
    /// The account's `updated_at` the tasks were started with.
    version: i64,
    handles: Vec<JoinHandle<()>>,
}

#[derive(Default)]
pub struct Workers {
    users: Mutex<HashSet<String>>,
    tasks: Mutex<HashMap<(String, i64), AccountTasks>>,
    cleaning: Mutex<HashSet<(String, i64)>>,
    backfilling: Mutex<HashSet<(String, i64)>>,
}

/// Find the users with accounts and start the supervisor.
pub async fn start(svc: Arc<FetchService>, data_dir: &str) {
    for user in db::pool::users_with_db(data_dir) {
        if db::pool::with_user_db(&svc.db, &user, |c| Ok(db::fetch_accounts::has_enabled(c))).await.unwrap_or(false) {
            svc.workers.users.lock().unwrap().insert(user);
        }
    }
    tracing::info!(users = svc.workers.users.lock().unwrap().len(), "Other accounts: fetching started");
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(TICK);
        loop {
            interval.tick().await;
            svc.supervise().await;
        }
    });
}

impl FetchService {
    /// The user's accounts changed: bring their tasks in line now.
    pub async fn accounts_changed(self: &Arc<Self>, user_hash: &str) {
        self.workers.users.lock().unwrap().insert(user_hash.to_string());
        self.supervise_user(user_hash).await;
    }

    async fn supervise(self: &Arc<Self>) {
        let users: Vec<String> = self.workers.users.lock().unwrap().iter().cloned().collect();
        for user in users {
            self.supervise_user(&user).await;
            self.report_spam_changes(&user).await;
        }
    }

    /// Stop fetching for a user (see `crate::users::shutdown`): their tasks
    /// are aborted and returned, to wait for them. The supervisor leaves the
    /// user alone until they save an account again.
    pub fn stop_user(&self, user_hash: &str) -> Vec<JoinHandle<()>> {
        self.workers.users.lock().unwrap().remove(user_hash);
        let mut handles = Vec::new();
        self.workers.tasks.lock().unwrap().retain(|(u, _), t| {
            if u != user_hash {
                return true;
            }
            t.handles.iter().for_each(JoinHandle::abort);
            handles.append(&mut t.handles);
            false
        });
        self.forget_session(user_hash);
        self.account_locks.lock().unwrap().retain(|(u, _), _| u != user_hash);
        self.tokens.forget_user(user_hash);
        handles
    }

    /// Whether a fetch task runs for the user.
    #[cfg(test)]
    pub fn has_tasks(&self, user_hash: &str) -> bool {
        self.workers.tasks.lock().unwrap().keys().any(|(u, _)| u == user_hash)
    }

    async fn supervise_user(self: &Arc<Self>, user_hash: &str) {
        if self.db.gate().is_closed(user_hash) {
            self.stop_user(user_hash);
            return;
        }
        let accounts = match db::pool::with_user_db(&self.db, user_hash, db::fetch_accounts::list_accounts).await {
            Ok(a) => a,
            Err(e) => {
                tracing::warn!(error = %e, "Other accounts: could not read the accounts");
                return;
            }
        };
        let enabled: Vec<_> = accounts.into_iter().filter(|a| a.enabled).collect();
        let wanted: HashMap<i64, i64> = enabled.iter().map(|a| (a.id, a.updated_at)).collect();
        {
            let mut tasks = self.workers.tasks.lock().unwrap();
            tasks.retain(|(u, id), t| {
                let keep = u != user_hash || wanted.get(id) == Some(&t.version) && t.handles.iter().all(|h| !h.is_finished());
                if !keep {
                    t.handles.iter().for_each(JoinHandle::abort);
                }
                keep
            });
        }
        if enabled.is_empty() {
            self.workers.users.lock().unwrap().remove(user_hash);
            return;
        }
        for account in &enabled {
            let key = (user_hash.to_string(), account.id);
            if !self.workers.tasks.lock().unwrap().contains_key(&key) {
                let wake = Arc::new(Notify::new());
                let mut roles = vec![Role::Inbox];
                if account.fetch_spam {
                    roles.push(Role::Spam);
                }
                let handles = roles
                    .into_iter()
                    .map(|role| {
                        let svc = Arc::clone(self);
                        let (user, id, wake) = (user_hash.to_string(), account.id, Arc::clone(&wake));
                        tokio::spawn(async move { svc.folder_task(user, id, role, wake).await })
                    })
                    .collect();
                self.workers.tasks.lock().unwrap().insert(key, AccountTasks { version: account.updated_at, handles });
            }
            if account.backfill_days.is_some() {
                self.spawn_backfill(user_hash, account.id);
            }
            if let Some(days) = account.cleanup_days
                && super::now() - account.last_cleanup_at.unwrap_or(0).max(account.updated_at) >= CLEANUP_EVERY
            {
                self.spawn_cleanup(user_hash, account.id, days);
            }
        }
    }

    /// Existing mail was asked for: fetch the whole account once (which then
    /// clears the request). Retried by the supervisor until it succeeds.
    fn spawn_backfill(self: &Arc<Self>, user_hash: &str, id: i64) {
        let key = (user_hash.to_string(), id);
        if !self.workers.backfilling.lock().unwrap().insert(key.clone()) {
            return;
        }
        let svc = Arc::clone(self);
        tokio::spawn(async move {
            if let Err(e) = svc.fetch_now(&key.0, id).await {
                tracing::warn!(account = id, error = %e, "Other accounts: fetching existing mail failed");
            }
            svc.workers.backfilling.lock().unwrap().remove(&key);
        });
    }

    fn spawn_cleanup(self: &Arc<Self>, user_hash: &str, id: i64, days: u32) {
        let key = (user_hash.to_string(), id);
        if !self.workers.cleaning.lock().unwrap().insert(key.clone()) {
            return;
        }
        let svc = Arc::clone(self);
        tokio::spawn(async move {
            if let Err(e) = svc.cleanup_now(&key.0, id, days, true).await {
                tracing::warn!(account = id, error = %e, "Other accounts: daily cleanup failed");
                // Try again in a day, not every minute.
                let at = super::now();
                let _ = db::pool::with_user_db(&svc.db, &key.0, move |c| db::fetch_accounts::set_cleanup_result(c, id, at, 0)).await;
            }
            svc.workers.cleaning.lock().unwrap().remove(&key);
        });
    }

    /// Keep one remote folder of an account fetched.
    async fn folder_task(self: Arc<Self>, user: String, id: i64, role: Role, wake: Arc<Notify>) {
        let mut backoff = Duration::from_secs(5);
        loop {
            // Started just as the user was shut down: let it go.
            if self.db.gate().is_closed(&user) {
                return;
            }
            let wait = match self.watch_folder(&user, id, role, &wake).await {
                Ok(()) => return,
                Err(e) if e.is_auth() => AUTH_RETRY,
                Err(e) if e.code == codes::NEEDS_LOGIN => POLL,
                Err(_) => backoff,
            };
            backoff = (backoff * 2).min(MAX_BACKOFF);
            tokio::select! {
                _ = tokio::time::sleep(wait) => {}
                _ = wake.notified() => {}
            }
        }
    }

    /// Connect and fetch until something fails. `Ok` when the account is
    /// gone or no longer has this folder.
    async fn watch_folder(&self, user: &str, id: i64, role: Role, wake: &Notify) -> Result<(), FetchError> {
        let account = match self.load(user, id).await {
            Ok(a) if a.enabled => a,
            _ => return Ok(()),
        };
        let fail = |e: FetchError| async move {
            tracing::warn!(account = id, role = role.as_str(), error = %e, "Other accounts: fetch failed");
            self.record(user, id, Err(e.clone())).await;
            e
        };
        let login = match self.login_for(user, &account).await {
            Ok(l) => l,
            Err(e) => return Err(fail(e).await),
        };
        let mut session = match self.connector.connect(&login).await {
            Ok(s) => s,
            Err(e) => return Err(fail(e).await),
        };
        let folders = match session.list_folders().await {
            Ok(f) => f,
            Err(e) => return Err(fail(e).await),
        };
        let Some(name) = cycle::folder_for(&folders, role) else {
            session.logout().await;
            return Ok(());
        };
        loop {
            if self.db.gate().is_closed(user) {
                session.logout().await;
                return Ok(());
            }
            let result = {
                let lock = self.account_lock(user, id);
                let _one = lock.lock().await;
                let mut account = self.load(user, id).await?;
                // Existing mail (backfill) is fetched by a run of the whole
                // account (`accounts_changed`), which then clears the request.
                account.backfill_days = None;
                cycle::fetch_folder(self, user, &account, session.as_mut(), role, &name).await
            };
            match result {
                Ok(report) => {
                    if report.fetched > 0 {
                        tracing::info!(account = id, role = role.as_str(), fetched = report.fetched, "Other accounts: fetched");
                    }
                    self.record(user, id, Ok(())).await;
                }
                Err(e) => {
                    session.logout().await;
                    return Err(fail(e).await);
                }
            }
            if let Err(e) = session.idle(POLL, wake).await {
                return Err(fail(e).await);
            }
        }
    }
}
