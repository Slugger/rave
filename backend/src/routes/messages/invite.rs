//! Meeting invitations in a message: `GET /api/messages/{folder}/{uid}/invite`
//! shows the event and your answer, `POST` sends your answer to the organizer
//! (iMIP reply, see `crate::calendar::invite`).

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use super::{build_creds, cipher_for};
use crate::auth::session::SessionState;
use crate::calendar::invite::{build_reply, parse_invite, Invite, PartStat};
use crate::db;
use crate::error::AppError;
use crate::folder_cipher::FolderId;
use crate::imap::types::ImapMessageBody;
use crate::routes::send::{perform_send, SendCredentials, SendJob};
use crate::routes::AppServices;

/// The iCalendar text of a message: its `text/calendar` part or `.ics` attachment.
fn calendar_text(body: &ImapMessageBody) -> Option<String> {
    let part = body.attachments.iter().find(|a| {
        let ct = a.content_type.to_ascii_lowercase();
        ct.starts_with("text/calendar")
            || ct.starts_with("application/ics")
            || a.filename.as_deref().is_some_and(|f| f.to_ascii_lowercase().ends_with(".ics"))
    })?;
    String::from_utf8(part.data.clone()).ok()
}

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

async fn load(services: &AppServices, session: &SessionState, folder_id: &FolderId, uid: u32) -> Result<(String, Invite), AppError> {
    let folder = cipher_for(session).decrypt(folder_id)?;
    let creds = build_creds(session, &services.config)?;
    let body = services
        .imap_client
        .fetch_body(&creds, &folder, uid)
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("IMAP error: {e}")))?;
    let ics = calendar_text(&body).ok_or_else(|| AppError::NotFound("No invitation in this message".to_string()))?;
    let invite = parse_invite(&ics).ok_or_else(|| AppError::NotFound("The invitation could not be read".to_string()))?;
    Ok((ics, invite))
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
    let me = my_attendee(&invite, &mine).map(|a| MeResponse { email: a.email.clone(), partstat: a.partstat.clone() });
    Ok(Json(InviteResponse { invite, me }).into_response())
}

#[derive(Deserialize)]
pub struct ReplyBody {
    /// ACCEPTED, TENTATIVE or DECLINED.
    pub response: String,
}

pub async fn reply_invite(
    Extension(session): Extension<SessionState>,
    services: AppServices,
    Path((folder_id, uid)): Path<(FolderId, u32)>,
    Json(body): Json<ReplyBody>,
) -> Result<Response, AppError> {
    let answer = PartStat::parse(&body.response).ok_or_else(|| AppError::BadRequest("Unknown response".to_string()))?;
    let (ics, invite) = load(&services, &session, &folder_id, uid).await?;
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

    let now = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let reply = build_reply(&ics, &attendee.email, name, answer, &now).map_err(AppError::BadRequest)?;
    let who = name.unwrap_or(&attendee.email);

    let job = SendJob {
        to: vec![organizer],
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
    Ok(Json(serde_json::json!({ "status": "sent", "partstat": answer.as_str() })).into_response())
}
