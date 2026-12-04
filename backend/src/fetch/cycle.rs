//! One fetch of a remote folder: find what is new, skip what the ledger
//! already has, deliver the rest and remember where we got to.
//!
//! - The first time a folder is seen only its UIDNEXT is noted: mail that is
//!   already there is not fetched (unless the user asked for the last N days,
//!   see below), only what arrives from then on.
//! - Normally the new mail is everything above the last UID fetched.
//! - When UIDVALIDITY changed (the server renumbered the folder) the UIDs mean
//!   nothing any more: every message since the account was added (and at
//!   most two days before the last good fetch) is looked at again, and the
//!   ledger of Message-IDs keeps what was fetched before from coming twice.
//! - "Also fetch existing mail from the last N days" looks at those days
//!   once; messages the mailbox here already has (by Message-ID, in Rave's
//!   cache or else on the server) are recorded as `local` and not delivered.
//! - A failed delivery stops the run where it is, so the next run retries
//!   from that message; a message the server here refuses for good (5xx) is
//!   recorded as rejected and skipped.

use std::collections::HashSet;

use chrono::{Duration as ChronoDuration, NaiveDate, TimeZone, Utc};

use super::deliver::{Delivered, Role, Target};
use super::remote::{message_key, RemoteFolder, RemoteSession};
use super::{codes, now, FetchError, FetchService};
use crate::db;
use crate::db::fetch_accounts::{FetchAccount, FolderState, LedgerEntry};
use crate::imap::client::ImapCredentials;

/// Messages handled per run and folder; the rest come in the next run.
pub const MAX_PER_RUN: usize = 500;
const META_CHUNK: usize = 50;
/// Server-side Message-ID searches per run when Rave's cache is incomplete.
const MAX_LOCAL_SEARCHES: usize = 300;

/// What a fetch did.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct Report {
    /// Delivered here.
    pub fetched: u32,
    /// Already fetched before (ledger) or already here.
    pub skipped: u32,
    /// Refused for good by the server here.
    pub rejected: u32,
}

impl Report {
    fn add(&mut self, o: &Report) {
        self.fetched += o.fetched;
        self.skipped += o.skipped;
        self.rejected += o.rejected;
    }
}

/// The remote folder to fetch for a role: INBOX, or the spam folder
/// (`\Junk`, else one named Spam / Junk / Junk E-mail / Bulk Mail).
pub fn folder_for(folders: &[RemoteFolder], role: Role) -> Option<String> {
    match role {
        Role::Inbox => Some(
            folders
                .iter()
                .find(|f| f.name.eq_ignore_ascii_case("INBOX"))
                .map(|f| f.name.clone())
                .unwrap_or_else(|| "INBOX".into()),
        ),
        Role::Spam => folders
            .iter()
            .filter(|f| !f.has("\\Noselect"))
            .find(|f| f.has("\\Junk"))
            .or_else(|| {
                folders.iter().filter(|f| !f.has("\\Noselect")).find(|f| {
                    let leaf = f.name.rsplit(['/', '.']).next().unwrap_or(&f.name);
                    ["spam", "junk", "junk e-mail", "junk email", "bulk mail", "skräppost"]
                        .contains(&leaf.to_lowercase().as_str())
                })
            })
            .map(|f| f.name.clone()),
    }
}

fn day_of(ts: i64) -> NaiveDate {
    Utc.timestamp_opt(ts, 0).single().unwrap_or_else(Utc::now).date_naive()
}

/// Fetch every folder of an account over one connection.
pub async fn run_account(svc: &FetchService, user_hash: &str, account: &FetchAccount) -> Result<Report, FetchError> {
    let login = svc.login_for(user_hash, account).await?;
    let mut session = svc.connector.connect(&login).await?;
    let result = run_on_session(svc, user_hash, account, session.as_mut()).await;
    session.logout().await;
    result
}

pub async fn run_on_session(
    svc: &FetchService,
    user_hash: &str,
    account: &FetchAccount,
    session: &mut dyn RemoteSession,
) -> Result<Report, FetchError> {
    let folders = session.list_folders().await?;
    let mut report = Report::default();
    let mut roles = vec![Role::Inbox];
    if account.fetch_spam {
        roles.push(Role::Spam);
    }
    for role in roles {
        let Some(name) = folder_for(&folders, role) else {
            tracing::debug!(account = account.id, "Other accounts: no spam folder at the source");
            continue;
        };
        report.add(&fetch_folder(svc, user_hash, account, session, role, &name).await?);
    }
    if account.backfill_days.is_some() {
        let id = account.id;
        db::pool::with_user_db(&svc.db, user_hash, move |c| db::fetch_accounts::clear_backfill(c, id))
            .await
            .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?;
    }
    Ok(report)
}

/// Fetch one remote folder (`session` may have another selected).
pub async fn fetch_folder(
    svc: &FetchService,
    user_hash: &str,
    account: &FetchAccount,
    session: &mut dyn RemoteSession,
    role: Role,
    remote_name: &str,
) -> Result<Report, FetchError> {
    let dbm = &svc.db;
    let id = account.id;
    let selected = session
        .select(remote_name)
        .await
        .map_err(|e| if e.code == codes::PROTOCOL { FetchError::new(codes::FOLDER_MISSING, "A folder is missing at the source").with_detail(remote_name) } else { e })?;
    let state = {
        let role = role.as_str();
        db::pool::with_user_db(dbm, user_hash, move |c| db::fetch_accounts::get_folder_state(c, id, role))
            .await
            .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?
    };

    let backfill: Vec<u32> = match account.backfill_days {
        Some(days) if days > 0 => session.uids_since(day_of(now()) - ChronoDuration::days(days as i64)).await?,
        _ => Vec::new(),
    };
    let backfill_set: HashSet<u32> = backfill.iter().copied().collect();

    let (mut last_uid, mut candidates) = match &state {
        // First time: only what comes from now on.
        None => {
            let last = if selected.uid_next > 0 {
                selected.uid_next - 1
            } else {
                session.uids_after(0).await?.last().copied().unwrap_or(0)
            };
            (last, Vec::new())
        }
        Some(s) if s.uid_validity != selected.uid_validity => {
            tracing::info!(account = id, folder = remote_name, "Other accounts: UIDVALIDITY changed, matching by Message-ID");
            let from = account.created_at.max(account.last_ok_at.unwrap_or(0) - 2 * 86400);
            let uids = session.uids_since(day_of(from)).await?;
            // Saved before anything is delivered: never below these, so an
            // interrupted run does not start over from the folder's first message.
            let start = uids.first().map(|u| u - 1).unwrap_or(selected.uid_next.saturating_sub(1));
            (start, uids)
        }
        Some(s) => (s.last_uid, session.uids_after(s.last_uid).await?),
    };
    // Mail from before the account was added only comes with backfill.
    let not_before = if state.as_ref().is_some_and(|s| s.uid_validity != selected.uid_validity) { account.created_at } else { 0 };
    candidates.extend(backfill.iter().copied());
    candidates.sort_unstable();
    candidates.dedup();
    let capped = candidates.len() > MAX_PER_RUN;
    candidates.truncate(MAX_PER_RUN);

    let save_state = |last: u32| {
        let st = FolderState { remote_name: remote_name.to_string(), uid_validity: selected.uid_validity, last_uid: last };
        let role = role.as_str();
        async move {
            db::pool::with_user_db(dbm, user_hash, move |c| db::fetch_accounts::set_folder_state(c, id, role, &st))
                .await
                .map_err(|e| FetchError::new(codes::PROTOCOL, &e))
        }
    };
    save_state(last_uid).await?;

    let local_creds = svc.local_login(user_hash);
    let target = Target {
        user_hash,
        account_name: &account.name,
        apply_filters: account.apply_filters,
        local_login: &account.local_login,
        local_creds: local_creds.as_ref(),
    };
    let mut report = Report::default();
    let mut local_searches = 0usize;
    for chunk in candidates.chunks(META_CHUNK) {
        let metas = session.fetch_meta(chunk).await?;
        let keys: Vec<String> = metas.iter().map(message_key).collect();
        let known = {
            let keys = keys.clone();
            db::pool::with_user_db(dbm, user_hash, move |c| db::fetch_accounts::ledger_known(c, id, &keys))
                .await
                .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?
        };
        // Backfilled mail the mailbox here already has is not delivered again.
        let backfill_ids: Vec<String> = metas
            .iter()
            .zip(&keys)
            .filter(|(m, k)| backfill_set.contains(&m.uid) && !known.contains(*k) && m.message_id.is_some())
            .map(|(_, k)| k.clone())
            .collect();
        let here = exists_locally(svc, user_hash, local_creds.as_ref(), &backfill_ids, &mut local_searches).await?;

        for (meta, key) in metas.iter().zip(&keys) {
            let too_old = not_before > 0 && meta.internal_date.is_some_and(|d| d.timestamp() < not_before) && !backfill_set.contains(&meta.uid);
            let result = if known.contains(key) || too_old {
                report.skipped += 1;
                None
            } else if here.contains(key) {
                report.skipped += 1;
                Some("local".to_string())
            } else {
                let raw = session.fetch_raw(meta.uid).await?;
                match svc.deliver(&target, role, meta, &raw).await {
                    Ok(d) => {
                        if matches!(d, Delivered::Rejected(_)) {
                            tracing::warn!(account = id, uid = meta.uid, result = %d.ledger_result(), "Other accounts: message refused here");
                            report.rejected += 1;
                        } else {
                            report.fetched += 1;
                        }
                        Some(d.ledger_result())
                    }
                    Err(e) => {
                        // Retry from this message next time.
                        save_state(last_uid).await?;
                        return Err(e);
                    }
                }
            };
            if let Some(result) = result {
                let entry = LedgerEntry {
                    account_id: id,
                    remote_folder: remote_name.to_string(),
                    remote_uid: meta.uid,
                    uid_validity: selected.uid_validity,
                    message_key: key.clone(),
                    size: meta.size,
                    fetched_at: now(),
                    result,
                };
                record(svc, user_hash, entry).await?;
            }
            last_uid = last_uid.max(meta.uid);
        }
        // UIDs that vanished in the meantime are passed too.
        if let Some(&max) = chunk.iter().max() {
            last_uid = last_uid.max(max);
        }
        save_state(last_uid).await?;
    }
    if capped {
        tracing::info!(account = id, folder = remote_name, "Other accounts: more to fetch, continuing next run");
    }
    Ok(report)
}

async fn record(svc: &FetchService, user_hash: &str, entry: LedgerEntry) -> Result<(), FetchError> {
    db::pool::with_user_db(&svc.db, user_hash, move |c| db::fetch_accounts::ledger_insert(c, &entry))
        .await
        .map(|_| ())
        .map_err(|e| FetchError::new(codes::PROTOCOL, &e))
}

/// Which of these Message-IDs the mailbox here has: Rave's cache first (it
/// holds the headers of every folder once loaded), then, for folders whose
/// cache is still incomplete, a `SEARCH HEADER Message-ID` on the server
/// (at most `MAX_LOCAL_SEARCHES` per run; needs the user's login).
pub async fn exists_locally(
    svc: &FetchService,
    user_hash: &str,
    creds: Option<&ImapCredentials>,
    message_ids: &[String],
    searches: &mut usize,
) -> Result<HashSet<String>, FetchError> {
    if message_ids.is_empty() {
        return Ok(HashSet::new());
    }
    let (mut found, incomplete) = {
        let ids = message_ids.to_vec();
        db::pool::with_user_db(&svc.db, user_hash, move |c| {
            Ok((db::fetch_accounts::cached_message_ids(c, &ids)?, db::fetch_accounts::incompletely_cached_folders(c)?))
        })
        .await
        .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?
    };
    let Some(creds) = creds else { return Ok(found) };
    for id in message_ids.iter().filter(|id| !found.contains(*id)).cloned().collect::<Vec<_>>() {
        for folder in &incomplete {
            if *searches >= MAX_LOCAL_SEARCHES {
                return Ok(found);
            }
            *searches += 1;
            if svc.local_imap.find_uids_by_message_id(creds, folder, &id).await.is_ok_and(|u| !u.is_empty()) {
                found.insert(id.clone());
                break;
            }
        }
    }
    Ok(found)
}
