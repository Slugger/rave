//! Which connected account a message in the mailbox belongs to (the
//! per-account inbox, `messages.fetched_from`).
//!
//! Most mail addressed to a connected account never passes through Rave's
//! fetcher: it is forwarded, or an external fetcher (mbsync, Gmail's own
//! forwarding) delivers it into the same mailbox. And mail one account
//! forwards to another (a work address forwarding to Gmail) is fetched by
//! the second. What people expect is the address the mail was sent to, so a
//! message's source is, in this order:
//!
//! 1. the account it was addressed to in To, then Cc (header order); when
//!    the account that fetched it (the `X-Rave-Fetched-From` header Rave's
//!    fetcher adds) is among them, that one;
//! 2. else the account in `Delivered-To` / `X-Original-To` (Bcc, lists),
//!    again the fetching account when it is there, else the first (top to
//!    bottom, as the servers added them);
//! 3. else the account that fetched it;
//! 4. else "" (direct mail).
//!
//! An account's addresses are its login (when it is an address) and the
//! addresses of the identities that belong to it (`identities.account_id`).
//! They compare without case; for gmail.com and googlemail.com also without
//! dots and `+suffix` in the local part. An address that two accounts share
//! belongs to the older one (lower id). Only accounts that deliver into the
//! folder count (no "deliver to folder" of their own means the inbox), so a
//! message is never put under an account its folder does not list.
//!
//! What is stored is the account's name (`deliver::fetched_from_value`), as
//! the header carries it, so a rename moves both kinds of rows alike.

use std::collections::HashMap;

use rusqlite::Connection;

use crate::imap::types::{EmailAddress, ImapMessageHeader};

/// The folder whose old mail the sync worker classifies (the backfill), and
/// whose rows are classified again when an account's addresses change.
pub const BACKFILL_FOLDER: &str = "INBOX";

/// An address as accounts are matched by: lower case, without angle
/// brackets; Gmail addresses without dots and `+suffix`, as gmail.com.
pub fn normalize_address(address: &str) -> String {
    let a = address.trim().trim_start_matches('<').trim_end_matches('>').trim().to_lowercase();
    match a.rsplit_once('@') {
        Some((local, "gmail.com" | "googlemail.com")) => {
            let local = local.split('+').next().unwrap_or_default().replace('.', "");
            format!("{local}@gmail.com")
        }
        _ => a,
    }
}

/// What classifying a message needs, from the server's header fetch or the
/// cache.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SourceFacts {
    /// The `X-Rave-Fetched-From` value, "" without one.
    pub header: String,
    /// `Delivered-To` and `X-Original-To` values, top to bottom.
    pub delivered_to: Vec<String>,
    pub to: Vec<EmailAddress>,
    pub cc: Vec<EmailAddress>,
}

impl SourceFacts {
    /// From a fetched header; `None` when the server sent no header fields
    /// (the source stays unknown).
    pub fn from_header(h: &ImapMessageHeader) -> Option<Self> {
        let header = h.fetched_from.clone()?;
        Some(SourceFacts { header, delivered_to: h.delivered_to.clone(), to: h.to.clone(), cc: h.cc.clone() })
    }

    /// From the cache: the raw header block (when the body was opened) and
    /// the To/Cc columns (JSON lists of addresses; anything else as none).
    pub fn from_cache(raw_headers: Option<&str>, to_json: &str, cc_json: &str) -> Self {
        let raw = raw_headers.unwrap_or_default().as_bytes();
        let parse = |json: &str| serde_json::from_str::<Vec<EmailAddress>>(json).unwrap_or_default();
        SourceFacts {
            header: super::deliver::fetched_from_in(raw),
            delivered_to: envelope_recipients_in(raw),
            to: parse(to_json),
            cc: parse(cc_json),
        }
    }
}

/// The `Delivered-To` and `X-Original-To` addresses of a header block, top to
/// bottom (folded lines joined). Only the header section is read.
pub fn envelope_recipients_in(headers: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(headers);
    let mut fields: Vec<(String, String)> = Vec::new();
    for line in text.split('\n') {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            break;
        }
        if line.starts_with([' ', '\t']) {
            if let Some((_, value)) = fields.last_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            fields.push((name.trim().to_string(), value.trim().to_string()));
        }
    }
    fields
        .into_iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("Delivered-To") || name.eq_ignore_ascii_case("X-Original-To"))
        .map(|(_, value)| super::matching::sender_address(&value))
        .filter(|a| !a.is_empty())
        .collect()
}

/// The connected accounts' addresses for one folder.
#[derive(Debug, Clone, Default)]
pub struct SourceMatcher {
    /// Normalised address → the account's stored name.
    by_address: HashMap<String, String>,
}

impl SourceMatcher {
    /// The accounts that deliver into `folder`, with their logins and the
    /// addresses of their identities.
    pub fn load(conn: &Connection, folder: &str) -> Result<Self, String> {
        let accounts = crate::db::fetch_accounts::list_accounts(conn)?;
        let mut identities: HashMap<i64, Vec<String>> = HashMap::new();
        {
            let mut stmt = conn
                .prepare_cached("SELECT account_id, email FROM identities WHERE account_id IS NOT NULL ORDER BY id")
                .map_err(|e| format!("Failed to prepare account addresses: {e}"))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
                .map_err(|e| format!("Failed to query account addresses: {e}"))?;
            for row in rows {
                let (account, email) = row.map_err(|e| format!("Failed to read account address: {e}"))?;
                identities.entry(account).or_default().push(email);
            }
        }
        let mut accounts: Vec<_> = accounts.into_iter().filter(|a| a.delivers_into(folder)).collect();
        accounts.sort_by_key(|a| a.id);
        let mut matcher = SourceMatcher::default();
        for a in &accounts {
            let name = super::deliver::fetched_from_value(&a.name);
            let own = identities.get(&a.id).into_iter().flatten();
            for address in std::iter::once(&a.username).chain(own) {
                matcher.add(address, &name);
            }
        }
        Ok(matcher)
    }

    /// An account address (the first account to name it keeps it).
    pub fn add(&mut self, address: &str, name: &str) {
        if !address.contains('@') || name.is_empty() {
            return;
        }
        self.by_address.entry(normalize_address(address)).or_insert_with(|| name.to_string());
    }

    fn account_of(&self, address: &str) -> Option<&String> {
        self.by_address.get(&normalize_address(address))
    }

    /// A message's source (see the module docs): the account it was
    /// addressed to (the fetching one first), else the one that fetched it,
    /// else "" (direct).
    pub fn classify(&self, facts: &SourceFacts) -> String {
        let fetched = facts.header.as_str();
        let pick = |found: Vec<&String>| -> Option<String> {
            if !fetched.is_empty() && found.iter().any(|n| n.as_str() == fetched) {
                return Some(fetched.to_string());
            }
            found.first().map(|n| n.to_string())
        };
        let recipients = facts.to.iter().chain(&facts.cc).filter_map(|a| self.account_of(&a.address)).collect();
        if let Some(name) = pick(recipients) {
            return name;
        }
        let delivered = facts.delivered_to.iter().filter_map(|a| self.account_of(a)).collect();
        if let Some(name) = pick(delivered) {
            return name;
        }
        fetched.to_string()
    }
}

/// An account's addresses or folder changed (added, removed, its login or
/// identities changed): the inbox's sources become unknown again, for the
/// sync worker's backfill to classify anew
/// (`realtime::sync::restart_source_backfill`). All of them, since a message
/// another account fetched can belong to the changed one by its recipients.
/// `_account_names` is kept for the callers' record. Returns how many rows
/// were reset.
pub fn reclassify(conn: &Connection, _account_names: &[&str]) -> Result<usize, String> {
    conn.execute("UPDATE messages SET fetched_from = NULL WHERE folder = ?1 AND fetched_from IS NOT NULL", [BACKFILL_FOLDER])
        .map_err(|e| format!("Failed to reset message sources: {e}"))
}

/// The name of the connected account an identity belongs to, if any (an
/// identity's address is one of its account's addresses).
pub fn identity_account(conn: &Connection, identity_id: i64) -> Result<Option<String>, String> {
    let Some(identity) = crate::db::identities::get_identity(conn, identity_id)? else {
        return Ok(None);
    };
    let Some(account) = identity.account_id else {
        return Ok(None);
    };
    Ok(crate::db::fetch_accounts::get_account(conn, account)?.map(|a| a.name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(a: &str) -> EmailAddress {
        EmailAddress { name: None, address: a.to_string() }
    }

    fn matcher() -> SourceMatcher {
        let mut m = SourceMatcher::default();
        m.add("Work@Example.com", "Work");
        m.add("alias@example.net", "Work");
        m.add("first.last@gmail.com", "Gmail");
        m.add("other@example.org", "Other");
        // Already the older account's: stays with it.
        m.add("work@example.com", "Other");
        m
    }

    #[test]
    fn the_address_it_was_sent_to_beats_the_account_that_fetched_it() {
        // A work address forwarding to Gmail: fetched by the Gmail account,
        // addressed to the work account.
        let forwarded = SourceFacts { header: "Gmail".into(), delivered_to: vec!["first.last@gmail.com".into()], to: vec![addr("work@example.com")], cc: vec![] };
        assert_eq!(matcher().classify(&forwarded), "Work");
        // Addressed to both: the fetching account keeps it.
        let both = SourceFacts { header: "Gmail".into(), to: vec![addr("work@example.com"), addr("first.last@gmail.com")], ..Default::default() };
        assert_eq!(matcher().classify(&both), "Gmail");
        // Not addressed to any account (a list, Bcc): Delivered-To, else the fetcher.
        let list = SourceFacts { header: "Fetched".into(), to: vec![addr("list@example.org")], ..Default::default() };
        assert_eq!(matcher().classify(&list), "Fetched");
        let bcc = SourceFacts { header: "Gmail".into(), delivered_to: vec!["first.last@gmail.com".into(), "work@example.com".into()], to: vec![addr("list@example.org")], ..Default::default() };
        assert_eq!(matcher().classify(&bcc), "Gmail");
    }

    #[test]
    fn to_and_cc_come_before_delivered_to() {
        let facts = SourceFacts { delivered_to: vec!["me@example.com".into(), "other@example.org".into()], to: vec![addr("work@example.com")], ..Default::default() };
        assert_eq!(matcher().classify(&facts), "Work");
        let only_delivered = SourceFacts { delivered_to: vec!["me@example.com".into(), "other@example.org".into()], to: vec![addr("me@example.com")], ..Default::default() };
        assert_eq!(matcher().classify(&only_delivered), "Other");
        // X-Original-To counts the same, read from raw headers.
        let raw = b"Delivered-To: me@example.com\r\nX-Original-To:\r\n <ALIAS@example.net>\r\nTo: friend@example.org\r\n\r\nDelivered-To: body@example.org\r\n";
        assert_eq!(envelope_recipients_in(raw), vec!["me@example.com".to_string(), "alias@example.net".to_string()]);
        assert_eq!(matcher().classify(&SourceFacts::from_cache(Some(std::str::from_utf8(raw).unwrap()), "[]", "[]")), "Work");
    }

    #[test]
    fn to_and_cc_match_case_insensitively_first_in_header_order() {
        let m = matcher();
        let to = |list: &[&str], cc: &[&str]| SourceFacts { to: list.iter().map(|a| addr(a)).collect(), cc: cc.iter().map(|a| addr(a)).collect(), ..Default::default() };
        assert_eq!(m.classify(&to(&["friend@example.com", "WORK@EXAMPLE.COM"], &[])), "Work");
        assert_eq!(m.classify(&to(&["friend@example.com"], &["Other@Example.org"])), "Other");
        // Several accounts: the first To address, then Cc, in header order.
        assert_eq!(m.classify(&to(&["other@example.org", "work@example.com"], &[])), "Other");
        assert_eq!(m.classify(&to(&["friend@example.com"], &["work@example.com", "other@example.org"])), "Work");
        assert_eq!(m.classify(&to(&["work@example.com"], &["other@example.org"])), "Work");
        // An identity's address counts as the account's.
        assert_eq!(m.classify(&to(&["alias@example.net"], &[])), "Work");
    }

    #[test]
    fn no_match_is_direct() {
        let facts = SourceFacts { delivered_to: vec!["me@example.com".into()], to: vec![addr("me@example.com")], cc: vec![addr("work@example.com.evil.example")], ..Default::default() };
        assert_eq!(matcher().classify(&facts), "");
        assert_eq!(SourceMatcher::default().classify(&SourceFacts { to: vec![addr("work@example.com")], ..Default::default() }), "");
    }

    #[test]
    fn gmail_addresses_ignore_dots_and_plus_suffixes() {
        assert_eq!(normalize_address("<First.Last+news@GoogleMail.com>"), "firstlast@gmail.com");
        assert_eq!(normalize_address("first.last+x@example.com"), "first.last+x@example.com");
        let facts = SourceFacts { to: vec![addr("firstlast+lists@googlemail.com")], ..Default::default() };
        assert_eq!(matcher().classify(&facts), "Gmail");
    }

    #[test]
    fn cached_columns_are_used_when_raw_headers_are_missing() {
        let to = serde_json::to_string(&vec![addr("work@example.com")]).unwrap();
        assert_eq!(matcher().classify(&SourceFacts::from_cache(None, &to, "")), "Work");
        assert_eq!(matcher().classify(&SourceFacts::from_cache(None, "", "")), "");
    }
}
