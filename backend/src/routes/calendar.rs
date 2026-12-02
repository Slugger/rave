use std::sync::Arc;

use axum::extract::{Path, Query};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use crate::auth::session::SessionState;
use crate::calendar::ics;
use crate::db;
use crate::db::calendar::{CreateEvent, UpdateCalendarSettings, UpdateEvent};
use crate::error::AppError;

// ---------------------------------------------------------------------------
// Query / request types
// ---------------------------------------------------------------------------

/// Query parameters for `GET /api/calendar/events`.
#[derive(Deserialize)]
pub struct ListEventsParams {
    /// Start of the time range (ISO 8601).
    pub start: String,
    /// End of the time range (ISO 8601).
    pub end: String,
}

/// JSON body for `POST /api/calendar/meeting-templates`.
#[derive(Deserialize)]
pub struct CreateMeetingTemplateRequest {
    pub name: String,
    pub url_template: String,
    #[serde(default)]
    pub icon: String,
}

/// Response for ICS import.
#[derive(Serialize)]
pub struct ImportIcsResponse {
    pub created: usize,
    pub skipped: usize,
    pub events: Vec<db::calendar::CalendarEvent>,
}

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/events?start=...&end=...`
///
/// List events within a time range.
pub async fn list_events(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Query(params): Query<ListEventsParams>,
) -> Result<Response, AppError> {
    let events = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let mut events = db::calendar::list_events(conn, &params.start, &params.end)?;
        // Google calendars' events, minus meetings already in Rav's own calendar.
        let own: std::collections::HashSet<String> =
            events.iter().filter_map(|e| e.source_uid.as_ref().map(|u| format!("{u}|{}", e.start_time))).collect();
        let google = crate::calendar::google::events_in_range(conn, &params.start, &params.end).unwrap_or_default();
        events.extend(google.into_iter().filter(|g| {
            g.source_uid.as_ref().is_none_or(|u| !own.contains(&format!("{u}|{}", g.start_time)))
        }));
        Ok(events)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    // Fetch changes from Google in the background (at most once a minute).
    if let Some(g) = crate::calendar::google::global() {
        g.sync_soon(Arc::clone(&db_pool_manager), &session.user_hash);
    }

    Ok(Json(serde_json::json!({ "events": events })).into_response())
}

/// `GET /api/calendar/events/{id}`
///
/// Get a single event by ID.
pub async fn get_event(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let event = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| {
            if id.starts_with("google:") {
                crate::calendar::google::get_event(conn, &id)
            } else {
                db::calendar::get_event(conn, &id)
            }
        }
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    match event {
        Some(e) => Ok(Json(e).into_response()),
        None => Err(AppError::NotFound(format!("Event '{id}' not found"))),
    }
}

/// `POST /api/calendar/events`
///
/// Create a new calendar event.
/// Where a new event goes when it is not Rav's own calendar.
#[derive(serde::Deserialize)]
pub struct GoogleTarget {
    pub account_id: i64,
    pub calendar_id: String,
}

#[derive(serde::Deserialize)]
pub struct CreateEventBody {
    #[serde(flatten)]
    pub event: CreateEvent,
    /// Create the event in this Google calendar instead.
    #[serde(default)]
    pub google: Option<GoogleTarget>,
    /// IANA zone of the event's local times (the browser's), for Google.
    #[serde(default)]
    pub time_zone: Option<String>,
}

fn attendee_list(json: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(json).unwrap_or_default().into_iter().filter(|a| a.contains('@')).collect()
}

async fn google_event_response(db_pool_manager: &db::pool::DbPoolManager, user_hash: &str, id: String) -> Result<Response, AppError> {
    let event = db::pool::with_user_db(db_pool_manager, user_hash, move |conn| crate::calendar::google::get_event(conn, &id))
        .await
        .map_err(AppError::InternalError)?
        .ok_or_else(|| AppError::InternalError("Saved at Google but not found locally".to_string()))?;
    Ok(Json(event).into_response())
}

pub async fn create_event(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(CreateEventBody { event: body, google, time_zone }): Json<CreateEventBody>,
) -> Result<Response, AppError> {
    if body.title.trim().is_empty() {
        return Err(AppError::BadRequest("Title is required".to_string()));
    }
    if body.start_time.trim().is_empty() {
        return Err(AppError::BadRequest("Start time is required".to_string()));
    }
    if body.end_time.trim().is_empty() {
        return Err(AppError::BadRequest("End time is required".to_string()));
    }

    if let Some(target) = google {
        let g = crate::calendar::google::global()
            .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
        let input = crate::calendar::google::EventInput {
            title: body.title.clone(),
            description: body.description.clone(),
            location: body.location.clone(),
            start_time: body.start_time.clone(),
            end_time: body.end_time.clone(),
            all_day: body.all_day,
            attendees: attendee_list(&body.attendees),
            time_zone,
        };
        let id = g
            .create_event(&db_pool_manager, &session.user_hash, target.account_id, &target.calendar_id, &input)
            .await
            .map_err(AppError::BadRequest)?;
        let resp = google_event_response(&db_pool_manager, &session.user_hash, id).await?;
        return Ok((axum::http::StatusCode::CREATED, resp).into_response());
    }

    let event = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::create_event(conn, &body)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok((axum::http::StatusCode::CREATED, Json(event)).into_response())
}

/// `PUT /api/calendar/events/{id}`
///
/// Update an existing calendar event.
#[derive(serde::Deserialize)]
pub struct UpdateEventBody {
    #[serde(flatten)]
    pub event: UpdateEvent,
    #[serde(default)]
    pub time_zone: Option<String>,
}

pub async fn update_event(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
    Json(UpdateEventBody { event: body, time_zone }): Json<UpdateEventBody>,
) -> Result<Response, AppError> {
    if let Some((account_id, event_id)) = crate::calendar::google::parse_id(&id) {
        let g = crate::calendar::google::global()
            .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
        // Changed fields over the event as it is now.
        let current = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
            let id = id.clone();
            move |conn| crate::calendar::google::get_event(conn, &id)
        })
        .await
        .map_err(AppError::InternalError)?
        .ok_or_else(|| AppError::NotFound(format!("Event '{id}' not found")))?;
        let input = crate::calendar::google::EventInput {
            title: body.title.unwrap_or(current.title),
            description: body.description.unwrap_or(current.description),
            location: body.location.unwrap_or(current.location),
            start_time: body.start_time.unwrap_or(current.start_time),
            end_time: body.end_time.unwrap_or(current.end_time),
            all_day: body.all_day.unwrap_or(current.all_day),
            attendees: attendee_list(&body.attendees.unwrap_or(current.attendees)),
            time_zone,
        };
        let new_id = g
            .update_event(&db_pool_manager, &session.user_hash, account_id, &event_id, &input)
            .await
            .map_err(AppError::BadRequest)?;
        return google_event_response(&db_pool_manager, &session.user_hash, new_id).await;
    }
    let updated = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| db::calendar::update_event(conn, &id, &body)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    match updated {
        Some(event) => Ok(Json(event).into_response()),
        None => Err(AppError::NotFound(format!("Event '{id}' not found"))),
    }
}

/// `DELETE /api/calendar/events/{id}`
///
/// Delete a calendar event.
pub async fn delete_event(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    if let Some((account_id, event_id)) = crate::calendar::google::parse_id(&id) {
        let g = crate::calendar::google::global()
            .ok_or_else(|| AppError::ServiceUnavailable("Google calendars are not set up".to_string()))?;
        g.delete_event(&db_pool_manager, &session.user_hash, account_id, &event_id)
            .await
            .map_err(AppError::BadRequest)?;
        return Ok(Json(serde_json::json!({ "status": "deleted" })).into_response());
    }
    let deleted = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let id = id.clone();
        move |conn| db::calendar::delete_event(conn, &id)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    if deleted {
        Ok(Json(serde_json::json!({ "status": "deleted" })).into_response())
    } else {
        Err(AppError::NotFound(format!("Event '{id}' not found")))
    }
}

/// `POST /api/calendar/events/import-ics`
///
/// Import events from ICS text. Deduplicates by source_uid.
pub async fn import_ics(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    body: String,
) -> Result<Response, AppError> {
    if body.trim().is_empty() {
        return Err(AppError::BadRequest("Empty ICS body".to_string()));
    }

    let parsed = ics::parse_ics(&body)
        .map_err(|e| AppError::BadRequest(format!("Failed to parse ICS: {e}")))?;

    let (created_events, skipped) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let mut created_events = Vec::new();
        let mut skipped = 0usize;

        for event_data in parsed {
            // Deduplicate by source_uid
            if let Some(ref uid) = event_data.source_uid
                && let Ok(Some(_)) = db::calendar::find_event_by_source_uid(conn, uid)
            {
                skipped += 1;
                continue;
            }

            match db::calendar::create_event(conn, &event_data) {
                Ok(event) => created_events.push(event),
                Err(e) => {
                    tracing::warn!("Failed to create imported event: {e}");
                    skipped += 1;
                }
            }
        }

        Ok((created_events, skipped))
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(ImportIcsResponse {
        created: created_events.len(),
        skipped,
        events: created_events,
    })
    .into_response())
}

// ---------------------------------------------------------------------------
// Settings handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/settings`
///
/// Get calendar settings.
pub async fn get_calendar_settings(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let settings = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::calendar::get_calendar_settings(conn)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(settings).into_response())
}

/// `PUT /api/calendar/settings`
///
/// Update calendar settings.
pub async fn update_calendar_settings(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<UpdateCalendarSettings>,
) -> Result<Response, AppError> {
    let settings = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::update_calendar_settings(conn, &body)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(settings).into_response())
}

// ---------------------------------------------------------------------------
// Meeting template handlers
// ---------------------------------------------------------------------------

/// `GET /api/calendar/meeting-templates`
///
/// List all meeting templates.
pub async fn list_meeting_templates(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let templates = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::calendar::list_meeting_templates(conn)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok(Json(serde_json::json!({ "templates": templates })).into_response())
}

/// `POST /api/calendar/meeting-templates`
///
/// Create a new meeting template.
pub async fn create_meeting_template(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<CreateMeetingTemplateRequest>,
) -> Result<Response, AppError> {
    if body.name.trim().is_empty() {
        return Err(AppError::BadRequest("Name is required".to_string()));
    }
    if body.url_template.trim().is_empty() {
        return Err(AppError::BadRequest(
            "URL template is required".to_string(),
        ));
    }

    let template = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::create_meeting_template(conn, &body.name, &body.url_template, &body.icon)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    Ok((axum::http::StatusCode::CREATED, Json(template)).into_response())
}

/// `DELETE /api/calendar/meeting-templates/{id}`
///
/// Delete a meeting template.
pub async fn delete_meeting_template(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<i64>,
) -> Result<Response, AppError> {
    let deleted = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::calendar::delete_meeting_template(conn, id)
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Database error: {e}")))?;

    if deleted {
        Ok(Json(serde_json::json!({ "status": "deleted" })).into_response())
    } else {
        Err(AppError::NotFound(format!(
            "Meeting template '{id}' not found"
        )))
    }
}
