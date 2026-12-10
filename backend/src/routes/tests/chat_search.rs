//! `/api/chat/search` through the router: hits with snippets and
//! highlights, filters, paging, mail-only queries and the progress.

use super::*;
use crate::search::chat::ChatDoc;

fn doc(event: &str, ts: i64, body: &str) -> ChatDoc {
    ChatDoc {
        account: "main".into(),
        room: "!room:example.com".into(),
        room_name: "Anna".into(),
        network: "signal".into(),
        event_id: event.into(),
        sender: "@anna:example.com".into(),
        sender_name: "Anna".into(),
        ts,
        msgtype: "m.text".into(),
        body: body.into(),
        content_ts: ts,
        ..Default::default()
    }
}

#[tokio::test]
async fn chat_messages_are_searched_with_filters_and_paging() {
    let data_dir = TempDir::new().unwrap();
    let (app, _folder_id, browser_id, account_id, token, user_hash) = setup_bulk_test_messages(&data_dir, "INBOX");
    let auth = (browser_id.as_str(), account_id.as_str(), token.as_str());

    // No chat index yet: nothing, and not created by searching.
    let (status, v) = send_json(app.clone(), "GET", "/api/chat/search?q=picnic", None, auth).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    assert_eq!(v["total"], 0);
    assert!(!data_dir.path().join(&user_hash).join("tantivy-chat").exists());

    {
        let engine = test_search_engine(data_dir.path().to_str().unwrap());
        let ix = engine.open_chat_index(&user_hash).unwrap();
        let mut docs: Vec<ChatDoc> = (0..25).map(|i| doc(&format!("$e{i}"), 1_000 + i, "picnic on saturday")).collect();
        let mut other = doc("$x", 500, "picnic at the lake");
        other.account = "external".into();
        other.network = "matrix".into();
        docs.push(other);
        ix.apply(docs, &[]).unwrap();
    }

    let (status, v) = send_json(app.clone(), "GET", "/api/chat/search?q=picnic&limit=10", None, auth).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    assert_eq!(v["total"], 26);
    assert_eq!(v["hits"].as_array().unwrap().len(), 10);
    let first = &v["hits"][0];
    assert_eq!(first["event_id"], "$e24", "newest first");
    assert_eq!(first["snippet"], "picnic on saturday");
    assert_eq!(first["snippet_highlights"], serde_json::json!([[0, 6]]));
    assert_eq!(first["room_name"], "Anna");
    assert!(first["filename"].is_null());

    let (_, v) = send_json(app.clone(), "GET", "/api/chat/search?q=picnic&limit=10&offset=20", None, auth).await;
    assert_eq!(v["hits"].as_array().unwrap().len(), 6);
    let (_, v) = send_json(app.clone(), "GET", "/api/chat/search?q=picnic&account=external", None, auth).await;
    assert_eq!(v["total"], 1);
    let (_, v) = send_json(app.clone(), "GET", "/api/chat/search?q=lake&order=relevance", None, auth).await;
    assert_eq!(v["hits"][0]["event_id"], "$x");
    let (_, v) = send_json(app.clone(), "GET", "/api/chat/search?q=&network=signal&after=1010&before=1020", None, auth).await;
    assert_eq!(v["total"], 10);
    let (_, v) = send_json(app.clone(), "GET", "/api/chat/search?q=picnic%20in:inbox", None, auth).await;
    assert_eq!((v["total"].as_u64(), v["mail_only"].as_bool()), (Some(0), Some(true)));

    let (status, _) = send_json(app.clone(), "GET", "/api/chat/search?q=x&account=other", None, auth).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // No chat client runs in tests: no rooms, everything there is indexed.
    let (status, v) = send_json(app.clone(), "GET", "/api/chat/search/status", None, auth).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    assert_eq!((v["messages"].as_u64(), v["done"].as_bool(), v["percent"].as_i64()), (Some(26), Some(true), Some(100)));
}
