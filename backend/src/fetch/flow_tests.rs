//! Fetching, delivery, cleanup and spam report-back against the in-memory
//! remote server (`fake.rs`) and the mock local IMAP client.

use std::sync::Arc;
use std::time::Duration;

use super::cycle::run_account;
use super::fake::{service, service_with, FakeRemote};
use super::*;
use crate::db::fetch_accounts::{self as fa, AccountFields};
use crate::db::folders::UpsertFolderParams;
use crate::db::messages::UpsertMessageParams;
use crate::imap::client::mock::MockImapClient;

const USER: &str = "ab12cd";

struct Env {
    _tmp: tempfile::TempDir,
    db: Arc<db::pool::DbPoolManager>,
}

fn env() -> Env {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_str().unwrap().to_string();
    crate::auth::user_data::provision_user_data(&dir, USER).unwrap();
    let db = Arc::new(db::pool::DbPoolManager::new(dir, 2, Duration::from_secs(600), 10));
    Env { _tmp: tmp, db }
}

fn local_creds() -> ImapCredentials {
    ImapCredentials { host: "mail.here".into(), port: 993, tls: true, email: "anna@here".into(), password: "pw".into() }
}

fn fields(fetch_spam: bool, backfill: Option<u32>) -> AccountFields {
    AccountFields {
        name: "Gmail".into(),
        host: "imap.example.com".into(),
        port: 993,
        security: "tls".into(),
        username: "anna@gmail.example".into(),
        auth: "password".into(),
        fetch_spam,
        enabled: true,
        apply_filters: true,
        cleanup_days: None,
        backfill_days: backfill,
        local_login: "anna@here".into(),
    }
}

async fn add_account(svc: &FetchService, f: AccountFields) -> fa::FetchAccount {
    let sealed = svc.seal(b"secret");
    let created = now() - 3600;
    let id = db::pool::with_user_db(&svc.db, USER, move |c| fa::insert_account(c, &f, &sealed, created)).await.unwrap();
    svc.load(USER, id).await.unwrap()
}

async fn ledger(svc: &FetchService) -> Vec<(String, String, String)> {
    db::pool::with_user_db(&svc.db, USER, |c| {
        let mut st = c.prepare("SELECT remote_folder, message_key, result FROM fetch_ledger ORDER BY id").unwrap();
        Ok(st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(Result::unwrap).collect())
    })
    .await
    .unwrap()
}

/// A message in Rave's cache of the mailbox here.
async fn cache(svc: &FetchService, folder: &'static str, uid: u32, message_id: &'static str) {
    db::pool::with_user_db(&svc.db, USER, move |c| {
        let flags = if folder == "Junk" { "\\Junk" } else { "" };
        let known: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM folders WHERE name = ?1)", [folder], |r| r.get(0)).unwrap();
        if !known {
            db::folders::upsert_folder(c, UpsertFolderParams { name: folder, delimiter: Some("/"), parent: None, flags_csv: flags, is_subscribed: true, total_count: 0, unread_count: 0, uid_validity: 1, highest_modseq: 0 })?;
        }
        db::messages::upsert_message(c, folder, uid, UpsertMessageParams { message_id: Some(message_id), in_reply_to: None, references_header: None, subject: "s", from_address: "a@b", from_name: "A", to_json: "[]", cc_json: "[]", date: "2026-01-01T00:00:00Z", date_epoch: 1, flags_csv: "", size: 10, has_attachments: false, snippet: "", reaction: None })
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn first_connection_fetches_only_new_mail_and_appends_with_internaldate() {
    let e = env();
    let remote = FakeRemote::new();
    remote.add("INBOX", Some("<old1@x>"), "Old", 3, &[]);
    remote.add("INBOX", Some("<old2@x>"), "Old", 1, &["\\Seen"]);
    let local = Arc::new(MockImapClient::new());
    let svc = service_with(Arc::clone(&e.db), remote.clone(), None, local.clone());
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(false, None)).await;

    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!(r.fetched, 0, "mail already there is left alone");
    assert!(local.appended_dated.lock().unwrap().is_empty());

    remote.add("INBOX", Some("<new@x>"), "New", 0, &["\\Seen", "\\Deleted"]);
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!(r.fetched, 1);
    let appended = local.appended_dated.lock().unwrap().clone();
    assert_eq!(appended.len(), 1);
    let (folder, raw, flags, date) = &appended[0];
    assert_eq!(folder, "INBOX");
    assert!(raw.starts_with(b"X-Rave-Fetched-From: Gmail\r\nFrom: Sender"));
    assert_eq!(flags, &vec!["\\Seen".to_string()], "only \\Seen, \\Flagged and \\Answered carry over");
    let d = date.as_deref().unwrap();
    assert!(d.starts_with('"') && d.ends_with('"') && d.len() == 28, "INTERNALDATE kept: {d}");
    assert_eq!(ledger(&svc).await, vec![("INBOX".into(), "<new@x>".into(), "append".into())]);

    // Nothing new: nothing fetched again.
    assert_eq!(run_account(&svc, USER, &account).await.unwrap(), cycle::Report::default());
    // Status counts today's mail.
    assert_eq!(db::pool::with_user_db(&svc.db, USER, move |c| Ok(fa::fetched_since(c, account.id, 0))).await.unwrap(), 1);
}

#[tokio::test]
async fn ledger_dedups_by_message_id_and_hash_also_across_uidvalidity() {
    let e = env();
    let remote = FakeRemote::new();
    let local = Arc::new(MockImapClient::new());
    let svc = service_with(Arc::clone(&e.db), remote.clone(), None, local.clone());
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(false, None)).await;
    run_account(&svc, USER, &account).await.unwrap();

    remote.add("INBOX", Some("<a@x>"), "A", 0, &[]);
    remote.add("INBOX", None, "No id", 0, &[]);
    assert_eq!(run_account(&svc, USER, &account).await.unwrap().fetched, 2);
    // The same Message-ID again (a resend, or the copy a spam report brings back).
    remote.add("INBOX", Some("<a@x>"), "A again", 0, &[]);
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!((r.fetched, r.skipped), (0, 1));

    // The server renumbers the folder: nothing comes twice, new mail still comes.
    remote.renumber("INBOX");
    remote.add("INBOX", Some("<b@x>"), "B", 0, &[]);
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!(r.fetched, 1);
    assert!(r.skipped >= 2);
    let keys: Vec<String> = ledger(&svc).await.into_iter().map(|l| l.1).collect();
    assert_eq!(keys.len(), 3);
    assert!(keys.iter().any(|k| k.starts_with("hash:")));
    assert_eq!(local.appended_dated.lock().unwrap().len(), 3);
}

#[tokio::test]
async fn backfill_skips_mail_already_here() {
    let e = env();
    let remote = FakeRemote::new();
    remote.add("INBOX", Some("<here@x>"), "Already here", 2, &[]);
    remote.add("INBOX", Some("<elsewhere@x>"), "Only there", 2, &[]);
    remote.add("INBOX", Some("<searched@x>"), "Here, not cached", 2, &[]);
    remote.add("INBOX", Some("<ancient@x>"), "Too old", 30, &[]);
    // "Archive" is not fully cached: its Message-IDs are searched on the server.
    let local = Arc::new(MockImapClient::new().with_server_message_id("Archive", "<searched@x>"));
    let svc = service_with(Arc::clone(&e.db), remote.clone(), None, local.clone());
    svc.note_session(USER, local_creds());
    cache(&svc, "INBOX", 1, "<here@x>").await;
    db::pool::with_user_db(&svc.db, USER, |c| db::folders::upsert_folder(c, UpsertFolderParams { name: "Archive", delimiter: Some("/"), parent: None, flags_csv: "", is_subscribed: true, total_count: 5, unread_count: 0, uid_validity: 1, highest_modseq: 0 })).await.unwrap();

    let account = add_account(&svc, fields(false, Some(7))).await;
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!((r.fetched, r.skipped), (1, 2));
    let appended = local.appended_dated.lock().unwrap().clone();
    assert!(String::from_utf8_lossy(&appended[0].1).contains("Only there"));
    let results: Vec<_> = ledger(&svc).await.into_iter().map(|l| (l.1, l.2)).collect();
    assert!(results.contains(&("<here@x>".into(), "local".into())));
    assert!(results.contains(&("<searched@x>".into(), "local".into())));
    // Done once: the request is cleared.
    assert!(svc.load(USER, account.id).await.unwrap().backfill_days.is_none());
}

#[tokio::test]
async fn delivers_over_lmtp_and_spam_by_append_to_junk() {
    let e = env();
    let (port, mut rx) = lmtp::tests::fake_server("250 2.0.0 Saved\r\n").await;
    let remote = FakeRemote::gmail();
    let local = Arc::new(MockImapClient::new());
    let lmtp = LmtpTarget { host: "127.0.0.1".into(), port, recipient: "{login}".into() };
    let svc = service_with(Arc::clone(&e.db), remote.clone(), Some(lmtp), local.clone());
    svc.note_session(USER, local_creds());
    cache(&svc, "Junk", 1, "<unrelated@x>").await;
    let account = add_account(&svc, fields(true, None)).await;
    run_account(&svc, USER, &account).await.unwrap();

    remote.add("INBOX", Some("<ham@x>"), "Ham", 0, &[]);
    remote.add("[Gmail]/Spam", Some("<spam@x>"), "Spam", 0, &[]);
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!(r.fetched, 2);
    let (commands, data) = rx.recv().await.unwrap();
    assert!(commands.contains(&"RCPT TO:<anna@here>".to_string()));
    assert!(data.starts_with(b"X-Rave-Fetched-From: Gmail\r\n"));
    let appended = local.appended_dated.lock().unwrap().clone();
    assert_eq!(appended.len(), 1);
    assert_eq!(appended[0].0, "Junk", "remote spam goes to Junk, past the filters");
    let results: Vec<_> = ledger(&svc).await.into_iter().map(|l| (l.0, l.2)).collect();
    assert!(results.contains(&("INBOX".into(), "lmtp".into())));
    assert!(results.contains(&("[Gmail]/Spam".into(), "append".into())));
}

#[tokio::test]
async fn without_lmtp_or_a_login_mail_waits() {
    let e = env();
    let remote = FakeRemote::new();
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    let account = add_account(&svc, fields(false, None)).await;
    run_account(&svc, USER, &account).await.unwrap();
    remote.add("INBOX", Some("<w@x>"), "Waits", 0, &[]);
    let err = run_account(&svc, USER, &account).await.unwrap_err();
    assert_eq!(err.code, codes::NEEDS_LOGIN);
    assert!(ledger(&svc).await.is_empty());
    // Once a login is at hand it comes.
    svc.note_session(USER, local_creds());
    assert_eq!(run_account(&svc, USER, &account).await.unwrap().fetched, 1);
}

#[tokio::test]
async fn wrong_password_is_reported() {
    let e = env();
    let remote = FakeRemote::new();
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    let account = add_account(&svc, fields(false, None)).await;
    remote.state.lock().unwrap().password = "changed".into();
    let err = svc.fetch_now(USER, account.id).await.unwrap_err();
    assert!(err.is_auth());
    let a = svc.load(USER, account.id).await.unwrap();
    assert_eq!(a.last_error_code.as_deref(), Some(codes::AUTH_FAILED));
}

#[tokio::test]
async fn gmail_cleanup_moves_known_mail_from_all_mail_to_trash() {
    let e = env();
    let remote = FakeRemote::gmail();
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(false, None)).await;
    // Fetched by Rave (in the ledger), whatever happened to it here since.
    let fetched = remote.add("[Gmail]/All Mail", Some("<fetched@x>"), "Fetched", 20, &[]);
    let entry = fa::LedgerEntry { account_id: account.id, remote_folder: "INBOX".into(), remote_uid: 1, uid_validity: 1, message_key: "<fetched@x>".into(), size: 1, fetched_at: 0, result: "append".into() };
    db::pool::with_user_db(&svc.db, USER, move |c| fa::ledger_insert(c, &entry)).await.unwrap();
    // Here from the old scripts (in the cache).
    let local = remote.add("[Gmail]/All Mail", Some("<local@x>"), "Local", 20, &[]);
    cache(&svc, "INBOX", 1, "<local@x>").await;
    // Sent from Gmail's web mail: never reached this server.
    remote.add("[Gmail]/All Mail", Some("<websent@x>"), "Sent on the web", 20, &[]);
    remote.add("[Gmail]/All Mail", None, "No id", 20, &[]);
    // Too young.
    remote.add("[Gmail]/All Mail", Some("<young@x>"), "Young", 2, &[]);
    cache(&svc, "INBOX", 2, "<young@x>").await;

    let p = svc.cleanup_now(USER, account.id, 7, false).await.unwrap();
    assert_eq!(p.folders, vec!["[Gmail]/All Mail".to_string()]);
    assert_eq!(p.trash.as_deref(), Some("[Gmail]/Trash"));
    assert_eq!((p.by_ledger, p.by_local, p.kept, p.moved), (1, 1, 2, 0));
    assert_eq!(p.kept_examples.len(), 2);
    assert!(remote.state.lock().unwrap().moves.is_empty(), "a preview moves nothing");

    let p = svc.cleanup_now(USER, account.id, 7, true).await.unwrap();
    assert_eq!(p.moved, 2);
    {
        let s = remote.state.lock().unwrap();
        assert_eq!(s.moves, vec![("[Gmail]/All Mail".to_string(), vec![fetched, local], "[Gmail]/Trash".to_string())]);
        assert_eq!(s.folders["[Gmail]/All Mail"].messages.len(), 3);
        assert_eq!(s.folders["[Gmail]/Trash"].messages.len(), 2);
        assert!(s.deletes.is_empty());
    }
    assert_eq!(svc.load(USER, account.id).await.unwrap().last_cleanup_moved, Some(2));
}

#[tokio::test]
async fn cleanup_without_all_mail_uses_inbox_and_sent_and_deletes_without_trash() {
    let e = env();
    let remote = FakeRemote::new();
    remote.folder("Sent", &["\\Sent"]);
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    let account = add_account(&svc, fields(false, None)).await;
    let a = remote.add("INBOX", Some("<a@x>"), "A", 10, &[]);
    let b = remote.add("Sent", Some("<b@x>"), "B", 10, &[]);
    cache(&svc, "INBOX", 1, "<a@x>").await;
    cache(&svc, "Sent", 1, "<b@x>").await;
    let p = svc.cleanup_now(USER, account.id, 7, true).await.unwrap();
    assert_eq!(p.folders, vec!["INBOX".to_string(), "Sent".to_string()]);
    assert!(p.trash.is_none());
    assert_eq!(p.moved, 2);
    assert_eq!(remote.state.lock().unwrap().deletes, vec![("INBOX".to_string(), vec![a]), ("Sent".to_string(), vec![b])]);
}

#[tokio::test]
async fn spam_moves_here_are_reported_both_ways_without_a_loop() {
    let e = env();
    let remote = FakeRemote::gmail();
    let local = Arc::new(MockImapClient::new());
    let svc = service_with(Arc::clone(&e.db), remote.clone(), None, local.clone());
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(true, None)).await;
    run_account(&svc, USER, &account).await.unwrap();
    remote.add("INBOX", Some("<s@x>"), "Buy now", 0, &[]);
    assert_eq!(run_account(&svc, USER, &account).await.unwrap().fetched, 1);

    // The sync caches it in INBOX: first sight only notes the place.
    cache(&svc, "INBOX", 7, "<s@x>").await;
    svc.report_spam_changes(USER).await;
    assert!(remote.state.lock().unwrap().moves.is_empty());

    // Moved to Junk here (by Rave or any mail program): reported.
    db::pool::with_user_db(&svc.db, USER, |c| db::messages::delete_message(c, "INBOX", 7)).await.unwrap();
    cache(&svc, "Junk", 3, "<s@x>").await;
    svc.report_spam_changes(USER).await;
    assert_eq!(remote.uids("INBOX").len(), 0);
    assert_eq!(remote.uids("[Gmail]/Spam").len(), 1);
    // Reported once.
    svc.report_spam_changes(USER).await;
    assert_eq!(remote.state.lock().unwrap().moves.len(), 1);

    // It is now in the source's spam folder: not fetched again.
    let r = run_account(&svc, USER, &account).await.unwrap();
    assert_eq!(r.fetched, 0);
    assert_eq!(local.appended_dated.lock().unwrap().len(), 1);

    // Not spam after all: back to the source's INBOX.
    db::pool::with_user_db(&svc.db, USER, |c| db::messages::delete_message(c, "Junk", 3)).await.unwrap();
    cache(&svc, "INBOX", 8, "<s@x>").await;
    svc.report_spam_changes(USER).await;
    assert_eq!(remote.uids("INBOX").len(), 1);
    assert_eq!(remote.uids("[Gmail]/Spam").len(), 0);
}

#[tokio::test]
async fn mail_filed_in_junk_here_on_delivery_is_not_reported() {
    let e = env();
    let remote = FakeRemote::gmail();
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(false, None)).await;
    run_account(&svc, USER, &account).await.unwrap();
    remote.add("INBOX", Some("<f@x>"), "Filtered", 0, &[]);
    run_account(&svc, USER, &account).await.unwrap();
    // The server's own filter put it in Junk.
    cache(&svc, "Junk", 1, "<f@x>").await;
    svc.report_spam_changes(USER).await;
    assert!(remote.state.lock().unwrap().moves.is_empty());
}

#[tokio::test]
async fn an_unsafe_message_id_does_not_stop_spam_reports() {
    let e = env();
    let remote = FakeRemote::gmail();
    let svc = service(Arc::clone(&e.db), remote.clone(), None);
    svc.note_session(USER, local_creds());
    let account = add_account(&svc, fields(false, None)).await;
    remote.add("INBOX", Some("<good@x>"), "Good", 0, &[]);
    // A row from before the check, with a folded (CRLF) Message-ID.
    let id = account.id;
    db::pool::with_user_db(&svc.db, USER, move |c| {
        for key in ["<bad@x>\r\n x", "<good@x>"] {
            c.execute(
                "INSERT INTO fetch_ledger (account_id, remote_folder, remote_uid, uid_validity, message_key, size, fetched_at, result, local_state)
                 VALUES (?1, 'INBOX', 1, 1, ?2, 1, strftime('%s','now'), 'append', 'ham')",
                rusqlite::params![id, key],
            )
            .unwrap();
        }
        Ok(())
    })
    .await
    .unwrap();
    cache(&svc, "Junk", 1, "<bad@x>\r\n x").await;
    cache(&svc, "Junk", 2, "<good@x>").await;
    svc.report_spam_changes(USER).await;
    assert_eq!(remote.uids("[Gmail]/Spam").len(), 1, "the good one is still reported");
    // The bad one is settled, not retried every minute.
    let states: Vec<Option<String>> = db::pool::with_user_db(&svc.db, USER, |c| {
        let mut st = c.prepare("SELECT local_state FROM fetch_ledger ORDER BY id").unwrap();
        Ok(st.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect())
    })
    .await
    .unwrap();
    assert_eq!(states, vec![Some("spam".to_string()), Some("spam".to_string())]);
}
