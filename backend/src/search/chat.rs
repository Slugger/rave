//! The chat search index: one Tantivy index per user next to the mail index
//! (`DATA_DIR/<user>/tantivy-chat/`), holding the decrypted text of their
//! chat messages and the text of files posted in chats (see
//! `crate::matrix::index`, which fills it).
//!
//! A sibling index rather than a document kind in the mail index: Tantivy
//! cannot add fields to an index, so new chat fields in the mail schema
//! would recreate every user's mail index and rebuild it from the cache
//! (hours for a large mailbox), also for users without chat. Apart, chat
//! can be dropped as a whole when the user disconnects (a directory), and
//! mail search, its ranking and its tests stay as they are.
//!
//! One document per message (`account|event_id`). An edit (`m.replace`)
//! replaces the message's text; whichever text is newest wins, so history
//! read backwards (edits before the message they edit) ends the same as
//! live order. A redaction deletes the document.

// Without chat (feature `matrix`) only the tests use it.
#![cfg_attr(not(feature = "matrix"), allow(dead_code))]

use std::ops::Bound;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tantivy::collector::{Count, TopDocs};
use tantivy::query::{AllQuery, BooleanQuery, Occur, Query, QueryParser, RangeQuery, TermQuery};
use tantivy::schema::{Field, IndexRecordOption, Schema, Value, FAST, INDEXED, STORED, STRING, TEXT};
use tantivy::{Index, IndexReader, IndexWriter, Order, ReloadPolicy, TantivyDocument, Term};

use super::highlight::{Highlighter, Target};

/// Most body text indexed per message (as the chat timeline caps it).
pub const MAX_BODY: usize = 64 * 1024;
/// Longest snippet around a match, in characters.
const SNIPPET_CHARS: usize = 200;
/// Most results on one page.
pub const MAX_LIMIT: usize = 100;

/// Mail search operators that chats do not have: a query using one is
/// a mail query, and chat search answers it with nothing.
const MAIL_ONLY: &[&str] = &[
    "to", "cc", "bcc", "in", "folder", "tag", "label", "has", "is", "subject", "larger", "smaller", "size", "list",
    "deliveredto", "older", "newer", "date",
];

/// A chat message (or the file it carries) as indexed.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatDoc {
    /// `main` or `external`.
    pub account: String,
    pub room: String,
    pub room_name: String,
    /// `whatsapp`, `signal`, ..., `matrix`; empty for an internal plain room.
    pub network: String,
    /// The message's event ID (for an edit: the edited message's).
    pub event_id: String,
    pub sender: String,
    pub sender_name: String,
    pub own: bool,
    /// When the message was sent (ms).
    pub ts: i64,
    pub msgtype: String,
    /// Plain text (of the formatted body when there is one).
    pub body: String,
    pub filename: String,
    /// Text Tika extracted from the file; `None`: keep what is indexed.
    pub file_text: Option<String>,
    /// When the text was written: `ts` for the message, the edit's time
    /// for an edit.
    pub content_ts: i64,
    /// From an edit: `ts` and the sender are the edit's until the message
    /// itself is seen.
    pub is_edit: bool,
}

impl ChatDoc {
    fn key(&self) -> String {
        doc_key(&self.account, &self.event_id)
    }
}

fn doc_key(account: &str, event_id: &str) -> String {
    format!("{account}|{event_id}")
}

/// What to search for.
#[derive(Debug, Clone, Default)]
pub struct ChatQuery {
    /// As typed (free text, `from:`, `after:`, `before:`, `filename:`).
    pub text: String,
    pub account: Option<String>,
    pub room: Option<String>,
    pub network: Option<String>,
    /// A Matrix ID (exact) or words of the sender's name.
    pub sender: Option<String>,
    /// Sent at or after / before (ms).
    pub after: Option<i64>,
    pub before: Option<i64>,
    pub offset: usize,
    pub limit: usize,
    /// Best match first instead of newest first.
    pub relevance: bool,
}

/// One search result, with snippets (plain text: from untrusted chats) and
/// `[start, end)` highlight ranges in UTF-16 code units.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ChatHit {
    pub account: String,
    pub room: String,
    pub room_name: String,
    pub network: Option<String>,
    pub event_id: String,
    pub sender: String,
    pub sender_name: String,
    pub own: bool,
    pub ts: i64,
    pub msgtype: String,
    pub snippet: String,
    pub snippet_highlights: Vec<[u32; 2]>,
    pub sender_highlights: Vec<[u32; 2]>,
    pub filename: Option<String>,
    pub filename_highlights: Vec<[u32; 2]>,
    pub file_snippet: Option<String>,
    pub file_highlights: Vec<[u32; 2]>,
}

/// The parts of a query: operators taken out, the rest for the parser.
#[derive(Debug, Default, PartialEq)]
pub struct ParsedQuery {
    pub text: String,
    pub from: Option<String>,
    pub filename: Option<String>,
    pub after: Option<i64>,
    pub before: Option<i64>,
    /// A mail-only operator was used.
    pub mail_only: bool,
}

/// `YYYY-MM-DD` (or with `/`) as ms at the start of that day (UTC).
fn day_ms(s: &str) -> Option<i64> {
    let d = chrono::NaiveDate::parse_from_str(&s.replace('/', "-"), "%Y-%m-%d").ok()?;
    Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis())
}

/// Split a query as typed into free text and the operators chat knows.
pub fn parse_query(q: &str) -> ParsedQuery {
    let mut out = ParsedQuery::default();
    let mut text: Vec<String> = Vec::new();
    // Words, with quoted parts kept whole (quotes included).
    let mut words: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    for ch in q.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
            cur.push(ch);
        } else if ch.is_whitespace() && !in_quotes {
            if !cur.is_empty() {
                words.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    for w in words {
        let bare = w.trim_start_matches(['-', '!', '+']);
        if let Some((op, value)) = bare.split_once(':')
            && !op.is_empty()
            && op.chars().all(|c| c.is_ascii_alphabetic())
        {
            let op = op.to_ascii_lowercase();
            let value = value.trim_matches('"').to_string();
            match op.as_str() {
                "from" if !value.is_empty() => out.from = Some(value),
                "filename" if !value.is_empty() => out.filename = Some(value),
                "after" => out.after = day_ms(&value),
                "before" => out.before = day_ms(&value),
                _ if MAIL_ONLY.contains(&op.as_str()) => out.mail_only = true,
                // Anything else (a time, a URL): text.
                _ => text.push(w.replace(':', " ")),
            }
            continue;
        }
        // A colon elsewhere (`10:30`, a URL) is not a field for the parser.
        text.push(if w.starts_with('"') { w } else { w.replace(':', " ") });
    }
    out.text = text.join(" ");
    out
}

#[derive(Clone)]
struct Fields {
    key: Field,
    account: Field,
    room: Field,
    room_name: Field,
    network: Field,
    event_id: Field,
    sender: Field,
    sender_name: Field,
    own: Field,
    ts: Field,
    msgtype: Field,
    body: Field,
    filename: Field,
    file_text: Field,
    content_ts: Field,
    is_edit: Field,
}

fn build_schema() -> (Schema, Fields) {
    let mut b = Schema::builder();
    let fields = Fields {
        key: b.add_text_field("key", STRING | STORED),
        account: b.add_text_field("account", STRING | STORED),
        room: b.add_text_field("room", STRING | STORED),
        room_name: b.add_text_field("room_name", STORED),
        network: b.add_text_field("network", STRING | STORED),
        event_id: b.add_text_field("event_id", STRING | STORED),
        sender: b.add_text_field("sender", STRING | STORED),
        sender_name: b.add_text_field("sender_name", TEXT | STORED),
        own: b.add_u64_field("own", STORED),
        ts: b.add_i64_field("ts", INDEXED | STORED | FAST),
        msgtype: b.add_text_field("msgtype", STRING | STORED),
        body: b.add_text_field("body", TEXT | STORED),
        filename: b.add_text_field("filename", TEXT | STORED),
        file_text: b.add_text_field("file_text", TEXT | STORED),
        content_ts: b.add_i64_field("content_ts", STORED),
        is_edit: b.add_u64_field("is_edit", STORED),
    };
    (b.build(), fields)
}

/// One user's chat index. Writes block while another write to it runs:
/// call them off the async runtime.
#[derive(Clone)]
pub struct ChatIndex {
    index: Index,
    reader: IndexReader,
    fields: Fields,
    write_lock: Arc<Mutex<()>>,
}

impl ChatIndex {
    /// Open (or create) the index in `dir`; one made with other fields is
    /// made again (empty: the backfill fills it).
    pub fn open(dir: &std::path::Path, write_lock: Arc<Mutex<()>>) -> Result<Self, String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("Failed to create the chat index directory: {e}"))?;
        let (schema, fields) = build_schema();
        let index = match Index::open_in_dir(dir) {
            Ok(existing) if existing.schema() == schema => existing,
            Ok(old) => {
                drop(old);
                tracing::info!("Chat search index has an older schema; recreating it");
                std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                Index::create_in_dir(dir, schema).map_err(|e| format!("Failed to create the chat index: {e}"))?
            }
            Err(_) => Index::create_in_dir(dir, schema).map_err(|e| format!("Failed to create the chat index: {e}"))?,
        };
        let reader = index
            .reader_builder()
            .reload_policy(ReloadPolicy::Manual)
            .try_into()
            .map_err(|e| format!("Failed to create the chat index reader: {e}"))?;
        Ok(Self { index, reader, fields, write_lock })
    }

    pub fn num_docs(&self) -> u64 {
        self.reader.searcher().num_docs()
    }

    fn writer(&self) -> Result<IndexWriter, String> {
        self.index.writer(15_000_000).map_err(|e| format!("Failed to create the chat index writer: {e}"))
    }

    fn commit(&self, mut writer: IndexWriter) -> Result<(), String> {
        writer.commit().map_err(|e| format!("Failed to commit the chat index: {e}"))?;
        writer.wait_merging_threads().map_err(|e| format!("Failed to merge the chat index: {e}"))?;
        self.reader.reload().map_err(|e| format!("Failed to reload the chat index: {e}"))
    }

    fn stored(&self, searcher: &tantivy::Searcher, key: &str) -> Option<ChatDoc> {
        let q = TermQuery::new(Term::from_field_text(self.fields.key, key), IndexRecordOption::Basic);
        let (_, address) = searcher.search(&q, &TopDocs::with_limit(1).order_by_score()).ok()?.into_iter().next()?;
        let doc: TantivyDocument = searcher.doc(address).ok()?;
        Some(self.read_doc(&doc))
    }

    fn read_doc(&self, doc: &TantivyDocument) -> ChatDoc {
        let s = |f: Field| doc.get_first(f).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let i = |f: Field| doc.get_first(f).and_then(|v| v.as_i64()).unwrap_or(0);
        let u = |f: Field| doc.get_first(f).and_then(|v| v.as_u64()).unwrap_or(0);
        let file_text = s(self.fields.file_text);
        ChatDoc {
            account: s(self.fields.account),
            room: s(self.fields.room),
            room_name: s(self.fields.room_name),
            network: s(self.fields.network),
            event_id: s(self.fields.event_id),
            sender: s(self.fields.sender),
            sender_name: s(self.fields.sender_name),
            own: u(self.fields.own) == 1,
            ts: i(self.fields.ts),
            msgtype: s(self.fields.msgtype),
            body: s(self.fields.body),
            filename: s(self.fields.filename),
            file_text: (!file_text.is_empty()).then_some(file_text),
            content_ts: i(self.fields.content_ts),
            is_edit: u(self.fields.is_edit) == 1,
        }
    }

    fn to_doc(&self, d: &ChatDoc) -> TantivyDocument {
        let f = &self.fields;
        let mut doc = TantivyDocument::default();
        doc.add_text(f.key, d.key());
        doc.add_text(f.account, &d.account);
        doc.add_text(f.room, &d.room);
        doc.add_text(f.room_name, &d.room_name);
        doc.add_text(f.network, &d.network);
        doc.add_text(f.event_id, &d.event_id);
        doc.add_text(f.sender, &d.sender);
        doc.add_text(f.sender_name, &d.sender_name);
        doc.add_u64(f.own, u64::from(d.own));
        doc.add_i64(f.ts, d.ts);
        doc.add_text(f.msgtype, &d.msgtype);
        doc.add_text(f.body, &d.body);
        doc.add_text(f.filename, &d.filename);
        if let Some(t) = d.file_text.as_deref().filter(|t| !t.is_empty()) {
            doc.add_text(f.file_text, t);
        }
        doc.add_i64(f.content_ts, d.content_ts);
        doc.add_u64(f.is_edit, u64::from(d.is_edit));
        doc
    }

    /// Add or update messages and delete others (`account`, `event_id`), in
    /// one commit. Deletes apply after the upserts of the same batch.
    pub fn apply(&self, upserts: Vec<ChatDoc>, deletes: &[(String, String)]) -> Result<(), String> {
        if upserts.is_empty() && deletes.is_empty() {
            return Ok(());
        }
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let writer = self.writer()?;
        let searcher = self.reader.searcher();
        // Documents written in this batch, by key (not visible to the searcher yet).
        let mut pending: std::collections::HashMap<String, ChatDoc> = std::collections::HashMap::new();
        for new in upserts {
            let key = new.key();
            let old = pending.remove(&key).or_else(|| self.stored(&searcher, &key));
            pending.insert(key, merge(old, new));
        }
        for (account, event_id) in deletes {
            pending.remove(&doc_key(account, event_id));
            writer.delete_term(Term::from_field_text(self.fields.key, &doc_key(account, event_id)));
        }
        for (key, doc) in &pending {
            writer.delete_term(Term::from_field_text(self.fields.key, key));
            writer.add_document(self.to_doc(doc)).map_err(|e| format!("Failed to add a chat message: {e}"))?;
        }
        self.commit(writer)
    }

    /// The indexed message, if any.
    pub fn get(&self, account: &str, event_id: &str) -> Option<ChatDoc> {
        self.stored(&self.reader.searcher(), &doc_key(account, event_id))
    }

    /// Set the text of a message's file (it is kept when the message is
    /// indexed again without one).
    pub fn set_file_text(&self, account: &str, event_id: &str, text: String) -> Result<bool, String> {
        let Some(mut doc) = self.get(account, event_id) else { return Ok(false) };
        doc.file_text = Some(text);
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let writer = self.writer()?;
        writer.delete_term(Term::from_field_text(self.fields.key, &doc.key()));
        writer.add_document(self.to_doc(&doc)).map_err(|e| e.to_string())?;
        self.commit(writer)?;
        Ok(true)
    }

    /// Remove every message of one account.
    pub fn delete_account(&self, account: &str) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let writer = self.writer()?;
        writer.delete_term(Term::from_field_text(self.fields.account, account));
        self.commit(writer)
    }

    /// Remove one room's messages (of one account).
    pub fn delete_room(&self, account: &str, room: &str) -> Result<(), String> {
        let _writing = self.write_lock.lock().unwrap_or_else(|e| e.into_inner());
        let writer = self.writer()?;
        writer.delete_query(Box::new(BooleanQuery::new(vec![
            (Occur::Must, Box::new(TermQuery::new(Term::from_field_text(self.fields.account, account), IndexRecordOption::Basic)) as Box<dyn Query>),
            (Occur::Must, Box::new(TermQuery::new(Term::from_field_text(self.fields.room, room), IndexRecordOption::Basic))),
        ])))
        .map_err(|e| format!("Failed to delete chat room: {e}"))?;
        self.commit(writer)
    }

    /// Search; returns one page of hits and the number of matches.
    pub fn search(&self, q: &ChatQuery) -> Result<(Vec<ChatHit>, usize), String> {
        let parsed = parse_query(&q.text);
        if parsed.mail_only {
            return Ok((Vec::new(), 0));
        }
        let f = &self.fields;
        let mut clauses: Vec<(Occur, Box<dyn Query>)> = Vec::new();
        if !parsed.text.trim().is_empty() {
            let mut parser = QueryParser::for_index(&self.index, vec![f.body, f.sender_name, f.filename, f.file_text]);
            parser.set_conjunction_by_default();
            // The message itself ranks above a mention deep in a file.
            parser.set_field_boost(f.file_text, 0.5);
            let (query, _errors) = parser.parse_query_lenient(&parsed.text);
            clauses.push((Occur::Must, query));
        }
        if let Some(name) = &parsed.filename {
            let parser = QueryParser::for_index(&self.index, vec![f.filename]);
            clauses.push((Occur::Must, parser.parse_query_lenient(name).0));
        }
        if clauses.is_empty() {
            clauses.push((Occur::Must, Box::new(AllQuery)));
        }
        let term = |field: Field, v: &str| -> Box<dyn Query> {
            Box::new(TermQuery::new(Term::from_field_text(field, v), IndexRecordOption::Basic))
        };
        if let Some(a) = &q.account {
            clauses.push((Occur::Must, term(f.account, a)));
        }
        if let Some(r) = &q.room {
            clauses.push((Occur::Must, term(f.room, r)));
        }
        if let Some(n) = &q.network {
            clauses.push((Occur::Must, term(f.network, n)));
        }
        for sender in q.sender.iter().chain(parsed.from.iter()) {
            if sender.starts_with('@') && sender.contains(':') {
                clauses.push((Occur::Must, term(f.sender, sender)));
            } else {
                let parser = QueryParser::for_index(&self.index, vec![f.sender_name]);
                clauses.push((Occur::Must, parser.parse_query_lenient(sender).0));
            }
        }
        let after = [q.after, parsed.after].into_iter().flatten().max();
        let before = [q.before, parsed.before].into_iter().flatten().min();
        if after.is_some() || before.is_some() {
            let lower = after.map_or(Bound::Unbounded, |t| Bound::Included(Term::from_field_i64(f.ts, t)));
            let upper = before.map_or(Bound::Unbounded, |t| Bound::Excluded(Term::from_field_i64(f.ts, t)));
            clauses.push((Occur::Must, Box::new(RangeQuery::new(lower, upper))));
        }
        let query = BooleanQuery::new(clauses);
        let limit = q.limit.clamp(1, MAX_LIMIT);
        let searcher = self.reader.searcher();
        let wanted = q.offset + limit;
        let (total, addresses) = if q.relevance {
            let (total, docs) = searcher
                .search(&query, &(Count, TopDocs::with_limit(wanted).order_by_score()))
                .map_err(|e| format!("Chat search failed: {e}"))?;
            (total, docs.into_iter().map(|(_, a)| a).collect::<Vec<_>>())
        } else {
            let (total, docs) = searcher
                .search(&query, &(Count, TopDocs::with_limit(wanted).order_by_fast_field::<i64>("ts", Order::Desc)))
                .map_err(|e| format!("Chat search failed: {e}"))?;
            (total, docs.into_iter().map(|(_, a)| a).collect::<Vec<_>>())
        };
        let highlighter = Highlighter::parse(&q.text);
        let mut hits = Vec::new();
        for address in addresses.into_iter().skip(q.offset) {
            let doc: TantivyDocument = searcher.doc(address).map_err(|e| format!("Failed to read a chat result: {e}"))?;
            hits.push(hit(self.read_doc(&doc), &highlighter));
        }
        Ok((hits, total))
    }
}

/// The document after `new` arrives where `old` was indexed: the newest
/// text wins; the message itself gives the time and sender.
fn merge(old: Option<ChatDoc>, new: ChatDoc) -> ChatDoc {
    let Some(old) = old else { return new };
    let newer_text = new.content_ts >= old.content_ts;
    let (mut out, text_from) = if new.is_edit {
        // An edit keeps what the message gave (time, sender, room facts).
        let mut base = old.clone();
        base.room_name = new.room_name.clone();
        (base, if newer_text { Some(new) } else { None })
    } else {
        // The message: its facts, the newer text.
        let mut base = new.clone();
        if !newer_text {
            base.body = old.body.clone();
            base.filename = old.filename.clone();
            base.msgtype = old.msgtype.clone();
            base.content_ts = old.content_ts;
        }
        base.is_edit = false;
        if base.file_text.is_none() {
            base.file_text = old.file_text.clone();
        }
        (base, None)
    };
    if let Some(edit) = text_from {
        out.body = edit.body;
        out.content_ts = edit.content_ts;
        if !edit.filename.is_empty() {
            out.filename = edit.filename;
        }
        if !edit.msgtype.is_empty() {
            out.msgtype = edit.msgtype;
        }
        if edit.file_text.is_some() {
            out.file_text = edit.file_text;
        }
    }
    out
}

fn first_chars(s: &str, n: usize) -> String {
    let collapsed = s.split_whitespace().collect::<Vec<_>>().join(" ");
    match collapsed.char_indices().nth(n) {
        Some((i, _)) => format!("{} …", &collapsed[..i]),
        None => collapsed,
    }
}

fn hit(d: ChatDoc, h: &Highlighter) -> ChatHit {
    let snippet = h.fragment(Target::Body, &d.body, SNIPPET_CHARS).unwrap_or_else(|| first_chars(&d.body, SNIPPET_CHARS));
    let file_snippet = d.file_text.as_deref().and_then(|t| h.fragment(Target::AttachmentText, t, SNIPPET_CHARS));
    let filename = (!d.filename.is_empty()).then(|| d.filename.clone());
    ChatHit {
        snippet_highlights: h.ranges(Target::Body, &snippet),
        sender_highlights: h.ranges(Target::From, &d.sender_name),
        filename_highlights: filename.as_deref().map(|n| h.ranges(Target::AttachmentName, n)).unwrap_or_default(),
        file_highlights: file_snippet.as_deref().map(|s| h.ranges(Target::AttachmentText, s)).unwrap_or_default(),
        account: d.account,
        room: d.room,
        room_name: d.room_name,
        network: (!d.network.is_empty()).then_some(d.network),
        event_id: d.event_id,
        sender: d.sender,
        sender_name: d.sender_name,
        own: d.own,
        ts: d.ts,
        msgtype: d.msgtype,
        snippet,
        filename,
        file_snippet,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn setup() -> (TempDir, ChatIndex) {
        let dir = TempDir::new().unwrap();
        let ix = ChatIndex::open(&dir.path().join("tantivy-chat"), Arc::default()).unwrap();
        (dir, ix)
    }

    fn msg(event: &str, ts: i64, body: &str) -> ChatDoc {
        ChatDoc {
            account: "main".into(),
            room: "!room:example.com".into(),
            room_name: "Anna".into(),
            network: "whatsapp".into(),
            event_id: event.into(),
            sender: "@anna:example.com".into(),
            sender_name: "Anna Example".into(),
            ts,
            msgtype: "m.text".into(),
            body: body.into(),
            content_ts: ts,
            ..Default::default()
        }
    }

    fn q(text: &str) -> ChatQuery {
        ChatQuery { text: text.into(), limit: 20, ..Default::default() }
    }

    fn ids(ix: &ChatIndex, query: &ChatQuery) -> Vec<String> {
        ix.search(query).unwrap().0.into_iter().map(|h| h.event_id).collect()
    }

    #[test]
    fn messages_are_found_newest_first_with_highlights() {
        let (_d, ix) = setup();
        ix.apply(vec![msg("$1", 1000, "the invoice is attached"), msg("$2", 2000, "another invoice today"), msg("$3", 3000, "lunch?")], &[])
            .unwrap();
        let (hits, total) = ix.search(&q("invoice")).unwrap();
        assert_eq!(total, 2);
        assert_eq!(hits.iter().map(|h| h.event_id.as_str()).collect::<Vec<_>>(), ["$2", "$1"]);
        assert_eq!(hits[1].snippet, "the invoice is attached");
        assert_eq!(hits[1].snippet_highlights, vec![[4, 11]]);
        assert_eq!(hits[0].network.as_deref(), Some("whatsapp"));
        // Both words must match.
        assert_eq!(ids(&ix, &q("invoice lunch")), Vec::<String>::new());
        // A bad query does not fail.
        assert!(ix.search(&q("invoice AND (")).is_ok());
    }

    #[test]
    fn edits_replace_the_text_in_any_order_and_redactions_delete() {
        let (_d, ix) = setup();
        let mut edit = msg("$1", 5000, "corrected text");
        edit.is_edit = true;
        edit.sender_name = String::new();
        // Read backwards: the edit before the message.
        ix.apply(vec![edit.clone()], &[]).unwrap();
        ix.apply(vec![msg("$1", 1000, "typo txet")], &[]).unwrap();
        assert_eq!(ids(&ix, &q("corrected")), ["$1"]);
        assert!(ids(&ix, &q("txet")).is_empty());
        let doc = ix.get("main", "$1").unwrap();
        assert_eq!((doc.ts, doc.sender_name.as_str(), doc.is_edit), (1000, "Anna Example", false));
        // Live order: the message, then the edit.
        ix.apply(vec![msg("$2", 1000, "first words")], &[]).unwrap();
        let mut e2 = msg("$2", 2000, "second words");
        e2.is_edit = true;
        ix.apply(vec![e2], &[]).unwrap();
        assert_eq!(ids(&ix, &q("second")), ["$2"]);
        assert!(ids(&ix, &q("first")).is_empty());
        assert_eq!(ix.get("main", "$2").unwrap().ts, 1000);
        // Redaction.
        ix.apply(vec![], &[("main".into(), "$2".into())]).unwrap();
        assert!(ids(&ix, &q("second")).is_empty());
        // In one batch: upsert then delete.
        ix.apply(vec![msg("$3", 1, "gone soon")], &[("main".into(), "$3".into())]).unwrap();
        assert!(ix.get("main", "$3").is_none());
    }

    #[test]
    fn file_text_is_searched_kept_and_reported() {
        let (_d, ix) = setup();
        let mut f = msg("$f", 1000, "");
        f.msgtype = "m.file".into();
        f.filename = "offer.pdf".into();
        ix.apply(vec![f.clone()], &[]).unwrap();
        assert!(ix.set_file_text("main", "$f", "Quarterly budget for the garden".into()).unwrap());
        // Indexed again (a restart's backfill) without the text: kept.
        ix.apply(vec![f], &[]).unwrap();
        let (hits, _) = ix.search(&q("budget")).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].file_snippet.as_deref(), Some("Quarterly budget for the garden"));
        assert_eq!(hits[0].file_highlights, vec![[10, 16]]);
        assert_eq!(hits[0].snippet, "");
        assert_eq!(ids(&ix, &q("filename:offer")), ["$f"]);
        assert_eq!(ix.search(&q("offer")).unwrap().0[0].filename_highlights, vec![[0, 5]]);
        assert!(!ix.set_file_text("main", "$missing", "x".into()).unwrap());
    }

    #[test]
    fn filters_and_paging() {
        let (_d, ix) = setup();
        let mut docs = Vec::new();
        for i in 0..30 {
            let mut d = msg(&format!("${i}"), i64::from(i) * 1000, "hello there");
            if i % 2 == 1 {
                d.account = "external".into();
                d.network = "matrix".into();
                d.room = "!other:example.org".into();
                d.sender = "@bob:example.org".into();
                d.sender_name = "Bob".into();
            }
            docs.push(d);
        }
        ix.apply(docs, &[]).unwrap();
        let page = |offset| ChatQuery { offset, limit: 10, ..q("hello") };
        let (first, total) = ix.search(&page(0)).unwrap();
        assert_eq!(total, 30);
        assert_eq!(first[0].event_id, "$29");
        let (third, _) = ix.search(&page(20)).unwrap();
        assert_eq!(third.len(), 10);
        assert_eq!(third[9].event_id, "$0");
        let count = |query: ChatQuery| ix.search(&query).unwrap().1;
        assert_eq!(count(ChatQuery { account: Some("external".into()), ..q("hello") }), 15);
        assert_eq!(count(ChatQuery { network: Some("matrix".into()), ..q("") }), 15);
        assert_eq!(count(ChatQuery { room: Some("!room:example.com".into()), ..q("") }), 15);
        assert_eq!(count(ChatQuery { sender: Some("@bob:example.org".into()), ..q("") }), 15);
        assert_eq!(count(q("from:bob hello")), 15);
        assert_eq!(count(ChatQuery { after: Some(10_000), before: Some(20_000), ..q("hello") }), 10);
        // Mail-only operators: no chat results.
        assert_eq!(count(q("in:inbox hello")), 0);
        ix.delete_account("external").unwrap();
        assert_eq!(count(q("hello")), 15);
    }

    #[test]
    fn queries_are_split_into_text_and_operators() {
        let p = parse_query("\"exact words\" from:anna after:2026-01-02 before:2026/02/01 filename:offer meet at 10:30");
        assert_eq!(p.text, "\"exact words\" meet at 10 30");
        assert_eq!(p.from.as_deref(), Some("anna"));
        assert_eq!(p.filename.as_deref(), Some("offer"));
        assert_eq!(p.after, Some(1_767_312_000_000));
        assert_eq!(p.before, Some(1_769_904_000_000));
        assert!(!p.mail_only);
        assert!(parse_query("has:attachment").mail_only);
        assert!(parse_query("hello -in:spam").mail_only);
    }

    #[test]
    fn an_index_with_another_schema_is_recreated() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("tantivy-chat");
        std::fs::create_dir_all(&path).unwrap();
        let mut b = Schema::builder();
        b.add_text_field("other", STRING);
        Index::create_in_dir(&path, b.build()).unwrap();
        let ix = ChatIndex::open(&path, Arc::default()).unwrap();
        ix.apply(vec![msg("$1", 1, "works")], &[]).unwrap();
        assert_eq!(ix.num_docs(), 1);
    }
}
