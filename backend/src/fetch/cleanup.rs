//! Cleanup at the source: move mail older than N days to the other
//! account's trash, but only mail that is known to have reached this server.
//!
//! - Where: the account's "All Mail" when the server marks one with the
//!   `\All` special use (Gmail), else INBOX and the `\Sent` folder.
//! - What goes: a message older than N days whose Message-ID (or hash) is in
//!   the ledger (fetched by Rave, whatever the user did with it here since),
//!   or whose Message-ID the mailbox here has (Rave's cache, else a search on
//!   the server). Everything else stays and is listed as "kept: not on this
//!   server" (e.g. mail sent from the other account's web mail).
//! - How: UID MOVE to the folder marked `\Trash`; only when the account has
//!   no trash folder are the messages deleted and expunged.
//! - At most `MAX_PER_RUN` messages per run; the rest go next time.
//!
//! Gmail: IMAP folders are labels. Deleting a message from INBOX (or any
//! label folder) with `\Deleted` + EXPUNGE only removes that label; the
//! message stays in "[Gmail]/All Mail". Moving it from All Mail to the
//! `\Trash` folder ("[Gmail]/Trash", localised as e.g. "[Gmail]/Papperskorgen")
//! removes every label, and Gmail deletes it for good after 30 days. All
//! Mail holds neither Spam nor Trash, so those are not touched; it does hold
//! sent mail, which is why INBOX + Sent are only used on other servers.

use std::collections::HashSet;

use chrono::Duration as ChronoDuration;
use serde::Serialize;

use super::cycle::exists_locally;
use super::remote::{message_key, RemoteFolder, RemoteSession};
use super::{codes, now, FetchError, FetchService};
use crate::db;
use crate::db::fetch_accounts::FetchAccount;

/// The most messages moved in one run.
pub const MAX_PER_RUN: usize = 2000;
/// Kept messages listed in a preview.
const MAX_LISTED: usize = 50;
const META_CHUNK: usize = 200;

/// A kept message, as listed in the preview.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KeptMessage {
    pub folder: String,
    pub date: String,
    pub from: String,
    pub subject: String,
}

/// What cleanup would do (or did).
#[derive(Debug, Default, Clone, Serialize, PartialEq)]
pub struct Plan {
    /// Where the messages go; `None`: deleted (no trash folder).
    pub trash: Option<String>,
    /// The folders looked at.
    pub folders: Vec<String>,
    /// To move because Rave fetched them.
    pub by_ledger: u32,
    /// To move because the mailbox here has them.
    pub by_local: u32,
    /// Older than N days but not known here: left alone.
    pub kept: u32,
    /// Some of the kept ones.
    pub kept_examples: Vec<KeptMessage>,
    /// More than `MAX_PER_RUN` would go; the rest are left for the next run.
    pub capped: bool,
    /// Moved (after a run).
    pub moved: u32,
    #[serde(skip)]
    pub selected: Vec<(String, Vec<u32>)>,
}

/// The folders cleanup looks at, and the trash: (sources, trash).
pub fn cleanup_folders(folders: &[RemoteFolder]) -> (Vec<String>, Option<String>) {
    let selectable = || folders.iter().filter(|f| !f.has("\\Noselect"));
    let trash = selectable().find(|f| f.has("\\Trash")).map(|f| f.name.clone());
    if let Some(all) = selectable().find(|f| f.has("\\All")) {
        return (vec![all.name.clone()], trash);
    }
    let mut sources = vec![
        selectable()
            .find(|f| f.name.eq_ignore_ascii_case("INBOX"))
            .map(|f| f.name.clone())
            .unwrap_or_else(|| "INBOX".into()),
    ];
    if let Some(sent) = selectable().find(|f| f.has("\\Sent")) {
        sources.push(sent.name.clone());
    }
    (sources, trash)
}

/// Work out what cleanup would move. The folders end up unselected.
pub async fn plan(
    svc: &FetchService,
    user_hash: &str,
    account: &FetchAccount,
    days: u32,
    session: &mut dyn RemoteSession,
) -> Result<Plan, FetchError> {
    let folders = session.list_folders().await?;
    let (sources, trash) = cleanup_folders(&folders);
    let before = chrono::Utc::now().date_naive() - ChronoDuration::days(days as i64);
    let creds = svc.local_login(user_hash);
    let mut p = Plan { trash, folders: sources.clone(), ..Plan::default() };
    let mut searches = 0usize;
    let mut total = 0usize;
    'folders: for folder in &sources {
        if p.trash.as_deref() == Some(folder.as_str()) {
            continue;
        }
        session.select(folder).await?;
        let uids = session.uids_before(before).await?;
        let mut chosen = Vec::new();
        for chunk in uids.chunks(META_CHUNK) {
            let metas = session.fetch_meta(chunk).await?;
            let keys: Vec<String> = metas.iter().map(message_key).collect();
            let id = account.id;
            let in_ledger = {
                let keys = keys.clone();
                db::pool::with_user_db(&svc.db, user_hash, move |c| db::fetch_accounts::ledger_known(c, id, &keys))
                    .await
                    .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?
            };
            let ask: Vec<String> = metas
                .iter()
                .zip(&keys)
                .filter(|(m, k)| m.message_id.is_some() && !in_ledger.contains(*k))
                .map(|(_, k)| k.clone())
                .collect();
            let here: HashSet<String> = exists_locally(svc, user_hash, creds.as_ref(), &ask, &mut searches).await?;
            for (m, k) in metas.iter().zip(&keys) {
                let go = if in_ledger.contains(k) {
                    p.by_ledger += 1;
                    true
                } else if here.contains(k) {
                    p.by_local += 1;
                    true
                } else {
                    p.kept += 1;
                    if p.kept_examples.len() < MAX_LISTED {
                        p.kept_examples.push(KeptMessage {
                            folder: folder.clone(),
                            date: m.date.clone(),
                            from: m.from.clone(),
                            subject: m.subject.clone(),
                        });
                    }
                    false
                };
                if go {
                    chosen.push(m.uid);
                    total += 1;
                    if total >= MAX_PER_RUN {
                        p.capped = true;
                        p.selected.push((folder.clone(), chosen));
                        break 'folders;
                    }
                }
            }
        }
        p.selected.push((folder.clone(), chosen));
    }
    Ok(p)
}

/// Plan and carry out a cleanup, recording the result.
pub async fn run(
    svc: &FetchService,
    user_hash: &str,
    account: &FetchAccount,
    days: u32,
    session: &mut dyn RemoteSession,
) -> Result<Plan, FetchError> {
    let mut p = plan(svc, user_hash, account, days, session).await?;
    for (folder, uids) in &p.selected {
        if uids.is_empty() {
            continue;
        }
        session.select(folder).await?;
        for chunk in uids.chunks(500) {
            match &p.trash {
                Some(trash) => session.move_to(chunk, trash).await?,
                None => session.delete(chunk).await?,
            }
            p.moved += chunk.len() as u32;
        }
    }
    tracing::info!(
        account = account.id,
        moved = p.moved,
        kept = p.kept,
        capped = p.capped,
        to_trash = p.trash.is_some(),
        "Other accounts: cleaned up at the source"
    );
    let (id, at, moved) = (account.id, now(), p.moved);
    let _ = db::pool::with_user_db(&svc.db, user_hash, move |c| db::fetch_accounts::set_cleanup_result(c, id, at, moved)).await;
    Ok(p)
}

impl FetchService {
    /// Preview (`execute` false) or run a cleanup of one account now.
    pub async fn cleanup_now(&self, user_hash: &str, id: i64, days: u32, execute: bool) -> Result<Plan, FetchError> {
        let lock = self.account_lock(user_hash, id);
        let _one = lock.lock().await;
        let account = self.load(user_hash, id).await?;
        let login = self.login_for(user_hash, &account).await?;
        let mut session = self.connector.connect(&login).await?;
        let result = if execute {
            run(self, user_hash, &account, days, session.as_mut()).await
        } else {
            plan(self, user_hash, &account, days, session.as_mut()).await
        };
        session.logout().await;
        result
    }
}
