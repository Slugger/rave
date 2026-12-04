use std::ops::Bound;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};

use serde::Serialize;
use tantivy::collector::{Count, TopDocs};
use tantivy::query::{BooleanQuery, Occur, QueryParser, RangeQuery, TermQuery};
use tantivy::schema::{
    Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, INDEXED, STORED, STRING, TEXT,
};
use tantivy::snippet::SnippetGenerator;
use tantivy::schema::Value;
use tantivy::{doc, Index, IndexReader, IndexWriter, ReloadPolicy, TantivyDocument, Term};

/// A message ready to be indexed into the search engine.
pub struct IndexableMessage {
    pub uid: u32,
    pub folder: String,
    pub subject: String,
    pub from_address: String,
    pub from_name: String,
    pub to_addresses: String,
    pub body_text: String,
    pub date_epoch: i64,
    pub has_attachments: bool,
}

/// A single search result returned from a query.
#[derive(Debug, Serialize)]
pub struct SearchResult {
    pub uid: u32,
    pub folder: String,
    pub score: f32,
    pub snippet: String,
}

/// Parameters for a search query, with optional filters.
#[derive(Default)]
pub struct SearchQuery {
    pub text: String,
    pub subject_only: Option<String>,
    pub folder: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub date_from: Option<i64>,
    pub date_to: Option<i64>,
    pub has_attachment: Option<bool>,
    pub limit: usize,
    pub offset: usize,
}

/// Top-level search engine that manages per-user indices.
pub struct SearchEngine {
    base_dir: PathBuf,
    /// Indexes opened before, by user: opening one (meta.json, segment
    /// readers, a new reader) cost more than a typical search.
    open: Mutex<std::collections::HashMap<String, UserIndex>>,
}

/// Most user indexes kept open; beyond that the cache starts over.
const MAX_OPEN_INDEXES: usize = 64;

/// Named field handles for convenient access within the schema.
#[derive(Clone)]
struct SchemaFields {
    uid: Field,
    folder: Field,
    subject: Field,
    from_address: Field,
    from_name: Field,
    to_addresses: Field,
    body_text: Field,
    date_epoch: Field,
    has_attachments: Field,
}

/// Commit, then let the merges that the commit started finish. Dropping an
/// `IndexWriter` kills its merge threads, so with a writer per write and no
/// wait, segments were never merged: every write left a segment behind
/// (28 000 of them for one mailbox, slowing every search and write).
fn commit_and_merge(mut writer: IndexWriter, what: &str) -> Result<(), String> {
    writer.commit().map_err(|e| format!("{what}: {e}"))?;
    writer.wait_merging_threads().map_err(|e| format!("{what} (merging): {e}"))
}

/// More segments than this when an index is opened: merge them (see
/// `UserIndex::compact`). The merge policy keeps a healthy index far below it.
const FRAGMENTED_SEGMENTS: usize = 200;
/// Segments merged in one step while compacting.
const COMPACT_CHUNK: usize = 200;

/// One writer lock per user index. Tantivy allows a single `IndexWriter` per
/// index and refuses a second one at once, so a message opened while the deep
/// indexer committed lost its index write (logged, or ignored). Writers now
/// wait for each other instead.
static WRITE_LOCKS: LazyLock<Mutex<std::collections::HashMap<String, Arc<Mutex<()>>>>> =
    LazyLock::new(|| Mutex::new(std::collections::HashMap::new()));

fn write_lock(user_hash: &str) -> Arc<Mutex<()>> {
    WRITE_LOCKS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .entry(user_hash.to_string())
        .or_default()
        .clone()
}

/// A per-user Tantivy index with reader and schema. Writing blocks while
/// another write to the same index runs: call it off the async runtime.
#[derive(Clone)]
pub struct UserIndex {
    index: Index,
    reader: IndexReader,
    #[allow(dead_code)]
    schema: Schema,
    fields: SchemaFields,
    write_lock: Arc<Mutex<()>>,
}

/// Build the shared schema used by all user indices.
fn build_schema() -> (Schema, SchemaFields) {
    let mut builder = Schema::builder();

    let uid = builder.add_u64_field("uid", INDEXED | STORED);
    let folder = builder.add_text_field("folder", STRING | STORED);

    let text_indexing = TextFieldIndexing::default()
        .set_tokenizer("default")
        .set_index_option(IndexRecordOption::WithFreqsAndPositions);
    let text_stored = TextOptions::default()
        .set_stored()
        .set_indexing_options(text_indexing);

    let subject = builder.add_text_field("subject", text_stored);
    let from_address = builder.add_text_field("from_address", STRING | STORED);
    let from_name = builder.add_text_field("from_name", TEXT | STORED);
    let to_addresses = builder.add_text_field("to_addresses", TEXT);
    let body_text = builder.add_text_field("body_text", TEXT);
    let date_epoch = builder.add_i64_field("date_epoch", INDEXED | STORED);
    let has_attachments = builder.add_u64_field("has_attachments", INDEXED);

    let schema = builder.build();
    let fields = SchemaFields {
        uid,
        folder,
        subject,
        from_address,
        from_name,
        to_addresses,
        body_text,
        date_epoch,
        has_attachments,
    };

    (schema, fields)
}

impl SearchEngine {
    /// Create a new search engine with the given base directory.
    pub fn new(base_dir: PathBuf) -> Self {
        Self { base_dir, open: Mutex::new(std::collections::HashMap::new()) }
    }

    /// The Tantivy index for a specific user, opened (or created) on first use
    /// and then kept: all handles share one reader, reloaded by every write.
    pub fn open_user_index(&self, user_hash: &str) -> Result<UserIndex, String> {
        if let Some(ix) = self.open.lock().unwrap_or_else(|e| e.into_inner()).get(user_hash) {
            return Ok(ix.clone());
        }
        let ix = self.open_uncached(user_hash)?;
        let mut open = self.open.lock().unwrap_or_else(|e| e.into_inner());
        // Another request may have opened it meanwhile: keep a single reader.
        if let Some(existing) = open.get(user_hash) {
            return Ok(existing.clone());
        }
        if open.len() >= MAX_OPEN_INDEXES {
            open.clear();
        }
        open.insert(user_hash.to_string(), ix.clone());
        drop(open);
        if ix.segment_count() > FRAGMENTED_SEGMENTS {
            let compacting = ix.clone();
            std::thread::spawn(move || {
                let started = std::time::Instant::now();
                match compacting.compact() {
                    Ok((before, after)) => tracing::info!(
                        before,
                        after,
                        seconds = started.elapsed().as_secs(),
                        "Search index compacted"
                    ),
                    Err(e) => tracing::warn!(error = %e, "Search index compaction failed"),
                }
            });
        }
        Ok(ix)
    }

    fn open_uncached(&self, user_hash: &str) -> Result<UserIndex, String> {
        let index_dir = self.base_dir.join(user_hash).join("tantivy");
        std::fs::create_dir_all(&index_dir)
            .map_err(|e| format!("Failed to create index directory: {e}"))?;

        let (schema, fields) = build_schema();

        let index = if Index::open_in_dir(&index_dir).is_ok() {
            Index::open_in_dir(&index_dir)
                .map_err(|e| format!("Failed to open existing index: {e}"))?
        } else {
            Index::create_in_dir(&index_dir, schema.clone())
                .map_err(|e| format!("Failed to create index: {e}"))?
        };

        let reader = index
            .reader_builder()
            // Only this process writes, and every write reloads the reader
            // itself; a watcher would add a polling thread per open index.
            .reload_policy(ReloadPolicy::Manual)
            .try_into()
            .map_err(|e| format!("Failed to create index reader: {e}"))?;

        Ok(UserIndex {
            index,
            reader,
            schema,
            fields,
            write_lock: write_lock(user_hash),
        })
    }
}

impl UserIndex {
    /// Index a single message. Uses delete-before-insert for upsert semantics.
    pub fn index_message(&self, msg: &IndexableMessage) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut writer: IndexWriter = self
            .index
            .writer(15_000_000)
            .map_err(|e| format!("Failed to create index writer: {e}"))?;

        self.delete_existing(&mut writer, msg.uid, &msg.folder);

        let doc = self.build_document(msg);
        writer
            .add_document(doc)
            .map_err(|e| format!("Failed to add document: {e}"))?;

        commit_and_merge(writer, "Failed to commit")?;

        self.reader
            .reload()
            .map_err(|e| format!("Failed to reload reader: {e}"))?;

        Ok(())
    }

    /// Index multiple messages in a single batch. Uses delete-before-insert for each.
    pub fn index_messages_batch(&self, messages: &[IndexableMessage]) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut writer: IndexWriter = self
            .index
            .writer(15_000_000)
            .map_err(|e| format!("Failed to create index writer: {e}"))?;

        for msg in messages {
            self.delete_existing(&mut writer, msg.uid, &msg.folder);
            let doc = self.build_document(msg);
            writer
                .add_document(doc)
                .map_err(|e| format!("Failed to add document: {e}"))?;
        }

        commit_and_merge(writer, "Failed to commit batch")?;

        self.reader
            .reload()
            .map_err(|e| format!("Failed to reload reader: {e}"))?;

        Ok(())
    }

    /// Remove every document (before the index is rebuilt).
    pub fn clear(&self) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut writer: IndexWriter = self
            .index
            .writer(15_000_000)
            .map_err(|e| format!("Failed to create index writer: {e}"))?;
        writer
            .delete_all_documents()
            .map_err(|e| format!("Failed to clear the index: {e}"))?;
        commit_and_merge(writer, "Failed to commit")?;
        self.reader.reload().map_err(|e| format!("Failed to reload reader: {e}"))?;
        Ok(())
    }

    /// Merge a fragmented index (left by versions that never merged) down
    /// to a single segment, a chunk at a time, then drop the old files.
    /// Returns the number of segments before and after. Blocks: run it off
    /// the async runtime.
    pub fn compact(&self) -> Result<(usize, usize), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let before = self.index.searchable_segment_ids().map_err(|e| e.to_string())?.len();
        if before <= 1 {
            return Ok((before, before));
        }
        let mut writer: IndexWriter = self
            .index
            .writer(15_000_000)
            .map_err(|e| format!("Failed to create index writer: {e}"))?;
        loop {
            let ids = self.index.searchable_segment_ids().map_err(|e| e.to_string())?;
            if ids.len() <= 1 {
                break;
            }
            for chunk in ids.chunks(COMPACT_CHUNK) {
                if chunk.len() > 1 {
                    writer.merge(chunk).wait().map_err(|e| format!("Failed to merge segments: {e}"))?;
                }
            }
            if ids.len() <= COMPACT_CHUNK {
                break;
            }
        }
        writer.garbage_collect_files().wait().map_err(|e| format!("Failed to remove old index files: {e}"))?;
        writer.wait_merging_threads().map_err(|e| format!("Failed to finish merging: {e}"))?;
        self.reader.reload().map_err(|e| format!("Failed to reload reader: {e}"))?;
        let after = self.index.searchable_segment_ids().map_err(|e| e.to_string())?.len();
        Ok((before, after))
    }

    /// Number of segments the index is made of.
    pub fn segment_count(&self) -> usize {
        self.index.searchable_segment_ids().map(|ids| ids.len()).unwrap_or(0)
    }

    /// Number of documents in the index.
    pub fn num_docs(&self) -> u64 {
        self.reader.searcher().num_docs()
    }

    /// Delete a message from the index by uid and folder.
    pub fn delete_message(&self, uid: u32, folder: &str) -> Result<(), String> {
        self.delete_messages(folder, &[uid])
    }

    /// Delete several messages of one folder from the index in a single commit.
    pub fn delete_messages(&self, folder: &str, uids: &[u32]) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut writer: IndexWriter = self
            .index
            .writer(15_000_000)
            .map_err(|e| format!("Failed to create index writer: {e}"))?;

        for uid in uids {
            self.delete_existing(&mut writer, *uid, folder);
        }

        commit_and_merge(writer, "Failed to commit delete")?;

        self.reader
            .reload()
            .map_err(|e| format!("Failed to reload reader: {e}"))?;

        Ok(())
    }

    /// Search the index with a text query and optional filters.
    /// Returns matching results and total count.
    pub fn search(&self, query: &SearchQuery) -> Result<(Vec<SearchResult>, usize), String> {
        let searcher = self.reader.searcher();

        // Collect all sub-queries into a BooleanQuery with Must clauses.
        let mut clauses: Vec<(Occur, Box<dyn tantivy::query::Query>)> = Vec::new();

        // Build the full-text query across subject, body_text, from_name, to_addresses.
        if !query.text.is_empty() {
            let query_parser = QueryParser::for_index(
                &self.index,
                vec![
                    self.fields.subject,
                    self.fields.body_text,
                    self.fields.from_name,
                    self.fields.to_addresses,
                ],
            );

            let text_query = query_parser
                .parse_query(&query.text)
                .map_err(|e| format!("Failed to parse query: {e}"))?;

            clauses.push((Occur::Must, text_query));
        }

        // Optional subject-only search (searches only the subject field).
        if let Some(ref subject_text) = query.subject_only {
            let subject_parser = QueryParser::for_index(
                &self.index,
                vec![self.fields.subject],
            );
            let subject_query = subject_parser
                .parse_query(subject_text)
                .map_err(|e| format!("Failed to parse subject query: {e}"))?;
            clauses.push((Occur::Must, subject_query));
        }

        // If no text clauses were added, use a match-all query so filters still work.
        if clauses.is_empty() {
            clauses.push((Occur::Must, Box::new(tantivy::query::AllQuery)));
        }

        // Optional folder filter (STRING field -> TermQuery).
        if let Some(ref folder) = query.folder {
            let term = Term::from_field_text(self.fields.folder, folder);
            let folder_query = TermQuery::new(term, IndexRecordOption::Basic);
            clauses.push((Occur::Must, Box::new(folder_query)));
        }

        // Optional from filter: if value contains '@', exact match on from_address;
        // otherwise, text search on from_name.
        if let Some(ref from) = query.from {
            if from.contains('@') {
                let term = Term::from_field_text(self.fields.from_address, from);
                let from_query = TermQuery::new(term, IndexRecordOption::Basic);
                clauses.push((Occur::Must, Box::new(from_query)));
            } else {
                let from_parser = QueryParser::for_index(
                    &self.index,
                    vec![self.fields.from_name],
                );
                let from_query = from_parser
                    .parse_query(from)
                    .map_err(|e| format!("Failed to parse from query: {e}"))?;
                clauses.push((Occur::Must, from_query));
            }
        }

        // Optional to filter (TEXT field -> text search on to_addresses).
        if let Some(ref to) = query.to {
            let to_parser = QueryParser::for_index(
                &self.index,
                vec![self.fields.to_addresses],
            );
            let to_query = to_parser
                .parse_query(to)
                .map_err(|e| format!("Failed to parse to query: {e}"))?;
            clauses.push((Occur::Must, to_query));
        }

        // Optional date range filter.
        if query.date_from.is_some() || query.date_to.is_some() {
            let lower = match query.date_from {
                Some(ts) => Bound::Included(Term::from_field_i64(self.fields.date_epoch, ts)),
                None => Bound::Unbounded,
            };
            let upper = match query.date_to {
                Some(ts) => Bound::Included(Term::from_field_i64(self.fields.date_epoch, ts)),
                None => Bound::Unbounded,
            };
            let range_query = RangeQuery::new(lower, upper);
            clauses.push((Occur::Must, Box::new(range_query)));
        }

        // Optional has_attachment filter.
        if let Some(has_att) = query.has_attachment {
            let val = if has_att { 1u64 } else { 0u64 };
            let term = Term::from_field_u64(self.fields.has_attachments, val);
            let att_query = TermQuery::new(term, IndexRecordOption::Basic);
            clauses.push((Occur::Must, Box::new(att_query)));
        }

        let combined_query = BooleanQuery::new(clauses);

        // Get total count and paginated results.
        let total_limit = query.offset + query.limit;
        let (total_count, top_docs) = searcher
            .search(
                &combined_query,
                &(Count, TopDocs::with_limit(total_limit).order_by_score()),
            )
            .map_err(|e| format!("Search failed: {e}"))?;

        // Build a snippet generator for the subject field.
        let mut snippet_generator =
            SnippetGenerator::create(&searcher, &combined_query, self.fields.subject)
                .map_err(|e| format!("Failed to create snippet generator: {e}"))?;
        snippet_generator.set_max_num_chars(200);

        let mut results = Vec::new();
        for (i, (score, doc_address)) in top_docs.into_iter().enumerate() {
            if i < query.offset {
                continue;
            }

            let retrieved_doc: TantivyDocument = searcher
                .doc(doc_address)
                .map_err(|e| format!("Failed to retrieve document: {e}"))?;

            let uid_val = retrieved_doc
                .get_first(self.fields.uid)
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u32;

            let folder_val = retrieved_doc
                .get_first(self.fields.folder)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let snippet = snippet_generator.snippet_from_doc(&retrieved_doc);
            let snippet_html = snippet.to_html();

            results.push(SearchResult {
                uid: uid_val,
                folder: folder_val,
                score,
                snippet: snippet_html,
            });
        }

        Ok((results, total_count))
    }

    /// Delete existing documents that match the uid+folder combination.
    fn delete_existing(&self, writer: &mut IndexWriter, uid: u32, folder: &str) {
        let uid_term = Term::from_field_u64(self.fields.uid, uid as u64);
        let folder_term = Term::from_field_text(self.fields.folder, folder);

        let uid_query = TermQuery::new(uid_term, IndexRecordOption::Basic);
        let folder_query = TermQuery::new(folder_term, IndexRecordOption::Basic);

        let delete_query = BooleanQuery::new(vec![
            (Occur::Must, Box::new(uid_query)),
            (Occur::Must, Box::new(folder_query)),
        ]);

        let _ = writer.delete_query(Box::new(delete_query));
    }

    /// Build a Tantivy document from an IndexableMessage.
    fn build_document(&self, msg: &IndexableMessage) -> TantivyDocument {
        doc!(
            self.fields.uid => msg.uid as u64,
            self.fields.folder => msg.folder.as_str(),
            self.fields.subject => msg.subject.as_str(),
            self.fields.from_address => msg.from_address.as_str(),
            self.fields.from_name => msg.from_name.as_str(),
            self.fields.to_addresses => msg.to_addresses.as_str(),
            self.fields.body_text => msg.body_text.as_str(),
            self.fields.date_epoch => msg.date_epoch,
            self.fields.has_attachments => if msg.has_attachments { 1u64 } else { 0u64 }
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Helper: create a SearchEngine + UserIndex in a temp directory.
    fn setup() -> (TempDir, UserIndex) {
        let tmp = TempDir::new().expect("Failed to create temp dir");
        let engine = SearchEngine::new(tmp.path().to_path_buf());
        let user_index = engine
            .open_user_index("testuser")
            .expect("Failed to open user index");
        (tmp, user_index)
    }

    #[test]
    fn handles_share_one_reader_that_sees_every_write() {
        let tmp = TempDir::new().unwrap();
        let engine = SearchEngine::new(tmp.path().to_path_buf());
        let before = engine.open_user_index("u").unwrap();
        engine.open_user_index("u").unwrap().index_message(&make_message(1, "INBOX", "Hello", "needle")).unwrap();
        let query = SearchQuery { text: "needle".into(), limit: 10, ..Default::default() };
        assert_eq!(before.search(&query).unwrap().0.len(), 1, "a handle opened before the write");
        assert_eq!(engine.open_user_index("u").unwrap().search(&query).unwrap().0.len(), 1);
        assert_eq!(engine.open_user_index("other").unwrap().search(&query).unwrap().0.len(), 0);
    }

    #[test]
    fn concurrent_writers_wait_instead_of_failing() {
        let tmp = TempDir::new().unwrap();
        let engine = SearchEngine::new(tmp.path().to_path_buf());
        let handles: Vec<_> = (0..4u32)
            .map(|t| {
                let ix = engine.open_user_index("concurrent").unwrap();
                std::thread::spawn(move || {
                    for i in 0..5u32 {
                        ix.index_message(&make_message(t * 100 + i, "INBOX", "s", "b")).unwrap();
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().expect("a writer failed");
        }
    }

    #[test]
    fn single_writes_are_merged_instead_of_piling_up() {
        let (_tmp, idx) = setup();
        for uid in 1..=60 {
            idx.index_message(&make_message(uid, "INBOX", &format!("Subject {uid}"), "body")).unwrap();
        }
        // LogMergePolicy merges 8 similar segments at a time: 60 writes used
        // to leave 60 segments.
        assert!(idx.segment_count() < 20, "{} segments", idx.segment_count());
        assert_eq!(idx.num_docs(), 60);
    }

    #[test]
    fn compact_merges_a_fragmented_index_into_one_segment() {
        let (tmp, idx) = setup();
        // What older versions left: a writer per write, dropped before merging.
        for uid in 1..=30u32 {
            let mut writer: IndexWriter = idx.index.writer(15_000_000).unwrap();
            writer.add_document(idx.build_document(&make_message(uid, "INBOX", "Fragment", "body"))).unwrap();
            writer.commit().unwrap();
        }
        idx.reader.reload().unwrap();
        assert!(idx.segment_count() >= 25, "{} segments", idx.segment_count());

        let (before, after) = idx.compact().unwrap();
        assert!(before >= 25);
        assert_eq!(after, 1);
        assert_eq!(idx.num_docs(), 30);
        let query = SearchQuery { text: "fragment".to_string(), limit: 50, ..Default::default() };
        assert_eq!(idx.search(&query).unwrap().1, 30);
        // The merged-away segments' files are gone.
        let files = std::fs::read_dir(tmp.path().join("testuser").join("tantivy")).unwrap().count();
        assert!(files < 20, "{files} files left");
    }

    fn make_message(uid: u32, folder: &str, subject: &str, body: &str) -> IndexableMessage {
        IndexableMessage {
            uid,
            folder: folder.to_string(),
            subject: subject.to_string(),
            from_address: "sender@example.com".to_string(),
            from_name: "Sender Name".to_string(),
            to_addresses: "recipient@example.com".to_string(),
            body_text: body.to_string(),
            date_epoch: 1700000000,
            has_attachments: false,
        }
    }

    #[test]
    fn index_and_search_by_subject() {
        let (_tmp, idx) = setup();

        let msg1 = make_message(1, "INBOX", "Meeting tomorrow morning", "Let us meet.");
        let msg2 = make_message(2, "INBOX", "Invoice for October", "Please pay the invoice.");

        idx.index_message(&msg1).unwrap();
        idx.index_message(&msg2).unwrap();

        let query = SearchQuery {
            text: "meeting".to_string(),
            limit: 10,
            ..Default::default()
        };
        let (results, total) = idx.search(&query).unwrap();

        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].uid, 1);
        assert_eq!(results[0].folder, "INBOX");
    }

    #[test]
    fn index_and_search_by_body() {
        let (_tmp, idx) = setup();

        let msg1 = make_message(1, "INBOX", "Hello", "The quarterly report is attached.");
        let msg2 = make_message(2, "INBOX", "Greetings", "Please review the budget proposal.");

        idx.index_messages_batch(&[msg1, msg2]).unwrap();

        let query = SearchQuery {
            text: "quarterly".to_string(),
            limit: 10,
            ..Default::default()
        };
        let (results, total) = idx.search(&query).unwrap();

        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].uid, 1);
    }

    #[test]
    fn search_with_folder_filter() {
        let (_tmp, idx) = setup();

        let msg1 = make_message(1, "INBOX", "Project update", "Status of the project.");
        let msg2 = make_message(2, "Sent", "Project update", "Status of the project.");

        idx.index_messages_batch(&[msg1, msg2]).unwrap();

        // Search with folder filter for "Sent" only.
        let query = SearchQuery {
            text: "project".to_string(),
            folder: Some("Sent".to_string()),
            limit: 10,
            ..Default::default()
        };
        let (results, total) = idx.search(&query).unwrap();

        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].uid, 2);
        assert_eq!(results[0].folder, "Sent");
    }

    #[test]
    fn search_with_date_range() {
        let (_tmp, idx) = setup();

        let mut msg1 = make_message(1, "INBOX", "January news", "News from January.");
        msg1.date_epoch = 1704067200; // 2024-01-01

        let mut msg2 = make_message(2, "INBOX", "March news", "News from March.");
        msg2.date_epoch = 1709251200; // 2024-03-01

        let mut msg3 = make_message(3, "INBOX", "June news", "News from June.");
        msg3.date_epoch = 1717200000; // 2024-06-01

        idx.index_messages_batch(&[msg1, msg2, msg3]).unwrap();

        // Search for "news" within February to April.
        let query = SearchQuery {
            text: "news".to_string(),
            date_from: Some(1706745600), // 2024-02-01
            date_to: Some(1714521600),   // 2024-05-01
            limit: 10,
            ..Default::default()
        };
        let (results, total) = idx.search(&query).unwrap();

        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].uid, 2);
    }

    #[test]
    fn delete_removes_from_index() {
        let (_tmp, idx) = setup();

        let msg1 = make_message(1, "INBOX", "Important email", "Very important content.");
        let msg2 = make_message(2, "INBOX", "Another email", "Some other important content.");

        idx.index_messages_batch(&[msg1, msg2]).unwrap();

        // Verify both are found.
        let query = SearchQuery {
            text: "important".to_string(),
            limit: 10,
            ..Default::default()
        };
        let (_, total) = idx.search(&query).unwrap();
        assert_eq!(total, 2);

        // Delete message 1.
        idx.delete_message(1, "INBOX").unwrap();

        let (results, total) = idx.search(&query).unwrap();
        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].uid, 2);
    }

    #[test]
    fn search_empty_text_returns_all() {
        let (_tmp, idx) = setup();

        let msg = make_message(1, "INBOX", "Test subject", "Test body text.");
        idx.index_message(&msg).unwrap();

        // Empty text with no filters uses AllQuery — returns everything.
        let query = SearchQuery {
            text: "".to_string(),
            limit: 10,
            ..Default::default()
        };
        let (results, total) = idx.search(&query).unwrap();

        assert_eq!(total, 1);
        assert_eq!(results.len(), 1);
    }

    #[test]
    fn search_pagination() {
        let (_tmp, idx) = setup();

        let messages: Vec<IndexableMessage> = (1..=5)
            .map(|i| make_message(i, "INBOX", &format!("Report number {i}"), "Detailed report content here."))
            .collect();

        idx.index_messages_batch(&messages).unwrap();

        // Page 1: limit=2, offset=0.
        let query_page1 = SearchQuery {
            text: "report".to_string(),
            limit: 2,
            offset: 0,
            ..Default::default()
        };
        let (results1, total1) = idx.search(&query_page1).unwrap();
        assert_eq!(total1, 5);
        assert_eq!(results1.len(), 2);

        // Page 2: limit=2, offset=2.
        let query_page2 = SearchQuery {
            text: "report".to_string(),
            limit: 2,
            offset: 2,
            ..Default::default()
        };
        let (results2, total2) = idx.search(&query_page2).unwrap();
        assert_eq!(total2, 5);
        assert_eq!(results2.len(), 2);

        // Results from page 1 and page 2 should be different.
        let uids1: Vec<u32> = results1.iter().map(|r| r.uid).collect();
        let uids2: Vec<u32> = results2.iter().map(|r| r.uid).collect();
        for uid in &uids2 {
            assert!(
                !uids1.contains(uid),
                "Page 2 result uid {uid} should not appear in page 1"
            );
        }
    }
}
