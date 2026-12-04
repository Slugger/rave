use std::sync::Arc;

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::Deserialize;

use crate::auth::session::SessionState;
use crate::config::AppConfig;
use crate::db;
use crate::db::filters::{CreateFilterRule, FilterAction, FilterRule, MessageContext, UpdateFilterRule};
use crate::error::AppError;
use crate::sieve::script::{RuleData, RuleEdit};
use crate::sieve::{ServerScript, server_mode};
use crate::imap::client::{ImapClient, ImapCredentials};
use crate::mail_transport::MailTransport;
use crate::smtp::client::{SendableMessage, SmtpClient, SmtpCredentials};

/// Owned copy of `MessageContext`'s fields, used to carry a message's
/// filter-matching context into a `with_user_db` closure (which must be
/// `'static`, so it can't hold borrows into the message list).
struct OwnedMessageContext {
    from_address: String,
    to_addresses: String,
    cc_addresses: String,
    subject: String,
    body_snippet: String,
    size: u32,
    has_attachments: bool,
    is_reply: bool,
}

/// Spawn a background task to push the given filter set to ManageSieve.
/// No-op if sieve_host is not configured. Failures are logged, not propagated.
fn push_sieve_async(config: &Arc<AppConfig>, session: &SessionState, rules: Vec<db::filters::FilterRule>) {
    if config.sieve_host.is_none() {
        return;
    }
    let config = Arc::clone(config);
    let email = session.email.clone();
    let password = session.password.clone();
    tokio::spawn(async move {
        crate::sieve::push_filters(&config, &email, &password, &rules).await;
    });
}

/// Create body: the rule fields, or (server-side Sieve mode) raw Sieve text.
#[derive(Deserialize)]
pub struct CreateBody {
    #[serde(flatten)]
    rule: CreateFilterRule,
    #[serde(default)]
    raw: Option<String>,
}

/// Update body: changed rule fields, or (server-side Sieve mode) raw Sieve text.
#[derive(Deserialize)]
pub struct UpdateBody {
    #[serde(flatten)]
    rule: UpdateFilterRule,
    #[serde(default)]
    raw: Option<String>,
}

async fn open_script(config: &AppConfig, session: &SessionState) -> Result<ServerScript, AppError> {
    ServerScript::open(config, &session.email, &session.password)
        .await
        .map_err(|e| {
            AppError::ServiceUnavailable(format!("Could not read the Sieve script: {e}"))
                .with_code(crate::error::codes::SIEVE_UNAVAILABLE)
                .with_detail(e)
        })
}

/// A rule that cannot be saved as given; the reason goes along as the detail.
fn invalid_filter(reason: String) -> AppError {
    AppError::BadRequest(reason.clone()).with_code(crate::error::codes::FILTER_INVALID).with_detail(reason)
}

/// Write the script back; the server's validation message is shown to the user.
async fn save_script(s: ServerScript) -> Result<(), AppError> {
    s.save().await.map_err(|e| {
        AppError::BadRequest(format!("The server rejected the filters: {e}"))
            .with_code(crate::error::codes::SIEVE_REJECTED)
            .with_detail(e)
    })
}

fn rules_response(rules: Vec<FilterRule>, config: &AppConfig) -> Response {
    Json(serde_json::json!({ "rules": rules, "source": if server_mode(config) { "sieve" } else { "local" } })).into_response()
}

/// Server-side Sieve rules tag with keywords; the editor works with tag ids.
/// Give each "tag" action the id of its keyword's tag.
async fn sieve_rules_with_tag_ids(
    db_pool_manager: &db::pool::DbPoolManager,
    user_hash: &str,
    mut rules: Vec<FilterRule>,
) -> Result<Vec<FilterRule>, AppError> {
    let keywords: Vec<String> = rules
        .iter()
        .flat_map(|r| r.actions.iter())
        .filter(|a| a.action_type == "tag")
        .filter_map(|a| a.action_value.clone())
        .collect();
    if keywords.is_empty() {
        return Ok(rules);
    }
    let ids = db::pool::with_user_db(db_pool_manager, user_hash, move |conn| {
        db::tags::tag_ids_for_keywords(conn, keywords.iter().map(String::as_str))
    })
    .await
    .map_err(AppError::InternalError)?;
    for a in rules.iter_mut().flat_map(|r| r.actions.iter_mut()).filter(|a| a.action_type == "tag") {
        if let Some(id) = a.action_value.as_ref().and_then(|kw| ids.get(&kw.to_ascii_lowercase())) {
            a.action_value = Some(id.clone());
        }
    }
    Ok(rules)
}

/// The editor's tag ids in "tag" actions as the keywords a Sieve script sets.
async fn actions_with_keywords(
    db_pool_manager: &db::pool::DbPoolManager,
    user_hash: &str,
    actions: Vec<FilterAction>,
) -> Result<Vec<FilterAction>, AppError> {
    if !actions.iter().any(|a| a.action_type == "tag") {
        return Ok(actions);
    }
    db::pool::with_user_db(db_pool_manager, user_hash, move |conn| {
        actions
            .into_iter()
            .map(|mut a| {
                if a.action_type == "tag" {
                    let value = a.action_value.as_deref().filter(|v| !v.is_empty()).ok_or("Choose a tag for the Tag action")?;
                    a.action_value = Some(db::tags::keyword_for_tag_value(conn, value)?);
                }
                Ok(a)
            })
            .collect()
    })
    .await
    .map_err(invalid_filter)
}

/// The rule with `id` from a server script's rules, tag actions as tag ids.
async fn sieve_rule(
    db_pool_manager: &db::pool::DbPoolManager,
    user_hash: &str,
    rules: Vec<FilterRule>,
    id: &str,
) -> Result<Option<FilterRule>, AppError> {
    let rule: Vec<FilterRule> = rules.into_iter().filter(|r| r.id == id).collect();
    Ok(sieve_rules_with_tag_ids(db_pool_manager, user_hash, rule).await?.into_iter().next())
}

/// `GET /api/filters`
pub async fn list_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let s = open_script(&config, &session).await?;
        let rules = s.script.rules();
        s.close().await;
        let rules = sieve_rules_with_tag_ids(&db_pool_manager, &session.user_hash, rules).await?;
        return Ok(rules_response(rules, &config));
    }
    let rules = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::filters::list_filters(conn)
    })
    .await
    .map_err(AppError::InternalError)?;
    Ok(rules_response(rules, &config))
}

/// `POST /api/filters`
pub async fn create_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(CreateBody { rule: body, raw }): Json<CreateBody>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let edit = match raw {
            Some(text) => RuleEdit::Raw { name: body.name, text },
            None => RuleEdit::Structured {
                name: body.name,
                data: RuleData {
                    enabled: body.enabled,
                    match_mode: body.match_mode,
                    conditions: body.conditions,
                    actions: actions_with_keywords(&db_pool_manager, &session.user_hash, body.actions).await?,
                    stop_processing: body.stop_processing,
                },
            },
        };
        let mut s = open_script(&config, &session).await?;
        let id = s.script.add(edit).map_err(invalid_filter)?;
        let rules = s.script.rules();
        let rule = sieve_rule(&db_pool_manager, &session.user_hash, rules, &id).await?;
        save_script(s).await?;
        return Ok(Json(rule).into_response());
    }
    let (rule, rules) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let rule = db::filters::create_filter(conn, &body)?;
        let rules = db::filters::list_filters(conn).unwrap_or_default();
        Ok((rule, rules))
    })
    .await
    .map_err(invalid_filter)?;
    push_sieve_async(&config, &session, rules);
    Ok(Json(rule).into_response())
}

/// `PUT /api/filters/{id}`
pub async fn update_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
    Json(UpdateBody { rule: body, raw }): Json<UpdateBody>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let mut s = open_script(&config, &session).await?;
        let current = s
            .script
            .rules()
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| AppError::NotFound("Filter rule not found".to_string()))?;
        let name = body.name.unwrap_or(current.name);
        let edit = match (raw, current.raw) {
            (Some(text), _) => RuleEdit::Raw { name, text },
            // A raw rule renamed or toggled without new text: keep its text.
            (None, Some(text)) if body.conditions.is_none() && body.actions.is_none() => RuleEdit::Raw { name, text },
            _ => RuleEdit::Structured {
                name,
                data: RuleData {
                    enabled: body.enabled.unwrap_or(current.enabled),
                    match_mode: body.match_mode.unwrap_or(current.match_mode),
                    conditions: body.conditions.unwrap_or(current.conditions),
                    actions: match body.actions {
                        Some(actions) => actions_with_keywords(&db_pool_manager, &session.user_hash, actions).await?,
                        None => current.actions,
                    },
                    stop_processing: body.stop_processing.unwrap_or(current.stop_processing),
                },
            },
        };
        s.script.update(&id, edit).map_err(invalid_filter)?;
        let rules = s.script.rules();
        let rule = sieve_rule(&db_pool_manager, &session.user_hash, rules, &id).await?;
        save_script(s).await?;
        return Ok(Json(rule).into_response());
    }
    let (rule, rules) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let rule = db::filters::update_filter(conn, &id, &body)?;
        let rules = db::filters::list_filters(conn).unwrap_or_default();
        Ok((rule, rules))
    })
    .await
    .map_err(invalid_filter)?;
    let rule = rule.ok_or_else(|| AppError::NotFound("Filter rule not found".to_string()))?;
    push_sieve_async(&config, &session, rules);
    Ok(Json(rule).into_response())
}

/// `DELETE /api/filters/{id}`
pub async fn delete_filter_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let mut s = open_script(&config, &session).await?;
        s.script.delete(&id).map_err(AppError::NotFound)?;
        save_script(s).await?;
        return Ok(Json(serde_json::json!({ "status": "ok" })).into_response());
    }
    let (deleted, rules) = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let deleted = db::filters::delete_filter(conn, &id)?;
        let rules = db::filters::list_filters(conn).unwrap_or_default();
        Ok((deleted, rules))
    })
    .await
    .map_err(AppError::InternalError)?;
    if !deleted {
        return Err(AppError::NotFound("Filter rule not found".to_string()));
    }
    push_sieve_async(&config, &session, rules);
    Ok(Json(serde_json::json!({ "status": "ok" })).into_response())
}

#[derive(Deserialize)]
pub struct ReorderBody {
    /// Ordered list of filter rule IDs. Rules are assigned priority 0, 1, 2, ... in this order.
    pub ids: Vec<String>,
}

/// `PUT /api/filters/reorder`
pub async fn reorder_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<ReorderBody>,
) -> Result<Response, AppError> {
    if server_mode(&config) {
        let mut s = open_script(&config, &session).await?;
        s.script.reorder(&body.ids).map_err(AppError::BadRequest)?;
        let rules = s.script.rules();
        save_script(s).await?;
        let rules = sieve_rules_with_tag_ids(&db_pool_manager, &session.user_hash, rules).await?;
        return Ok(rules_response(rules, &config));
    }
    let rules = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::filters::reorder_filters(conn, &body.ids)?;
        db::filters::list_filters(conn)
    })
    .await
    .map_err(AppError::InternalError)?;
    push_sieve_async(&config, &session, rules.clone());
    Ok(rules_response(rules, &config))
}

/// Name of the Sieve rule that holds senders marked "always junk".
const JUNK_SENDERS_RULE: &str = "Spam senders";

#[derive(Deserialize)]
pub struct JunkSenderBody {
    pub address: String,
    /// true: always file mail from this sender as junk; false: stop doing so.
    pub blocked: bool,
}

/// `POST /api/filters/junk-sender`
///
/// Server-side Sieve mode: add or remove `address` in the "Spam senders" rule, which
/// files mail from its senders into the Junk folder and is kept first in the script.
pub async fn junk_sender_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<JunkSenderBody>,
) -> Result<Response, AppError> {
    if !server_mode(&config) {
        return Err(AppError::BadRequest("Blocking senders needs server-side Sieve (SIEVE_SCRIPT)".to_string())
            .with_code(crate::error::codes::SIEVE_NOT_CONFIGURED));
    }
    let junk_folder = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        Ok(db::folders::find_folder_by_attribute(conn, "\\Junk").ok().flatten())
    })
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Spam".to_string());

    let mut s = open_script(&config, &session).await?;
    let changed = s
        .script
        .set_sender_blocked(JUNK_SENDERS_RULE, &body.address, &junk_folder, body.blocked)
        .map_err(invalid_filter)?;
    if changed {
        save_script(s).await?;
    } else {
        s.close().await;
    }
    Ok(Json(serde_json::json!({ "changed": changed, "rule": JUNK_SENDERS_RULE })).into_response())
}

/// `POST /api/filters/apply`
///
/// Runs all enabled filter rules against every message currently cached in INBOX.
/// Useful after creating or editing rules to apply them retroactively.
/// Returns the number of messages that matched at least one rule.
pub async fn apply_filters_handler(
    Extension(session): Extension<SessionState>,
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(imap_client): Extension<Arc<dyn ImapClient>>,
    Extension(transport): Extension<Arc<MailTransport>>,
    Extension(smtp_client): Extension<Arc<dyn SmtpClient>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Result<Response, AppError> {
    let messages = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::messages::list_messages_in_folder(conn, "INBOX")
    })
    .await
    .map_err(|e| AppError::InternalError(format!("Failed to list messages: {e}")))?;

    let creds = ImapCredentials {
        host: session.imap_host.clone(),
        port: session.imap_port,
        tls: session.imap_tls,
        email: session.email.clone(),
        password: session.password.clone(),
    };

    let smtp_host = config.smtp_host.as_deref().unwrap_or_default().to_string();
    let smtp_creds_opt: Option<SmtpCredentials> = if smtp_host.is_empty() {
        None
    } else {
        Some(SmtpCredentials {
            host: smtp_host.clone(),
            connect_host: transport.smtp_connect_host.clone(),
            port: config.smtp_port,
            tls: config.tls_enabled,
            email: session.email.clone(),
            password: session.password.clone(),
            tls_params: transport.smtp_tls_params.clone(),
            starttls: None,
            xoauth2: false,
        })
    };

    let server_rules: Option<Vec<FilterRule>> = if server_mode(&config) {
        let s = open_script(&config, &session).await?;
        let rules = s.script.rules();
        s.close().await;
        Some(sieve_rules_with_tag_ids(&db_pool_manager, &session.user_hash, rules).await?)
    } else {
        None
    };

    let mut applied = 0u32;
    let mut errors: Vec<String> = Vec::new();

    'msg: for msg in &messages {
        let owned_ctx = OwnedMessageContext {
            from_address: msg.from_address.clone(),
            to_addresses: msg.to_addresses.clone(),
            cc_addresses: msg.cc_addresses.clone(),
            subject: msg.subject.clone(),
            body_snippet: msg.snippet.clone(),
            size: msg.size,
            has_attachments: msg.has_attachments,
            is_reply: msg.in_reply_to.is_some(),
        };
        let server_rules = server_rules.clone();
        let matched = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
            let ctx = MessageContext {
                from_address: &owned_ctx.from_address,
                to_addresses: &owned_ctx.to_addresses,
                cc_addresses: &owned_ctx.cc_addresses,
                subject: &owned_ctx.subject,
                body_snippet: &owned_ctx.body_snippet,
                size: owned_ctx.size,
                has_attachments: owned_ctx.has_attachments,
                is_reply: owned_ctx.is_reply,
            };
            match server_rules {
                Some(rules) => Ok(db::filters::matching_rules_in(rules, &ctx)),
                None => db::filters::matching_rules(conn, &ctx),
            }
        })
        .await;
        let matched = match matched {
            Ok(m) => m,
            Err(e) => { errors.push(format!("uid {}: {e}", msg.uid)); continue; }
        };

        if matched.is_empty() {
            continue;
        }
        applied += 1;

        for rule in matched {
            for action in &rule.actions {
                match action.action_type.as_str() {
                    "mark_read" => {
                        match imap_client.add_flags(&creds, "INBOX", msg.uid, &["\\Seen"]).await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::update_message_flags(conn, "INBOX", uid, "\\Seen")
                                }).await;
                            }
                            Err(e) => errors.push(format!("uid {} mark_read: {e}", msg.uid)),
                        }
                    }
                    "mark_starred" => {
                        match imap_client.add_flags(&creds, "INBOX", msg.uid, &["\\Flagged"]).await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::update_message_flags(conn, "INBOX", uid, "\\Flagged")
                                }).await;
                            }
                            Err(e) => errors.push(format!("uid {} mark_starred: {e}", msg.uid)),
                        }
                    }
                    "move" => {
                        if let Some(ref target) = action.action_value {
                            match imap_client.move_message(&creds, "INBOX", msg.uid, target).await {
                                Ok(_) => {
                                    let uid = msg.uid;
                                    let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                        db::messages::delete_message(conn, "INBOX", uid)
                                    }).await;
                                    continue 'msg;
                                }
                                Err(e) => errors.push(format!("uid {} move: {e}", msg.uid)),
                            }
                        }
                    }
                    "delete" => {
                        match imap_client.move_message(&creds, "INBOX", msg.uid, "Trash").await {
                            Ok(_) => {
                                let uid = msg.uid;
                                let _ = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                    db::messages::delete_message(conn, "INBOX", uid)
                                }).await;
                                continue 'msg;
                            }
                            Err(e) => errors.push(format!("uid {} delete: {e}", msg.uid)),
                        }
                    }
                    "tag" => {
                        if let Some(ref tag_id) = action.action_value {
                            let tag_id = tag_id.clone();
                            let tag = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
                                db::tags::get_tag(conn, &tag_id)
                            }).await;
                            let ctx = crate::routes::tags::TagCtx {
                                imap_client: imap_client.as_ref(),
                                creds: &creds,
                                db_pool_manager: &db_pool_manager,
                                user_hash: &session.user_hash,
                            };
                            let result = match tag {
                                Ok(Some(tag)) => crate::routes::tags::set_tag_on_messages(ctx, &tag, "INBOX", vec![msg.uid], true).await.map(|_| ()),
                                Ok(None) => Ok(()),
                                Err(e) => Err(e),
                            };
                            if let Err(e) = result {
                                errors.push(format!("uid {} tag: {e}", msg.uid));
                            }
                        }
                    }
                    "forward" => {
                        if let (Some(forward_to), Some(smtp_creds)) = (&action.action_value, &smtp_creds_opt) {
                            let fwd = SendableMessage {
                                from: session.email.clone(),
                                to: vec![forward_to.clone()],
                                cc: vec![],
                                bcc: vec![],
                                subject: format!("Fwd: {}", msg.subject),
                                text_body: format!(
                                    "---------- Forwarded message ----------\nFrom: {}\nSubject: {}\n\n{}",
                                    msg.from_address, msg.subject, msg.snippet
                                ),
                                html_body: None,
                                in_reply_to: None,
                                reply_to: None,
                                references: None,
                                attachments: vec![],
                                auto_submitted: false,
                                pgp: None,
                                calendar: None,
                            };
                            if let Err(e) = smtp_client.send_message(smtp_creds, &fwd).await {
                                errors.push(format!("uid {} forward: {e}", msg.uid));
                            }
                        }
                    }
                    _ => {}
                }
            }
            if rule.stop_processing {
                break;
            }
        }
    }

    Ok(Json(serde_json::json!({ "applied": applied, "errors": errors })).into_response())
}
