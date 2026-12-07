//! `/api/tasks` through the router: lists, tasks, making a task from a mail
//! and opening the mail again, checks, and synced lists without their
//! services (as in DEMO_MODE).

use super::*;
use serde_json::json;

#[tokio::test]
async fn a_task_made_from_a_mail_opens_it_again() {
    let data_dir = TempDir::new().unwrap();
    let (app, folder_id, browser_id, account_id, token, user_hash) = setup_bulk_test_messages(&data_dir, "INBOX");
    let auth = (browser_id.as_str(), account_id.as_str(), token.as_str());
    {
        let conn = test_open_db(data_dir.path().to_str().unwrap(), &user_hash);
        conn.execute("UPDATE messages SET message_id = '<m1@example.com>' WHERE uid = 1", []).unwrap();
    }

    let (status, v) = send_json(app.clone(), "GET", "/api/tasks/lists", None, auth).await;
    assert_eq!(status, StatusCode::OK, "{v}");
    let list = v["lists"][0]["id"].as_i64().unwrap();
    assert_eq!(v["lists"][0]["kind"], "local");

    let body = json!({ "list_id": list, "title": "Test 1", "due": "2027-03-01", "due_all_day": true, "mail": { "folder_id": folder_id, "uid": 1 } });
    let (status, t) = send_json(app.clone(), "POST", "/api/tasks", Some(body.to_string()), auth).await;
    assert_eq!(status, StatusCode::CREATED, "{t}");
    assert_eq!(t["mail"], json!({ "folder": "INBOX", "uid": 1, "message_id": "<m1@example.com>" }));
    let id = t["id"].as_str().unwrap().to_string();

    let (status, m) = send_json(app.clone(), "GET", &format!("/api/tasks/{id}/mail"), None, auth).await;
    assert_eq!(status, StatusCode::OK, "{m}");
    assert_eq!((m["folder"].as_str(), m["uid"].as_u64()), (Some("INBOX"), Some(1)));
    assert!(m["folder_id"].as_str().is_some_and(|f| !f.is_empty()), "the folder id for this session");

    // The calendar's range: by due day.
    let (_, v) = send_json(app.clone(), "GET", "/api/tasks?due_from=2027-03-01&due_to=2027-03-31&status=all", None, auth).await;
    assert_eq!(v["tasks"].as_array().unwrap().len(), 1);
    let (_, v) = send_json(app.clone(), "GET", "/api/tasks?due_from=2027-04-01", None, auth).await;
    assert!(v["tasks"].as_array().unwrap().is_empty());

    let (status, t) = send_json(app.clone(), "PATCH", &format!("/api/tasks/{id}"), Some(r#"{"completed":true,"due":null}"#.into()), auth).await;
    assert_eq!(status, StatusCode::OK, "{t}");
    assert_eq!((t["completed"].as_bool(), t["due"].is_null()), (Some(true), true));

    // The mail gone from the cache: said so.
    {
        let conn = test_open_db(data_dir.path().to_str().unwrap(), &user_hash);
        conn.execute("DELETE FROM messages WHERE uid = 1", []).unwrap();
    }
    let (status, m) = send_json(app.clone(), "GET", &format!("/api/tasks/{id}/mail"), None, auth).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(m["error"]["code"], "TASK_MAIL_GONE");

    let (status, _) = send_json(app.clone(), "DELETE", &format!("/api/tasks/{id}"), None, auth).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn bad_input_is_refused() {
    let data_dir = TempDir::new().unwrap();
    let (app, _folder_id, browser_id, account_id, token, _user_hash) = setup_bulk_test_messages(&data_dir, "INBOX");
    let auth = (browser_id.as_str(), account_id.as_str(), token.as_str());
    for (method, uri, body) in [
        ("POST", "/api/tasks", json!({ "title": "  " })),
        ("POST", "/api/tasks", json!({ "title": "x", "due": "next week" })),
        ("POST", "/api/tasks", json!({ "title": "x", "priority": 12 })),
        ("POST", "/api/tasks", json!({ "title": "x".repeat(2000) })),
        ("POST", "/api/tasks", json!({ "title": "x", "parent_id": "no-such-task" })),
        ("POST", "/api/tasks/lists", json!({ "name": "", "color": "blue" })),
        ("POST", "/api/tasks/lists", json!({ "name": "Home", "color": "plaid" })),
    ] {
        let (status, v) = send_json(app.clone(), method, uri, Some(body.to_string()), auth).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri} {body}: {v}");
    }
    let (status, _) = send_json(app.clone(), "GET", "/api/tasks?due_from=2027-13-01", None, auth).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = send_json(app.clone(), "PATCH", "/api/tasks/nope", Some("{}".into()), auth).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn synced_lists_are_refused_without_their_services() {
    // As in DEMO_MODE: no CalDAV or Google service.
    let data_dir = TempDir::new().unwrap();
    let (app, _folder_id, browser_id, account_id, token, _user_hash) = setup_bulk_test_messages(&data_dir, "INBOX");
    let auth = (browser_id.as_str(), account_id.as_str(), token.as_str());
    let (status, v) = send_json(app.clone(), "PUT", "/api/calendar/caldav/1/tasks", Some(r#"{"enabled":true}"#.into()), auth).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{v}");
    assert_eq!(v["error"]["code"], "CALDAV_UNAVAILABLE");
    let (status, v) = send_json(app.clone(), "PUT", "/api/tasks/google/1", Some(r#"{"enabled":true}"#.into()), auth).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{v}");
    assert_eq!(v["error"]["code"], "TASKS_UNAVAILABLE");
}
