//! Names for people a network only knows by number. A bridge names its ghost
//! (and so a DM portal) after what the network gives: WhatsApp's push name,
//! else the phone number, until the person writes. The name the user saved in
//! their phone stays on the phone (the bridge could use it, but ghosts are
//! shared by every user of the server). So a name that is a phone number is
//! looked up in the user's own Rave contacts, which no one else sees.

use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::Mutex;

use crate::db;

/// The contacts are read again after this long.
const REFRESH: Duration = Duration::from_secs(300);
/// Fewest digits for a number to be matched by its end alone (a national
/// number against an international one).
const MIN_SUFFIX: usize = 7;

/// A phone number as digits; `intl` when written with `+` or `00`.
#[derive(Debug, Clone, PartialEq)]
struct Number {
    digits: String,
    intl: bool,
}

/// The number a name or a contact's phone is, or `None` when it is not one
/// (anything but digits, `+`, spaces and `-./()`, or fewer than seven digits).
fn number(s: &str) -> Option<Number> {
    let s = s.trim();
    if !s.chars().all(|c| c.is_ascii_digit() || c.is_whitespace() || matches!(c, '+' | '-' | '.' | '/' | '(' | ')')) {
        return None;
    }
    let digits: String = s.chars().filter(char::is_ascii_digit).collect();
    let (digits, intl) = match digits.strip_prefix("00") {
        Some(rest) if !s.starts_with('+') => (rest.to_string(), true),
        _ => (digits, s.starts_with('+')),
    };
    (digits.len() >= MIN_SUFFIX).then_some(Number { digits, intl })
}

/// Whether two numbers are the same: equal when both are international,
/// else the national one (trunk `0` dropped) ends the other.
fn same(a: &Number, b: &Number) -> bool {
    if a.intl && b.intl {
        return a.digits == b.digits;
    }
    let (x, y) = (a.digits.trim_start_matches('0'), b.digits.trim_start_matches('0'));
    let (short, long) = if x.len() <= y.len() { (x, y) } else { (y, x) };
    short.len() >= MIN_SUFFIX && long.ends_with(short)
}

/// The contact name for `name` when it is a phone number one of `contacts`
/// has; the first such contact (they come sorted by name).
fn lookup(contacts: &[(Number, String)], name: &str) -> Option<String> {
    let n = number(name)?;
    contacts.iter().find(|(c, _)| same(c, &n)).map(|(_, name)| name.clone())
}

/// Contact numbers with the contact's name.
type Numbers = Arc<Vec<(Number, String)>>;

/// One user's contacts by number, read lazily and kept for [`REFRESH`].
pub struct ContactNames {
    user: String,
    db: Arc<db::pool::DbPoolManager>,
    cache: Mutex<Option<(Instant, Numbers)>>,
}

impl ContactNames {
    pub fn new(user: &str, db: Arc<db::pool::DbPoolManager>) -> Self {
        Self { user: user.to_string(), db, cache: Mutex::new(None) }
    }

    async fn contacts(&self) -> Numbers {
        let mut cache = self.cache.lock().await;
        if let Some((at, c)) = cache.as_ref()
            && at.elapsed() < REFRESH
        {
            return c.clone();
        }
        let list = match db::pool::with_user_db(&self.db, &self.user, db::contacts::names_with_phones).await {
            Ok(rows) => rows
                .into_iter()
                .flat_map(|(name, phones)| phones.into_iter().filter_map(|p| number(&p)).map(move |n| (n, name.clone())))
                .collect(),
            Err(e) => {
                tracing::debug!(error = %e, "Matrix: contacts for names");
                Vec::new()
            }
        };
        let list = Arc::new(list);
        *cache = Some((Instant::now(), list.clone()));
        list
    }

    /// `name`, or the user's contact name for it when it is a phone number.
    pub async fn resolve(&self, name: String) -> String {
        if number(&name).is_none() {
            return name;
        }
        lookup(&self.contacts().await, &name).unwrap_or(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_counts_as_a_number() {
        assert_eq!(number("+46 70 000 00 01"), Some(Number { digits: "46700000001".into(), intl: true }));
        assert_eq!(number("0046-70-000 00 01"), Some(Number { digits: "46700000001".into(), intl: true }));
        assert_eq!(number("070-000 00 01"), Some(Number { digits: "0700000001".into(), intl: false }));
        assert_eq!(number("Anna"), None);
        assert_eq!(number("+46 70∙∙∙∙∙01"), None, "a redacted number");
        assert_eq!(number("112"), None);
        assert_eq!(number("Anna 0700000001"), None);
    }

    #[test]
    fn numbers_match_however_written() {
        let contacts = vec![
            (number("070-000 00 01").unwrap(), "Anna".to_string()),
            (number("+1 555 010 0002").unwrap(), "Bob".to_string()),
        ];
        assert_eq!(lookup(&contacts, "+46 70 000 00 01").as_deref(), Some("Anna"));
        assert_eq!(lookup(&contacts, "+46700000001").as_deref(), Some("Anna"));
        assert_eq!(lookup(&contacts, "+15550100002").as_deref(), Some("Bob"));
        // Another country's number with the same ending is not Bob when both are international.
        assert_eq!(lookup(&contacts, "+44 555 010 0002"), None);
        assert_eq!(lookup(&contacts, "+46 70 000 00 09"), None);
        assert_eq!(lookup(&contacts, "Anna"), None);
    }
}
