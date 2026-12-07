//! The identity to reply from, as the web picks it: a port of
//! `replyIdentityId` in frontend/src/lib/replyIdentity.ts, case for case, so
//! an agent's reply draft goes out from the address a human's reply would.
//!
//! 1. an identity whose address is in To or Cc;
//! 2. the same with sub-addresses dropped (`anna+news@` → `anna@`);
//! 3. the identity of the connected account that fetched the message
//!    (`X-Rave-Fetched-From`): the one with the account's own address, else
//!    the account's first, else any with that address;
//! 4. `None`: the default identity.

use crate::db::identities::Identity;

/// A connected account, as far as the reply identity goes.
pub struct ReplyAccount {
    pub id: i64,
    pub name: String,
    pub username: String,
}

/// `anna+news@example.com` → `anna@example.com` (lower case).
pub fn strip_plus(email: &str) -> String {
    let lower = email.trim().to_lowercase();
    let Some(at) = lower.rfind('@') else { return lower };
    let (local, domain) = lower.split_at(at);
    match local.find('+') {
        Some(plus) => format!("{}{domain}", &local[..plus]),
        None => lower,
    }
}

/// The first value of a header in a raw header block (folded lines joined),
/// matched without regard to case, as `extractHeader` in the web.
pub fn extract_header(raw_headers: &str, name: &str) -> Option<String> {
    let mut unfolded = String::with_capacity(raw_headers.len());
    for line in raw_headers.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.starts_with([' ', '\t']) && !unfolded.is_empty() {
            unfolded.push(' ');
            unfolded.push_str(line.trim_start());
        } else {
            if !unfolded.is_empty() {
                unfolded.push('\n');
            }
            unfolded.push_str(line);
        }
    }
    unfolded.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        (key.eq_ignore_ascii_case(name)).then(|| value.trim().to_string()).filter(|v| !v.is_empty())
    })
}

pub fn reply_identity_id(
    recipients: &[String],
    raw_headers: Option<&str>,
    identities: &[Identity],
    accounts: &[ReplyAccount],
) -> Option<i64> {
    if identities.is_empty() {
        return None;
    }
    let recipients: Vec<String> = recipients.iter().map(|a| a.trim().to_lowercase()).collect();

    if let Some(i) = identities.iter().find(|i| recipients.contains(&i.email.trim().to_lowercase())) {
        return Some(i.id);
    }

    let stripped: Vec<String> = recipients.iter().map(|r| strip_plus(r)).collect();
    if let Some(i) = identities.iter().find(|i| stripped.contains(&strip_plus(&i.email))) {
        return Some(i.id);
    }

    let fetched_from = raw_headers.and_then(|h| extract_header(h, "X-Rave-Fetched-From"))?;
    let account = accounts.iter().find(|a| crate::fetch::deliver::fetched_from_value(&a.name) == fetched_from)?;
    let own = account.username.to_lowercase();
    let of_account: Vec<&Identity> = identities.iter().filter(|i| i.account_id == Some(account.id)).collect();
    of_account
        .iter()
        .find(|i| i.email.to_lowercase() == own)
        .or_else(|| of_account.first())
        .copied()
        .or_else(|| identities.iter().find(|i| i.email.to_lowercase() == own))
        .map(|i| i.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identity(id: i64, email: &str, account_id: Option<i64>) -> Identity {
        Identity {
            id,
            display_name: String::new(),
            email: email.into(),
            signature_html: String::new(),
            is_default: id == 1,
            created_at: String::new(),
            updated_at: String::new(),
            account_id,
            reply_to: String::new(),
        }
    }

    fn ids() -> Vec<Identity> {
        vec![
            identity(1, "anna@example.com", None),
            identity(2, "support@example.com", None),
            identity(3, "anna@other.example", Some(7)),
            identity(4, "sales@other.example", Some(7)),
        ]
    }

    // The same cases as frontend/src/lib/__tests__ for replyIdentityId.
    #[test]
    fn an_identity_among_the_recipients_wins() {
        let to = vec!["Support@Example.com".to_string()];
        assert_eq!(reply_identity_id(&to, None, &ids(), &[]), Some(2));
    }

    #[test]
    fn sub_addresses_are_dropped_next() {
        let to = vec!["support+tickets@example.com".to_string()];
        assert_eq!(reply_identity_id(&to, None, &ids(), &[]), Some(2));
    }

    #[test]
    fn the_fetching_account_decides_otherwise() {
        let accounts = [ReplyAccount { id: 7, name: "Other mail".into(), username: "anna@other.example".into() }];
        let headers = "X-Rave-Fetched-From: Other mail\r\nSubject: Hi\r\n";
        let to = vec!["list@lists.example".to_string()];
        assert_eq!(reply_identity_id(&to, Some(headers), &ids(), &accounts), Some(3));
        let accounts = [ReplyAccount { id: 7, name: "Other mail".into(), username: "nobody@other.example".into() }];
        assert_eq!(reply_identity_id(&to, Some(headers), &ids(), &accounts), Some(3), "the account's first identity");
        assert_eq!(reply_identity_id(&to, None, &ids(), &accounts), None, "the default");
        assert_eq!(reply_identity_id(&to, Some(headers), &[], &accounts), None);
    }

    #[test]
    fn headers_are_found_folded_and_in_any_case() {
        let raw = "Subject: A\r\nmessage-id:\r\n <x@example.com>\r\nTo: b@example.com\r\n";
        assert_eq!(extract_header(raw, "Message-ID").as_deref(), Some("<x@example.com>"));
        assert_eq!(extract_header(raw, "References"), None);
        assert_eq!(strip_plus("A+b@Example.com"), "a@example.com");
    }
}
