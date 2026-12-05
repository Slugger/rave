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
//!   from that message (also a full mailbox, and a recipient the LMTP server
//!   refuses: a setup error). A message the server here refuses for good
//!   (5xx after DATA) is recorded as rejected, and one over
//!   FETCH_MAX_MESSAGE_MB as too large: both stay at the source, are not
//!   tried again and are never cleaned up there.

use std::collections::HashSet;

use chrono::{Duration as ChronoDuration, NaiveDate, TimeZone, Utc};

use super::deliver::{Delivered, Role, Target};
use super::matching::{local_copies, own_addresses, same_message};
use super::remote::{message_key, RemoteFolder, RemoteMeta, RemoteSession};
use super::{codes, now, FetchError, FetchService};
use crate::db;
use crate::db::fetch_accounts::{FetchAccount, FolderState, LedgerEntry};

/// Messages handled per run and folder; the rest come in the next run.
pub const MAX_PER_RUN: usize = 500;
const META_CHUNK: usize = 50;

/// What a fetch did.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct Report {
    /// Delivered here.
    pub fetched: u32,
    /// Already fetched before (ledger) or already here.
    pub skipped: u32,
    /// Refused for good by the server here.
    pub rejected: u32,
    /// Over FETCH_MAX_MESSAGE_MB: left at the source.
    pub too_large: u32,
}

impl Report {
    fn add(&mut self, o: &Report) {
        self.fetched += o.fetched;
        self.skipped += o.skipped;
        self.rejected += o.rejected;
        self.too_large += o.too_large;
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
        deliver_folder: account.deliver_folder.as_deref().filter(|f| !f.is_empty()),
    };
    let mut report = Report::default();
    let mut local_searches = 0usize;
    let mut own: Option<HashSet<String>> = None;
    for chunk in candidates.chunks(META_CHUNK) {
        let metas = session.fetch_meta(chunk).await?;
        let keys: Vec<String> = metas.iter().map(message_key).collect();
        let known = {
            let keys = keys.clone();
            db::pool::with_user_db(dbm, user_hash, move |c| db::fetch_accounts::ledger_known(c, id, &keys))
                .await
                .map_err(|e| FetchError::new(codes::PROTOCOL, &e))?
        };
        // Backfilled mail the mailbox here already has is not delivered again
        // (the same Message-ID, sender, date and size; see `matching`).
        let backfill_ids: Vec<String> = metas
            .iter()
            .zip(&keys)
            .filter(|(m, k)| backfill_set.contains(&m.uid) && !known.contains(*k) && m.message_id.is_some())
            .map(|(_, k)| k.clone())
            .collect();
        let copies = local_copies(svc, user_hash, local_creds.as_ref(), &backfill_ids, &mut local_searches).await?;
        if own.is_none() && !copies.is_empty() {
            own = Some(own_addresses(svc, user_hash, account).await);
        }
        let here = |meta: &RemoteMeta, key: &String| {
            copies.get(key).is_some_and(|c| same_message(meta, c, own.as_ref().unwrap_or(&HashSet::new()), false))
        };

        for (meta, key) in metas.iter().zip(&keys) {
            let mut permit: Option<tokio::sync::OwnedSemaphorePermit> = None;
            let too_old = not_before > 0 && meta.internal_date.is_some_and(|d| d.timestamp() < not_before) && !backfill_set.contains(&meta.uid);
            let result = if known.contains(key) || too_old {
                report.skipped += 1;
                None
            } else if here(meta, key) {
                report.skipped += 1;
                Some("local".to_string())
            } else if meta.size > svc.max_message_bytes {
                report.too_large += 1;
                Some(too_large(meta.size))
            } else if let Some(raw) = {
                // Held until the message is delivered (it is in memory until then).
                permit = Some(svc.downloads.clone().acquire_owned().await.map_err(|_| FetchError::new(codes::PROTOCOL, "shutting down"))?);
                session.fetch_raw(meta.uid, svc.max_message_bytes).await?
            } {
                match svc.deliver(&target, role, meta, raw).await {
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
            } else {
                // RFC822.SIZE understated the message.
                report.too_large += 1;
                Some(too_large(svc.max_message_bytes.saturating_add(1)))
            };
            drop(permit);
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

/// The ledger result of a message over the size limit.
fn too_large(size: u32) -> String {
    format!("skipped: too large ({:.1} MB)", size as f64 / (1024.0 * 1024.0))
}
