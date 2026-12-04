//! Rebuild a user's search index from the message cache (Settings → Account →
//! Status → Rebuild search index, or by itself when the index schema changed).
//! Nothing is fetched from the mail server: headers, the bodies cached so far
//! and attachment names are indexed again, in batches; bodies not cached yet
//! are added by the deep indexer as before, and attachment text (not kept in
//! the cache) by the attachment backfill, which starts over.

use std::sync::LazyLock;

use dashmap::DashMap;

use crate::db;
use crate::search::engine::{AttachmentFields, IndexableMessage, SearchEngine};

/// Messages indexed per commit.
const BATCH: u32 = 500;

/// Rebuilds in progress: user → messages indexed so far.
static RUNNING: LazyLock<DashMap<String, u64>> = LazyLock::new(DashMap::new);

/// Messages indexed so far when a rebuild is running for the user.
pub fn progress(user_hash: &str) -> Option<u64> {
    RUNNING.get(user_hash).map(|n| *n)
}

/// Removes the user from `RUNNING` however the rebuild ends.
struct Running(String);

impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.remove(&self.0);
    }
}

/// Start a rebuild in the background. False when one is already running.
pub fn start(search_engine: std::sync::Arc<SearchEngine>, db_pool_manager: std::sync::Arc<db::pool::DbPoolManager>, user_hash: String) -> bool {
    use dashmap::mapref::entry::Entry;
    match RUNNING.entry(user_hash.clone()) {
        Entry::Occupied(_) => return false,
        Entry::Vacant(e) => {
            e.insert(0);
        }
    }
    tokio::spawn(async move {
        let guard = Running(user_hash.clone());
        search_engine.rebuild_started(&user_hash);
        match rebuild(&search_engine, &db_pool_manager, &guard.0).await {
            Ok(n) => {
                search_engine.rebuild_finished(&user_hash);
                tracing::info!(messages = n, "Search index rebuilt");
            }
            Err(e) => tracing::warn!(error = %e, "Search index rebuild failed"),
        }
    });
    true
}

/// Clear the index and index every cached message again. Returns how many.
pub async fn rebuild(search_engine: &SearchEngine, db_pool_manager: &db::pool::DbPoolManager, user_hash: &str) -> Result<u64, String> {
    let index = search_engine.open_user_index(user_hash)?;
    {
        let index = index.clone();
        tokio::task::spawn_blocking(move || index.clear())
            .await
            .map_err(|e| format!("Index task failed: {e}"))??;
    }
    // The extracted text went with the old index: read the attachments again.
    db::pool::with_user_db(db_pool_manager, user_hash, db::attachment_index::reset_all).await?;
    let mut after = 0i64;
    let mut total = 0u64;
    loop {
        let uh = user_hash.to_string();
        let rows = db::pool::with_user_db(db_pool_manager, user_hash, move |conn| {
            crate::folder_kind::load_flags(&uh, conn);
            db::messages::index_rows_after(conn, after, BATCH)
        })
        .await?;
        let Some(last) = rows.last() else { break };
        after = last.rowid;
        let batch: Vec<IndexableMessage> = rows
            .into_iter()
            .map(|r| {
                // Names from the cache; text the backfill may have added since
                // the index was cleared is kept.
                let names = AttachmentFields { names: r.attachment_names(), texts: None };
                indexable(r, Some(names))
            })
            .collect();
        total += batch.len() as u64;
        let index = index.clone();
        tokio::task::spawn_blocking(move || index.index_messages_batch(&batch))
            .await
            .map_err(|e| format!("Index task failed: {e}"))??;
        if let Some(mut n) = RUNNING.get_mut(user_hash) {
            *n = total;
        }
    }
    Ok(total)
}

/// A cached message as an index document.
pub fn indexable(r: db::messages::IndexRow, attachments: Option<AttachmentFields>) -> IndexableMessage {
    IndexableMessage {
        body_text: crate::snippet::body_text(r.body_text.as_deref(), r.body_html.as_deref()),
        uid: r.uid,
        folder: r.folder,
        subject: r.subject,
        from_address: r.from_address,
        from_name: r.from_name,
        to_addresses: r.to_addresses,
        date_epoch: r.date_epoch,
        has_attachments: r.has_attachments,
        attachments,
    }
}

/// Start a rebuild when the user's index was just recreated for a new schema
/// (see `SearchEngine::take_rebuild_request`).
pub fn start_if_requested(search_engine: &std::sync::Arc<SearchEngine>, db_pool_manager: &std::sync::Arc<db::pool::DbPoolManager>, user_hash: &str) {
    // Opening the index is what finds an old schema.
    let _ = search_engine.open_user_index(user_hash);
    if search_engine.take_rebuild_request(user_hash) && !start(search_engine.clone(), db_pool_manager.clone(), user_hash.to_string()) {
        tracing::debug!("Search index rebuild already running");
    }
}
