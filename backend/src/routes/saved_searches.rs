//! Saved searches: a search kept under a name and listed with the folders
//! (like Thunderbird's virtual folders or a Gmail filter view). Stored per user,
//! so every device shows the same ones.

use std::sync::Arc;

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::db;
use crate::error::AppError;

const MAX_NAME: usize = 100;
const MAX_QUERY: usize = 500;
const MAX_SAVED: i64 = 100;

#[derive(Serialize)]
pub struct SavedSearch {
    id: i64,
    name: String,
    query: String,
}

#[derive(Deserialize)]
pub struct SavedSearchBody {
    name: Option<String>,
    query: Option<String>,
}

fn list(conn: &Connection) -> Result<Vec<SavedSearch>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, query FROM saved_searches ORDER BY position, id")
        .map_err(|e| e.to_string())?;
    stmt.query_map([], |r| Ok(SavedSearch { id: r.get(0)?, name: r.get(1)?, query: r.get(2)? }))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

fn clean(value: Option<String>, max: usize, what: &str) -> Result<Option<String>, AppError> {
    match value.map(|v| v.split_whitespace().collect::<Vec<_>>().join(" ")) {
        Some(v) if v.is_empty() => Err(AppError::BadRequest(format!("The {what} is empty"))),
        Some(v) if v.chars().count() > max => Err(AppError::BadRequest(format!("The {what} is too long"))),
        v => Ok(v),
    }
}

/// `GET /api/search/saved`
pub async fn get_saved(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let v = db::pool::with_user_db(&pool, &session.user_hash, list).await.map_err(AppError::InternalError)?;
    Ok(Json(v).into_response())
}

/// `POST /api/search/saved {name, query}` - returns the new list.
pub async fn create_saved(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<SavedSearchBody>,
) -> Result<Response, AppError> {
    let query = clean(body.query, MAX_QUERY, "search")?.ok_or_else(|| AppError::BadRequest("No search".into()))?;
    let name = clean(body.name, MAX_NAME, "name")?.unwrap_or_else(|| query.chars().take(MAX_NAME).collect());
    let v = db::pool::with_user_db(&pool, &session.user_hash, move |conn| {
        let count: i64 = conn
            .query_row("SELECT count(*) FROM saved_searches", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if count >= MAX_SAVED {
            return Err(format!("At most {MAX_SAVED} saved searches"));
        }
        conn.execute(
            "INSERT INTO saved_searches (name, query, position)
             VALUES (?1, ?2, COALESCE((SELECT MAX(position) FROM saved_searches), 0) + 1)",
            params![name, query],
        )
        .map_err(|e| e.to_string())?;
        list(conn)
    })
    .await
    .map_err(AppError::BadRequest)?;
    Ok(Json(v).into_response())
}

/// `PUT /api/search/saved/{id} {name?, query?}` - rename or change the search.
pub async fn update_saved(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
    Json(body): Json<SavedSearchBody>,
) -> Result<Response, AppError> {
    let name = clean(body.name, MAX_NAME, "name")?;
    let query = clean(body.query, MAX_QUERY, "search")?;
    let v = db::pool::with_user_db(&pool, &session.user_hash, move |conn| {
        conn.execute(
            "UPDATE saved_searches SET name = COALESCE(?1, name), query = COALESCE(?2, query) WHERE id = ?3",
            params![name, query, id],
        )
        .map_err(|e| e.to_string())?;
        list(conn)
    })
    .await
    .map_err(AppError::InternalError)?;
    Ok(Json(v).into_response())
}

/// `DELETE /api/search/saved/{id}`
pub async fn delete_saved(
    Extension(session): Extension<SessionState>,
    Extension(pool): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let v = db::pool::with_user_db(&pool, &session.user_hash, move |conn| {
        conn.execute("DELETE FROM saved_searches WHERE id = ?1", params![id]).map_err(|e| e.to_string())?;
        list(conn)
    })
    .await
    .map_err(AppError::InternalError)?;
    Ok(Json(v).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_in_creation_order() {
        let conn = crate::db::pool::open_test_db();
        for (n, q) in [("Receipts", "has:attachment from:shop"), ("Starred", "is:starred")] {
            conn.execute(
                "INSERT INTO saved_searches (name, query, position)
                 VALUES (?1, ?2, COALESCE((SELECT MAX(position) FROM saved_searches), 0) + 1)",
                params![n, q],
            )
            .unwrap();
        }
        let v = list(&conn).unwrap();
        assert_eq!(v.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Receipts", "Starred"]);
    }

    #[test]
    fn cleaning() {
        assert_eq!(clean(Some("  a   b ".into()), 10, "name").unwrap().as_deref(), Some("a b"));
        assert!(clean(Some("   ".into()), 10, "name").is_err());
        assert!(clean(Some("x".repeat(11)), 10, "name").is_err());
        assert_eq!(clean(None, 10, "name").unwrap(), None);
    }
}
