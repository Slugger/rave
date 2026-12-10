//! The unread count on the app badge, as the web app counts it for the tab,
//! favicon and app icon (`frontend/src/lib/unreadBadge.ts`): every subscribed
//! folder except spam and trash, by special-use attribute or, for servers
//! without one, by name, and except drafts and sent (by special-use attribute). Both are tested against the same cases
//! (`frontend/src/lib/__tests__/unreadBadge.cases.json`).

use crate::db::folders::CachedFolder;

const SKIP_ATTRIBUTES: [&str; 4] = ["\\junk", "\\trash", "\\drafts", "\\sent"];
const SKIP_NAMES: [&str; 3] = ["spam", "junk", "trash"];

/// Whether the folder's unread mail counts (and "mark all as read" marks it).
pub fn counts(f: &CachedFolder) -> bool {
    if !f.is_subscribed {
        return false;
    }
    // `flags` is the attributes list the folder API splits on ','.
    if f.flags.split(',').any(|a| SKIP_ATTRIBUTES.contains(&a.trim().to_lowercase().as_str())) {
        return false;
    }
    let delimiter = f.delimiter.as_deref().unwrap_or("/");
    let name = f.name.to_lowercase();
    let leaf = if delimiter.is_empty() { name.as_str() } else { name.rsplit(delimiter).next().unwrap_or("") };
    !SKIP_NAMES.contains(&name.as_str()) && !SKIP_NAMES.contains(&leaf)
}

pub fn total_unread(folders: &[CachedFolder]) -> u32 {
    folders.iter().filter(|f| counts(f)).map(|f| f.unread_count).sum()
}

/// The user's count from their cache (fresh per-folder counts first): what
/// `/api/badge` answers and push payloads carry as `unread`.
pub async fn count(pool: &crate::db::pool::DbPoolManager, user_hash: &str) -> Result<u32, String> {
    crate::db::pool::with_user_db(pool, user_hash, |conn| {
        crate::db::folders::refresh_unread_counts(conn)?;
        Ok(total_unread(&crate::db::folders::get_all_folders(conn)?))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        why: String,
        folders: Vec<Folder>,
        unread: u32,
    }

    #[derive(Deserialize)]
    struct Folder {
        name: String,
        delimiter: Option<String>,
        attributes: Vec<String>,
        is_subscribed: bool,
        unread_count: u32,
    }

    #[test]
    fn agrees_with_the_web_app() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../frontend/src/lib/__tests__/unreadBadge.cases.json")).unwrap();
        assert!(!cases.cases.is_empty());
        for case in cases.cases {
            let folders: Vec<CachedFolder> = case
                .folders
                .into_iter()
                .map(|f| CachedFolder {
                    name: f.name,
                    delimiter: f.delimiter,
                    parent: None,
                    flags: f.attributes.join(","),
                    is_subscribed: f.is_subscribed,
                    total_count: 100,
                    unread_count: f.unread_count,
                    uid_validity: 1,
                    highest_modseq: 0,
                })
                .collect();
            assert_eq!(total_unread(&folders), case.unread, "{}", case.why);
        }
    }
}
