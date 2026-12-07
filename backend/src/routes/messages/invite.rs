//! Meeting invitations in a message: `GET /api/messages/{folder}/{uid}/invite`
//! shows the event and your answer, `POST` sends your answer to the organizer
//! (iMIP reply, see `crate::calendar::invite`).

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use std::sync::Arc;

use super::{build_creds, cipher_for};
use crate::auth::session::SessionState;
use crate::calendar::invite::{build_reply, calendar_text, parse_invite, Invite, PartStat};
use crate::db;
use crate::error::AppError;
use crate::folder_cipher::FolderId;
use crate::routes::send::{perform_send, SendCredentials, SendJob};
use crate::routes::AppServices;

/// Which attendee is you: one of your identities (or your login) in the attendee list.
fn my_attendee<'a>(invite: &'a Invite, mine: &[String]) -> Option<&'a crate::calendar::invite::InviteAttendee> {
    invite.attendees.iter().find(|a| mine.iter().any(|m| m.eq_ignore_ascii_case(&a.email)))
}

async fn my_addresses(services: &AppServices, session: &SessionState) -> Result<Vec<(String, String, i64)>, AppError> {
    let identities = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, db::identities::list_identities)
        .await
        .map_err(AppError::InternalError)?;
    Ok(identities.into_iter().map(|i| (i.email, i.display_name, i.id)).collect())
}

/// An AI agent's answer (`crate::mcp`) passes this before a reply goes by
/// mail: the agent's own check (the `mail.send` scope, its send limit). An
/// answer through a calendar (Google, CalDAV, Microsoft) does not; the web
/// passes none.
#[derive(Clone)]
pub struct MailGate(pub Arc<dyn Fn() -> Result<(), String> + Send + Sync>);

impl MailGate {
    fn check(&self) -> Result<(), AppError> {
        (self.0)().map_err(|e| AppError::BadRequest(e).with_code(crate::error::codes::MCP_REFUSED))
    }
}

/// The addresses in a From or Sender header value (`Name <a@b>, c@d`).
fn header_addresses(value: &str) -> Vec<String> {
    value
        .split(',')
        .filter_map(|part| {
            let part = part.trim();
            let addr = match (part.rfind('<'), part.rfind('>')) {
                (Some(a), Some(b)) if a < b => &part[a + 1..b],
                _ => part,
            };
            let addr = addr.trim().trim_matches('"');
            addr.contains('@').then(|| addr.to_lowercase())
        })
        .collect()
}

/// Whether `organizer` sent the mail (its From or Sender): an invitation
/// whose ORGANIZER is someone else would have the reply go to an address the
/// sender chose.
fn organizer_sent_it(raw_headers: &str, organizer: &str) -> bool {
    let organizer = organizer.trim().to_lowercase();
    ["From", "Sender"].iter().any(|h| {
        crate::mcp::reply_identity::extract_header(raw_headers, h).is_some_and(|v| header_addresses(&v).contains(&organizer))
    })
}

async fn load(services: &AppServices, session: &SessionState, folder_id: &FolderId, uid: u32) -> Result<(String, Invite), AppError> {
    load_with_headers(services, session, folder_id, uid).await.map(|(ics, invite, _)| (ics, invite))
}

/// The invitation, and the raw headers of the mail it came in.
async fn load_with_headers(
    services: &AppServices,
    session: &SessionState,
    folder_id: &FolderId,
    uid: u32,
) -> Result<(String, Invite, String), AppError> {
    let folder = cipher_for(session).decrypt(folder_id)?;
    let creds = build_creds(session, &services.config)?;
    let body = services
        .imap_client
        .fetch_body(&creds, &folder, uid)
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("IMAP error: {e}")))?;
    let ics = calendar_text(&body).ok_or_else(|| AppError::NotFound("No invitation in this message".to_string()))?;
    let invite = parse_invite(&ics).ok_or_else(|| AppError::NotFound("The invitation could not be read".to_string()))?;
    Ok((ics, invite, body.raw_headers))
}

#[derive(Serialize)]
struct InviteResponse {
    invite: Invite,
    /// Your address among the attendees and your current answer, if you are one.
    me: Option<MeResponse>,
}

#[derive(Serialize)]
struct MeResponse {
    email: String,
    partstat: String,
}

pub async fn get_invite(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path((folder_id, uid)): Path<(FolderId, u32)>,
) -> Result<Response, AppError> {
    let (_, invite) = load(&services, &session, &folder_id, uid).await?;
    let mut mine: Vec<String> = my_addresses(&services, &session).await?.into_iter().map(|(e, _, _)| e).collect();
    mine.push(session.email.clone());
    let answer = current_answer(&services, &session, &invite.uid).await;
    let me = my_attendee(&invite, &mine).map(|a| MeResponse {
        email: a.email.clone(),
        partstat: answer.clone().unwrap_or_else(|| a.partstat.clone()),
    });
    Ok(Json(InviteResponse { invite, me }).into_response())
}

/// Your answer to an invitation as it stands now: from the Google calendar the
/// invitation is in (it may have been answered there), else the answer given in
/// Rave. The invitation's own PARTSTAT is always "not answered".
async fn current_answer(services: &AppServices, session: &SessionState, uid: &str) -> Option<String> {
    let uid = uid.to_string();
    db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
        use rusqlite::OptionalExtension;
        let guests: Option<String> = conn
            .query_row(
                "SELECT guests FROM google_events WHERE lower(ical_uid) = lower(?1) LIMIT 1",
                [&uid],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
        if let Some(json) = guests {
            let me = serde_json::from_str::<Vec<serde_json::Value>>(&json)
                .unwrap_or_default()
                .into_iter()
                .find(|g| g.get("self").and_then(|v| v.as_bool()) == Some(true));
            let status = me.and_then(|g| g.get("responseStatus").and_then(|v| v.as_str()).map(str::to_string));
            let partstat = match status.as_deref() {
                Some("accepted") => Some("ACCEPTED"),
                Some("tentative") => Some("TENTATIVE"),
                Some("declined") => Some("DECLINED"),
                _ => None,
            };
            if let Some(p) = partstat {
                return Ok(Some(p.to_string()));
            }
        }
        conn.query_row("SELECT partstat FROM invite_answers WHERE ical_uid = ?1", [&uid], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())
    })
    .await
    .ok()
    .flatten()
}

async fn remember_answer(services: &AppServices, session: &SessionState, uid: &str, answer: PartStat) {
    let (uid, partstat) = (uid.to_string(), answer.as_str().to_string());
    let _ = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
        conn.execute(
            "INSERT INTO invite_answers (ical_uid, partstat, answered_at) VALUES (?1, ?2, strftime('%s','now'))
             ON CONFLICT(ical_uid) DO UPDATE SET partstat = excluded.partstat, answered_at = excluded.answered_at",
            rusqlite::params![uid, partstat],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    })
    .await;
}

#[derive(Deserialize)]
pub struct ReplyBody {
    /// ACCEPTED, TENTATIVE or DECLINED.
    pub response: String,
}

pub async fn reply_invite(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    gate: Option<Extension<MailGate>>,
    Path((folder_id, uid)): Path<(FolderId, u32)>,
    Json(body): Json<ReplyBody>,
) -> Result<Response, AppError> {
    let answer = PartStat::parse(&body.response).ok_or_else(|| AppError::BadRequest("Unknown response".to_string()))?;
    let (ics, invite, raw_headers) = load_with_headers(&services, &session, &folder_id, uid).await?;
    if invite.method != "REQUEST" {
        return Err(AppError::BadRequest(format!("This is not an invitation ({})", invite.method)));
    }
    let organizer = invite
        .organizer_email
        .clone()
        .ok_or_else(|| AppError::BadRequest("The invitation has no organizer".to_string()))?;

    // Answer as the identity the invitation was sent to.
    let identities = my_addresses(&services, &session).await?;
    let mut mine: Vec<String> = identities.iter().map(|(e, _, _)| e.clone()).collect();
    mine.push(session.email.clone());
    let attendee = my_attendee(&invite, &mine)
        .ok_or_else(|| AppError::BadRequest("None of your addresses is invited".to_string()))?;
    let identity = identities.iter().find(|(e, _, _)| e.eq_ignore_ascii_case(&attendee.email));
    let name = identity.map(|(_, n, _)| n.as_str()).filter(|n| !n.is_empty());

    // An invitation a CalDAV server put into one of the user's writable
    // calendars: answered there (the user's copy shows the answer); a server
    // that schedules tells the organizer, otherwise the reply goes by mail too.
    let mut in_caldav = false;
    if let Some(caldav) = crate::calendar::caldav_accounts::global() {
        let uid = invite.uid.clone();
        let found = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
            use rusqlite::OptionalExtension;
            conn.query_row(
                "SELECT 'cal:' || e.calendar_id || ':' || e.event_id FROM cal_events e
                 JOIN cal_calendars c ON c.id = e.calendar_id JOIN cal_sources s ON s.id = c.source_id
                 WHERE s.kind = 'caldav' AND c.writable = 1 AND lower(e.ical_uid) = lower(?1) LIMIT 1",
                [uid],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())
        })
        .await
        .ok()
        .flatten();
        if let Some(id) = found {
            match caldav.respond(&session.user_hash, &id, answer.as_str(), &mine).await {
                Ok(done) if done.scheduled => {
                    remember_answer(&services, &session, &invite.uid, answer).await;
                    return Ok(Json(serde_json::json!({ "status": "sent", "partstat": answer.as_str(), "via": "caldav", "organizer": organizer }))
                        .into_response());
                }
                Ok(_) => in_caldav = true,
                Err(e) => tracing::warn!(error = ?e, "Answering the invitation in the CalDAV calendar failed; replying by mail"),
            }
        }
    }

    // An invitation to a connected Google account is already in that Google
    // calendar: answer it there (as Yes/Maybe/No in the calendar does), so the
    // answer shows in Google and in Rave, and Google tells the organizer. A
    // reply mail would leave the calendar showing "not answered".
    if let Some(google) = crate::calendar::google::global() {
        let uid = invite.uid.clone();
        let found = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
            use rusqlite::OptionalExtension;
            conn.query_row(
                "SELECT account_id, event_id FROM google_events WHERE lower(ical_uid) = lower(?1) LIMIT 1",
                [uid],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())
        })
        .await
        .ok()
        .flatten();
        if let Some((account_id, event_id)) = found {
            let response = match answer {
                PartStat::Accepted => "accepted",
                PartStat::Tentative => "tentative",
                PartStat::Declined => "declined",
            };
            match google.respond(&services.db_pool_manager, &session.user_hash, account_id, &event_id, response).await {
                Ok(()) => {
                    remember_answer(&services, &session, &invite.uid, answer).await;
                    let (google, pool, user) = (std::sync::Arc::clone(google), std::sync::Arc::clone(&services.db_pool_manager), session.user_hash.clone());
                    tokio::spawn(async move {
                        let _ = google.sync_user(&pool, &user).await;
                    });
                    return Ok(Json(serde_json::json!({ "status": "sent", "partstat": answer.as_str(), "via": "google", "organizer": organizer }))
                        .into_response());
                }
                Err(e) => tracing::warn!(error = %e, "Answering the invitation in Google failed; replying by mail"),
            }
        }
    }

    // By mail: an agent's answer passes its own check first, and goes only
    // to an organizer who sent the mail.
    if let Some(Extension(gate)) = &gate {
        if !organizer_sent_it(&raw_headers, &organizer) {
            return Err(AppError::BadRequest(
                "The invitation's organizer did not send this mail, so the reply would go to someone else; the user can answer it in Rave"
                    .to_string(),
            )
            .with_code(crate::error::codes::MCP_REFUSED));
        }
        gate.check()?;
    }

    let now = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let reply = build_reply(&ics, &attendee.email, name, answer, &now).map_err(AppError::BadRequest)?;
    let who = name.unwrap_or(&attendee.email);

    let job = SendJob {
        to: vec![organizer.clone()],
        cc: vec![],
        bcc: vec![],
        subject: format!("{}: {}", answer.subject_prefix(), invite.summary),
        text_body: format!("{who} has {} the invitation: {}\r\n", answer.verb(), invite.summary),
        html_body: None,
        in_reply_to: None,
        references: None,
        draft_id: None,
        from_identity_id: identity.map(|(_, _, id)| *id),
        pgp: None,
        calendar: Some(reply),
    };
    let creds = SendCredentials {
        user_hash: session.user_hash.clone(),
        email: session.email.clone(),
        password: session.password.clone(),
    };
    perform_send(
        &services.config,
        &services.transport,
        &services.smtp_client,
        &services.imap_client,
        &services.db_pool_manager,
        &creds,
        job,
    )
    .await?;

    // Not in a synced calendar: keep the meeting in Rave's own calendar (an
    // accepted or tentative one), or take it out again when declined.
    if !in_caldav {
        keep_in_local_calendar(&services, &session, &ics, &invite.uid, answer).await;
    }
    remember_answer(&services, &session, &invite.uid, answer).await;

    Ok(Json(serde_json::json!({ "status": "sent", "partstat": answer.as_str(), "via": "mail", "organizer": organizer })).into_response())
}

/// Mail the iMIP REPLY for `ics` (an event in a CalDAV calendar whose
/// server does not schedule) to its organizer, as the identity `attendee`;
/// an agent's answer passes `gate` first. Returns the organizer's address.
pub(crate) async fn mail_reply(
    services: &AppServices,
    session: &SessionState,
    ics: &str,
    attendee: &str,
    answer: PartStat,
    gate: Option<&MailGate>,
) -> Result<String, AppError> {
    let invite = parse_invite(ics).ok_or_else(|| AppError::BadRequest("The event could not be read".to_string()))?;
    let organizer = invite.organizer_email.clone().ok_or_else(|| AppError::BadRequest("The event has no organizer".to_string()))?;
    if let Some(gate) = gate {
        gate.check()?;
    }
    let identities = my_addresses(services, session).await?;
    let identity = identities.iter().find(|(e, _, _)| e.eq_ignore_ascii_case(attendee));
    let name = identity.map(|(_, n, _)| n.as_str()).filter(|n| !n.is_empty());
    let now = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let reply = build_reply(ics, attendee, name, answer, &now).map_err(AppError::BadRequest)?;
    let who = name.unwrap_or(attendee);
    let job = SendJob {
        to: vec![organizer.clone()],
        cc: vec![],
        bcc: vec![],
        subject: format!("{}: {}", answer.subject_prefix(), invite.summary),
        text_body: format!("{who} has {} the invitation: {}\r\n", answer.verb(), invite.summary),
        html_body: None,
        in_reply_to: None,
        references: None,
        draft_id: None,
        from_identity_id: identity.map(|(_, _, id)| *id),
        pgp: None,
        calendar: Some(reply),
    };
    let creds = SendCredentials { user_hash: session.user_hash.clone(), email: session.email.clone(), password: session.password.clone() };
    perform_send(&services.config, &services.transport, &services.smtp_client, &services.imap_client, &services.db_pool_manager, &creds, job).await?;
    Ok(organizer)
}

async fn keep_in_local_calendar(services: &AppServices, session: &SessionState, ics: &str, uid: &str, answer: PartStat) {
    let events = crate::calendar::ics::parse_ics(ics).unwrap_or_default();
    let uid = uid.to_string();
    let result = db::pool::with_user_db(&services.db_pool_manager, &session.user_hash, move |conn| {
        // Replace an earlier copy (an updated invitation moves the time).
        if let Some(old) = db::calendar::find_event_by_source_uid(conn, &uid)? {
            db::calendar::delete_event(conn, &old.id)?;
        }
        if answer == PartStat::Declined {
            return Ok(());
        }
        for mut ev in events.into_iter().take(1) {
            ev.source = "invite".to_string();
            ev.source_uid = Some(uid.clone());
            // The organizer's alarms are theirs: no reminder unless the user sets one.
            ev.reminder_minutes = None;
            if answer == PartStat::Tentative {
                ev.status = "tentative".to_string();
            }
            db::calendar::create_event(conn, &ev)?;
        }
        Ok(())
    })
    .await;
    if let Err(e) = result {
        tracing::warn!(error = %e, "Keeping the answered invitation in the calendar failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_organizer_has_to_be_the_sender() {
        let raw = "From: \"Bob Organizer\" <Bob@example.com>\r\nSender: calendar@example.org\r\nTo: alice@example.com\r\n";
        assert!(organizer_sent_it(raw, "bob@example.com"));
        assert!(organizer_sent_it(raw, "calendar@example.org"), "Sender counts");
        assert!(!organizer_sent_it(raw, "alice@example.com"), "a recipient is not the sender");
        assert!(!organizer_sent_it(raw, "mallory@example.net"));
        assert!(!organizer_sent_it("Subject: x\r\n", "bob@example.com"), "no From");
    }
}
