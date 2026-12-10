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

/// Whether a chat room's unread messages count on the Chat icon and the app
/// badge (as `frontend/src/lib/chatBadge.ts`; both tested against
/// `chatBadge.cases.json`): not muted in Matrix, not low priority, and not on
/// a network whose notifications are off (Settings → Chat; `None` is a
/// Matrix room not bridged, `matrix`).
#[cfg_attr(not(feature = "matrix"), allow(dead_code))]
pub fn chat_room_counts(muted: bool, low_priority: bool, network: Option<&str>, muted_networks: &[String]) -> bool {
    let network = network.unwrap_or("matrix").to_lowercase();
    !muted && !low_priority && !muted_networks.contains(&network)
}

/// A chat room's unread count as its row shows it.
#[cfg_attr(not(feature = "matrix"), allow(dead_code))]
pub fn chat_room_unread(unread: u64, notifications: u64) -> u64 {
    unread.max(notifications)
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

    #[derive(Deserialize)]
    struct ChatCases {
        cases: Vec<ChatCase>,
    }

    #[derive(Deserialize)]
    struct ChatCase {
        why: String,
        muted_networks: Vec<String>,
        rooms: Vec<ChatRoom>,
        unread: u64,
    }

    #[derive(Deserialize)]
    struct ChatRoom {
        network: Option<String>,
        #[serde(default)]
        muted: bool,
        #[serde(default)]
        low_priority: bool,
        unread: u64,
        notifications: u64,
    }

    #[test]
    fn chat_count_agrees_with_the_web_app() {
        let cases: ChatCases =
            serde_json::from_str(include_str!("../../frontend/src/lib/__tests__/chatBadge.cases.json")).unwrap();
        assert!(!cases.cases.is_empty());
        for case in cases.cases {
            let n: u64 = case
                .rooms
                .iter()
                .filter(|r| chat_room_counts(r.muted, r.low_priority, r.network.as_deref(), &case.muted_networks))
                .map(|r| chat_room_unread(r.unread, r.notifications))
                .sum();
            assert_eq!(n, case.unread, "{}", case.why);
        }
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
