use std::sync::Arc;

use axum::extract::Path;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;

use crate::auth::imap_auth::{self, AuthResult};
use crate::auth::session::{ServerEndpoint, SessionState};
use crate::auth::user_data;
use crate::config::AppConfig;
use crate::db;
use crate::mfa::crypto::MfaCrypto;
use crate::mfa::passkey::{self, PasskeyService};
use crate::mfa::second_factor::{self, Purpose, SecondFactorError};
use crate::mfa::totp;

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/// `GET /api/mfa/status`
pub async fn status(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Response {
    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        let totp_enabled = db::mfa::is_totp_enrolled(conn).unwrap_or(false);
        let passkey_count = db::mfa::list_passkeys_info(conn).map(|v| v.len()).unwrap_or(0);
        let passkey_only = db::mfa::get_mfa_settings(conn)
            .map(|s| s.passkey_only)
            .unwrap_or(false);
        let second_factor_count = db::mfa::count_second_factor_keys(conn).unwrap_or(0);
        Ok((totp_enabled, passkey_count, passkey_only, second_factor_count))
    })
    .await;

    let (totp_enabled, passkey_count, passkey_only, second_factor_count) = match result {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "mfa/status: failed to open user DB");
            return internal_error();
        }
    };

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({
            "totp_enabled": totp_enabled,
            "passkey_count": passkey_count,
            "passkey_only": passkey_only,
            "second_factor_count": second_factor_count,
        })
        .to_string(),
    )
        .into_response()
}

// ---------------------------------------------------------------------------
// TOTP
// ---------------------------------------------------------------------------

/// `POST /api/mfa/totp/setup`
pub async fn totp_setup(Extension(session): Extension<SessionState>) -> Response {
    let secret = match totp::generate_secret() {
        Ok(s) => s,
        Err(e) => {
            tracing::error!(error = %e, "totp/setup: secret generation failed");
            return internal_error();
        }
    };

    let url = match totp::get_url(&secret, &session.email, "Rave Mail") {
        Ok(u) => u,
        Err(e) => {
            tracing::error!(error = %e, "totp/setup: URL generation failed");
            return internal_error();
        }
    };

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({ "secret": secret, "url": url }).to_string(),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct TotpConfirmRequest {
    pub secret: String,
    pub code: String,
}

/// `POST /api/mfa/totp/confirm`
pub async fn totp_confirm(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(mfa_crypto): Extension<Arc<MfaCrypto>>,
    Json(body): Json<TotpConfirmRequest>,
) -> Response {
    if body.secret.trim().is_empty() || body.code.trim().is_empty() {
        return bad_request("Secret and code are required");
    }

    enum ConfirmOutcome {
        LockedOut,
        Invalid,
        Ok,
    }

    let secret = body.secret.clone();
    let code = body.code.clone();
    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        if totp::is_locked_out(conn).unwrap_or(false) {
            return Ok(ConfirmOutcome::LockedOut);
        }

        let valid = totp::verify_and_record(conn, &secret, &code)?;
        if !valid {
            return Ok(ConfirmOutcome::Invalid);
        }

        let (encrypted, nonce) = mfa_crypto
            .encrypt(secret.as_bytes())
            .map_err(|e| e.to_string())?;
        db::mfa::upsert_totp_secret(conn, &encrypted, &nonce)?;
        Ok(ConfirmOutcome::Ok)
    })
    .await;

    match result {
        Ok(ConfirmOutcome::LockedOut) => return unauthorized_response(),
        Ok(ConfirmOutcome::Invalid) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                [("content-type", "application/json")],
                serde_json::json!({
                    "error": {
                        "code": "INVALID_CODE",
                        "message": "The code is incorrect. Check your authenticator app and try again.",
                        "status": 422
                    }
                })
                .to_string(),
            )
                .into_response();
        }
        Ok(ConfirmOutcome::Ok) => {}
        Err(e) => {
            tracing::error!(error = %e, "totp/confirm: failed");
            return internal_error();
        }
    }

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({ "totp_enabled": true }).to_string(),
    )
        .into_response()
}

#[derive(Deserialize)]
pub struct TotpDeleteRequest {
    pub code: String,
}

/// `DELETE /api/mfa/totp`
///
/// Requires the current TOTP code to confirm the user still controls the authenticator.
pub async fn totp_delete(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(mfa_crypto): Extension<Arc<MfaCrypto>>,
    Json(body): Json<TotpDeleteRequest>,
) -> Response {
    if body.code.trim().is_empty() {
        return bad_request("A verification code is required to remove the authenticator app.");
    }

    enum DeleteOutcome {
        NotEnrolled,
        NotUtf8,
        LockedOut,
        Invalid,
        Ok,
    }

    let code = body.code.clone();
    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        let (encrypted, nonce) = match db::mfa::get_totp_secret(conn)? {
            Some(pair) => pair,
            None => return Ok(DeleteOutcome::NotEnrolled),
        };

        let secret_bytes = mfa_crypto
            .decrypt(&encrypted, &nonce)
            .map_err(|e| e.to_string())?;
        let secret_b32 = match String::from_utf8(secret_bytes) {
            Ok(s) => s,
            Err(_) => return Ok(DeleteOutcome::NotUtf8),
        };

        if totp::is_locked_out(conn).unwrap_or(false) {
            return Ok(DeleteOutcome::LockedOut);
        }

        let valid = totp::verify_and_record(conn, &secret_b32, &code)?;
        if !valid {
            return Ok(DeleteOutcome::Invalid);
        }

        db::mfa::delete_totp(conn)?;
        Ok(DeleteOutcome::Ok)
    })
    .await;

    match result {
        Ok(DeleteOutcome::NotEnrolled) => return bad_request("No authenticator app is enrolled."),
        Ok(DeleteOutcome::NotUtf8) => {
            tracing::error!("totp/delete: stored secret is not valid UTF-8");
            return internal_error();
        }
        Ok(DeleteOutcome::LockedOut) => return unauthorized_response(),
        Ok(DeleteOutcome::Invalid) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                [("content-type", "application/json")],
                serde_json::json!({
                    "error": {
                        "code": "INVALID_CODE",
                        "message": "The code is incorrect. Check your authenticator app and try again.",
                        "status": 422
                    }
                })
                .to_string(),
            )
                .into_response();
        }
        Ok(DeleteOutcome::Ok) => {}
        Err(e) => {
            tracing::error!(error = %e, "totp/delete: failed");
            return internal_error();
        }
    }

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({ "totp_enabled": false }).to_string(),
    )
        .into_response()
}

// ---------------------------------------------------------------------------
// Passkey registration
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct PasskeyRegisterBeginRequest {
    #[serde(default)]
    pub name: String,
}

/// `POST /api/mfa/passkey/register/begin`
pub async fn passkey_register_begin(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
    Json(body): Json<PasskeyRegisterBeginRequest>,
) -> Response {
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }

    // Collect existing credential IDs so the authenticator can exclude them.
    let existing_ids_result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        Ok(db::mfa::list_passkeys_info(conn)
            .unwrap_or_default()
            .into_iter()
            .map(|r| r.credential_id)
            .collect::<Vec<String>>())
    })
    .await;
    let existing_ids: Vec<String> = match existing_ids_result {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "passkey/register/begin: failed to open user DB");
            return internal_error();
        }
    };

    let user_id = uuid::Uuid::new_v4();
    let key_name = if body.name.trim().is_empty() {
        "Passkey".to_string()
    } else {
        body.name.trim().to_string()
    };

    match pk_svc.begin_registration(user_id, &session.email, key_name, existing_ids) {
        Ok((nonce, options)) => (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "passkey/register/begin: failed");
            internal_error()
        }
    }
}

#[derive(Deserialize)]
pub struct PasskeyRegisterCompleteRequest {
    pub nonce: String,
    pub credential: serde_json::Value,
}

/// `POST /api/mfa/passkey/register/complete`
pub async fn passkey_register_complete(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
    Json(body): Json<PasskeyRegisterCompleteRequest>,
) -> Response {
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }

    // Extract PRF output before handing credential to webauthn-rs.
    let prf_output = match passkey::extract_prf_output(&body.credential) {
        Some(b) => b,
        None => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                [("content-type", "application/json")],
                serde_json::json!({
                    "error": {
                        "code": "PRF_NOT_SUPPORTED",
                        "message": "Your authenticator or browser does not support the PRF extension. \
                                    Use Chrome with a platform authenticator (Touch ID, Face ID, Windows Hello) \
                                    or a compatible hardware key.",
                        "status": 422
                    }
                })
                .to_string(),
            )
                .into_response();
        }
    };

    let (new_passkey, prf_salt, key_name) =
        match pk_svc.finish_registration(&body.nonce, body.credential) {
            Ok(t) => t,
            Err(e) => {
                tracing::error!(error = %e, "passkey/register/complete: finish failed");
                return bad_request(&format!("Registration failed: {e}"));
            }
        };

    // Encrypt the user's IMAP password with the PRF output.
    let (encrypted_imap, imap_nonce) =
        match passkey::encrypt_with_prf(&prf_output, session.password.as_bytes()) {
            Ok(pair) => pair,
            Err(e) => {
                tracing::error!(error = %e, "passkey/register/complete: encrypt failed");
                return internal_error();
            }
        };

    let cred_id = passkey::passkey_cred_id(&new_passkey);
    let passkey_json = match passkey::serialize_passkey(&new_passkey) {
        Ok(j) => j,
        Err(e) => {
            tracing::error!(error = %e, "passkey/register/complete: serialize failed");
            return internal_error();
        }
    };

    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let cred_id = cred_id.clone();
        let passkey_json = passkey_json.clone();
        let prf_salt = prf_salt.clone();
        let key_name = key_name.clone();
        let imap_host = session.imap_host.clone();
        let imap_port = session.imap_port;
        let imap_tls = session.imap_tls;
        let smtp_host = session.smtp_host.clone();
        let smtp_port = session.smtp_port;
        let smtp_tls = session.smtp_tls;
        move |conn| {
            db::mfa::insert_passkey(
                conn,
                db::mfa::NewPasskey {
                    credential_id: &cred_id,
                    passkey_json: &passkey_json,
                    prf_salt: &prf_salt,
                    encrypted_imap: &encrypted_imap,
                    imap_nonce: &imap_nonce,
                    name: &key_name,
                },
                ServerEndpoint { host: imap_host, port: imap_port, tls: imap_tls },
                ServerEndpoint { host: smtp_host, port: smtp_port, tls: smtp_tls },
            )
        }
    })
    .await;

    match result {
        Ok(()) => (
            StatusCode::CREATED,
            [("content-type", "application/json")],
            serde_json::json!({
                "id": cred_id,
                "name": key_name,
            })
            .to_string(),
        )
            .into_response(),
        Err(e) if e.contains("UNIQUE constraint") => (
            StatusCode::CONFLICT,
            [("content-type", "application/json")],
            serde_json::json!({
                "error": {
                    "code": "ALREADY_ENROLLED",
                    "message": "This passkey is already enrolled.",
                    "status": 409
                }
            })
            .to_string(),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "passkey/register/complete: DB insert failed");
            internal_error()
        }
    }
}

// ---------------------------------------------------------------------------
// Passkey authentication (public routes - no auth_guard)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct PasskeyLoginBeginRequest {
    pub email: String,
}

/// `POST /api/mfa/passkey/login/begin`
pub async fn passkey_login_begin(
    Extension(config): Extension<Arc<AppConfig>>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
    Json(body): Json<PasskeyLoginBeginRequest>,
) -> Response {
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }

    // Before any check: the directory sign-in would read (users::login_case).
    let user_hash = crate::users::login_case::read_hash(&config, &body.email);
    let rp_id = config.webauthn_rp_id.as_deref().unwrap_or("localhost");

    // If the user directory does not exist the account has never been provisioned.
    // Return a fake challenge without touching the filesystem - this prevents both
    // a 500/200 existence oracle and DB/directory creation for arbitrary emails.
    let user_dir = std::path::Path::new(&config.data_dir).join(&user_hash);
    if !user_dir.exists() {
        let (nonce, options) = pk_svc.begin_authentication_fake(body.email, rp_id);
        return (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response();
    }

    let rows = match db::pool::with_user_db(&db_pool_manager, &user_hash, |conn| {
        db::mfa::list_passkeys_full(conn)
    })
    .await
    {
        Ok(r) => r,
        Err(e) => {
            tracing::error!(error = %e, "passkey/login/begin: DB error");
            let (nonce, options) = pk_svc.begin_authentication_fake(body.email, rp_id);
            return (
                StatusCode::OK,
                [("content-type", "application/json")],
                serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
            )
                .into_response();
        }
    };

    if rows.is_empty() {
        // Anti-enumeration: return a fake challenge identical in shape to a real one.
        // The stored state has no passkey data, so complete always rejects it with 401.
        let (nonce, options) = pk_svc.begin_authentication_fake(body.email, rp_id);
        return (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response();
    }

    let mut passkeys = Vec::with_capacity(rows.len());
    let mut cred_salts = std::collections::HashMap::new();

    for row in &rows {
        match passkey::deserialize_passkey(&row.passkey_json) {
            Ok(pk) => {
                cred_salts.insert(row.credential_id.clone(), row.prf_salt.clone());
                passkeys.push(pk);
            }
            Err(e) => {
                tracing::error!(
                    error = %e,
                    credential_id = %row.credential_id,
                    "passkey/login/begin: failed to deserialize passkey, skipping"
                );
            }
        }
    }

    if passkeys.is_empty() {
        return internal_error();
    }

    match pk_svc.begin_authentication(body.email, &passkeys, cred_salts) {
        Ok((nonce, options)) => (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "passkey/login/begin: ceremony error");
            internal_error()
        }
    }
}

#[derive(Deserialize)]
pub struct PasskeyLoginCompleteRequest {
    pub nonce: String,
    pub credential: serde_json::Value,
    #[serde(default)]
    pub remember: bool,
    pub browser_id: Option<String>,
}

/// `POST /api/mfa/passkey/login/complete`
pub async fn passkey_login_complete(
    services: super::AppServices,
    super::sessions::Client { info: client, .. }: super::sessions::Client,
    Json(body): Json<PasskeyLoginCompleteRequest>,
) -> Response {
    let ctx = crate::users::shutdown::UserServices::from_app(&services);
    let super::AppServices { store, config, db_pool_manager, transport, passkey_service: pk_svc, server_db, .. } = services;
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }

    let prf_output = match passkey::extract_prf_output(&body.credential) {
        Some(b) => b,
        None => {
            return unauthorized_response();
        }
    };

    let (auth_result, _prf_salt, email) =
        match pk_svc.finish_authentication(&body.nonce, body.credential.clone()) {
            Ok(t) => t,
            Err(e) => {
                tracing::warn!(error = %e, "passkey/login/complete: authentication failed");
                return unauthorized_response();
            }
        };

    // The passkey is read where it was enrolled (perhaps a directory still
    // named by the login as typed); the session gets the person's directory.
    let read_hash = crate::users::login_case::read_hash(&config, &email);
    let cred_id = URL_SAFE_NO_PAD.encode(auth_result.cred_id().as_ref());

    let row_result = db::pool::with_user_db(&db_pool_manager, &read_hash, {
        let cred_id = cred_id.clone();
        move |conn| db::mfa::get_passkey(conn, &cred_id)
    })
    .await;

    let row = match row_result {
        Ok(Some(r)) => r,
        Ok(None) => {
            tracing::error!(cred_id = %cred_id, "passkey/login/complete: credential not found in DB");
            return unauthorized_response();
        }
        Err(e) => {
            tracing::error!(error = %e, "passkey/login/complete: DB error");
            return internal_error();
        }
    };

    // Decrypt IMAP password using PRF output.
    let imap_password = match passkey::decrypt_with_prf(&prf_output, &row.encrypted_imap, &row.imap_nonce) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => {
                tracing::error!("passkey/login/complete: decrypted IMAP password is not UTF-8");
                return internal_error();
            }
        },
        Err(e) => {
            tracing::warn!(error = %e, "passkey/login/complete: PRF decrypt failed");
            return unauthorized_response();
        }
    };

    // Validate IMAP credentials with the decrypted password.
    let imap_result = imap_auth::validate_imap_credentials(
        &row.imap_host,
        transport.imap_connect_host_for(&row.imap_host),
        row.imap_port,
        row.imap_tls,
        &email,
        &imap_password,
        &transport.imap_connector,
    )
    .await;

    if !matches!(imap_result, AuthResult::Success) {
        tracing::warn!(email = %email, "passkey/login/complete: IMAP auth failed with decrypted credential - password may have changed");
        // The PRF decryption succeeded but IMAP rejected the result, which means
        // the mail password changed after this passkey was enrolled. Return a
        // distinct error so the client can prompt re-enrollment rather than
        // showing a generic "wrong password" message.
        return (
            StatusCode::UNAUTHORIZED,
            [("content-type", "application/json")],
            serde_json::json!({
                "error": {
                    "code": "PASSKEY_CREDENTIAL_STALE",
                    "message": "Your passkey is linked to an old password. Sign in with your password and re-enroll your passkey.",
                    "status": 401
                }
            })
            .to_string(),
        )
            .into_response();
    }

    // Update sign count - deserialize passkey, update, re-serialize and store.
    if let Ok(mut stored_pk) = passkey::deserialize_passkey(&row.passkey_json) {
        stored_pk.update_credential(&auth_result);
        if let Ok(updated_json) = passkey::serialize_passkey(&stored_pk) {
            let _ = db::pool::with_user_db(&db_pool_manager, &read_hash, {
                let cred_id = cred_id.clone();
                move |conn| db::mfa::update_passkey_json(conn, &cred_id, &updated_json)
            })
            .await;
        }
    }

    // Provision user data and create session (mirrors create_login_session in auth.rs).
    if db_pool_manager.flags().is_disabled(&email) {
        tracing::warn!(email = %email, "Passkey login refused: account disabled");
        return super::auth::json_error(StatusCode::FORBIDDEN, crate::error::codes::ACCOUNT_DISABLED, "This account is disabled");
    }
    let user_hash = match crate::users::login_case::settle(&ctx, &config, &email).await {
        Ok(h) => h,
        Err(e) => {
            tracing::error!(error = %e, "passkey/login/complete: could not move the data directory to the lower-case login");
            return internal_error();
        }
    };
    if !db_pool_manager.gate().reopen(&user_hash) {
        return service_unavailable("This account is being removed");
    }
    if let Err(e) = user_data::provision_user_data(&config.data_dir, &user_hash) {
        tracing::error!(error = %e, "passkey/login/complete: failed to provision user data");
        return internal_error();
    }

    let _ = db::pool::with_user_db(&db_pool_manager, &user_hash, {
        let email = email.clone();
        move |conn| {
            if let Ok(false) = db::identities::has_identities(conn) {
                let default_identity = db::identities::CreateIdentity {
                    email: email.clone(),
                    display_name: String::new(),
                    signature_html: String::new(),
                    is_default: true,
                };
                let _ = db::identities::create_identity(conn, &default_identity);
            }
            Ok(())
        }
    })
    .await;

    const REMEMBER_ME_HOURS: u64 = 30 * 24;
    let session_hours = if body.remember {
        REMEMBER_ME_HOURS
    } else {
        config.session_timeout_hours
    };

    let browser_id = body
        .browser_id
        .clone()
        .unwrap_or_else(|| store.create_browser());

    let (token, account_id) = store.add_account_to_browser(&browser_id, email.clone(), imap_password, user_hash.clone(), ServerEndpoint { host: row.imap_host.clone(), port: row.imap_port, tls: row.imap_tls }, ServerEndpoint { host: row.smtp_host.clone(), port: row.smtp_port, tls: row.smtp_tls });
    super::sessions::record_sign_in(&store, &db_pool_manager, &user_hash, &token, &client).await;
    crate::users::record_login(&server_db, &config.login_key(&email), &user_hash).await;

    let max_age = session_hours * 3600;
    let secure = config.environment != "development";

    let browser_cookie = format!(
        "rav_browser={};{} SameSite=Strict; Path=/; Max-Age={}",
        browser_id,
        if secure { " Secure;" } else { "" },
        max_age,
    );
    let session_cookie = format!(
        "rav_session_{}={};{} HttpOnly; SameSite=Strict; Path=/; Max-Age={}",
        account_id,
        token,
        if secure { " Secure;" } else { "" },
        max_age,
    );

    let body_json = serde_json::json!({
        "account": {
            "id": account_id,
            "email": email,
            "imapHost": row.imap_host,
            "smtpHost": row.smtp_host,
        }
    })
    .to_string();

    let mut response = (
        StatusCode::CREATED,
        [("content-type", "application/json")],
        body_json,
    )
        .into_response();

    let headers = response.headers_mut();
    if let Ok(v) = browser_cookie.parse() {
        headers.append("set-cookie", v);
    }
    if let Ok(v) = session_cookie.parse() {
        headers.append("set-cookie", v);
    }
    response
}

// ---------------------------------------------------------------------------
// Passkey management (authenticated routes)
// ---------------------------------------------------------------------------

/// `GET /api/mfa/passkeys`
pub async fn passkey_list(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Response {
    let infos = match db::pool::with_user_db(&db_pool_manager, &session.user_hash, |conn| {
        db::mfa::list_passkeys_info(conn)
    })
    .await
    {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "passkey/list: DB error");
            return internal_error();
        }
    };

    let items: Vec<serde_json::Value> = infos
        .into_iter()
        .map(|r| {
            serde_json::json!({
                "id": r.credential_id,
                "name": r.name,
                "created_at": r.created_at,
            })
        })
        .collect();

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({ "passkeys": items }).to_string(),
    )
        .into_response()
}

/// `DELETE /api/mfa/passkeys/{id}`
pub async fn passkey_delete(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(cred_id): Path<String>,
) -> Response {
    enum DeleteOutcome {
        LastPasskey,
        Deleted(bool),
    }

    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        // Refuse to delete the last passkey while passkey-only mode is enabled -
        // that would fully lock the account out with no recovery path except admin
        // intervention.
        if db::mfa::get_mfa_settings(conn)
            .map(|s| s.passkey_only)
            .unwrap_or(false)
        {
            let count = db::mfa::list_passkeys_info(conn).map(|v| v.len()).unwrap_or(0);
            if count <= 1 {
                return Ok(DeleteOutcome::LastPasskey);
            }
        }

        let deleted = db::mfa::delete_passkey(conn, &cred_id)?;
        Ok(DeleteOutcome::Deleted(deleted))
    })
    .await;

    match result {
        Ok(DeleteOutcome::LastPasskey) => bad_request(
            "Cannot remove the last passkey while passkey-only mode is enabled. \
             Disable passkey-only mode first.",
        ),
        Ok(DeleteOutcome::Deleted(true)) => (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "deleted": true }).to_string(),
        )
            .into_response(),
        Ok(DeleteOutcome::Deleted(false)) => (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json")],
            serde_json::json!({
                "error": {
                    "code": "NOT_FOUND",
                    "message": "Passkey not found.",
                    "status": 404
                }
            })
            .to_string(),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "passkey/delete: DB error");
            internal_error()
        }
    }
}

#[derive(Deserialize)]
pub struct PasskeyOnlyRequest {
    pub enabled: bool,
}

/// `PUT /api/mfa/settings/passkey-only`
pub async fn passkey_only_set(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Json(body): Json<PasskeyOnlyRequest>,
) -> Response {
    enum SetOutcome {
        NoPasskeys,
        Ok,
    }

    let enabled = body.enabled;
    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        // Disallow enabling passkey-only when no passkeys are enrolled.
        if enabled && !db::mfa::has_passkeys(conn)? {
            return Ok(SetOutcome::NoPasskeys);
        }

        db::mfa::set_passkey_only(conn, enabled)?;
        Ok(SetOutcome::Ok)
    })
    .await;

    match result {
        Ok(SetOutcome::NoPasskeys) => {
            return bad_request("Cannot enable passkey-only mode without at least one enrolled passkey.");
        }
        Ok(SetOutcome::Ok) => {}
        Err(e) => {
            tracing::error!(error = %e, "passkey-only/set: DB error");
            return internal_error();
        }
    }

    (
        StatusCode::OK,
        [("content-type", "application/json")],
        serde_json::json!({ "passkey_only": body.enabled }).to_string(),
    )
        .into_response()
}

// ---------------------------------------------------------------------------
// Second-factor passkeys (mfa/second_factor.rs): after the password, no PRF
// ---------------------------------------------------------------------------

/// Longest name of a second-factor passkey, in characters.
const KEY_NAME_MAX: usize = 64;

/// The user's second-factor keys, deserialized.
async fn load_second_factor_keys(
    db_pool_manager: &Arc<db::pool::DbPoolManager>,
    user_hash: &str,
) -> Result<Vec<webauthn_rs::prelude::SecurityKey>, String> {
    let rows = db::pool::with_user_db(db_pool_manager, user_hash, db::mfa::list_second_factor_keys_full).await?;
    Ok(second_factor::keys_from_rows(&rows))
}

fn second_factor_error(e: SecondFactorError, what: &str) -> Response {
    match e {
        SecondFactorError::NotConfigured => service_unavailable("Passkeys are not configured on this server"),
        SecondFactorError::Busy => service_unavailable("Too many passkey requests; try again in a few minutes"),
        SecondFactorError::Expired => bad_request("The passkey request expired; try again"),
        SecondFactorError::AlreadyEnrolled => already_enrolled(),
        SecondFactorError::Invalid(msg) => {
            tracing::warn!(error = %msg, "{what}");
            bad_request("The passkey could not be verified")
        }
    }
}

#[derive(Deserialize)]
pub struct SecondFactorRegisterBeginRequest {
    #[serde(default)]
    pub name: String,
}

/// `POST /api/mfa/second-factor/register/begin`
pub async fn second_factor_register_begin(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
    Json(body): Json<SecondFactorRegisterBeginRequest>,
) -> Response {
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }
    let existing = match load_second_factor_keys(&db_pool_manager, &session.user_hash).await {
        Ok(k) => k,
        Err(e) => {
            tracing::error!(error = %e, "second-factor/register/begin: DB error");
            return internal_error();
        }
    };
    let name: String = body.name.trim().chars().take(KEY_NAME_MAX).collect();
    let name = if name.is_empty() { "Passkey".to_string() } else { name };
    match pk_svc.begin_second_factor_registration(&session.user_hash, &session.email, name, &existing) {
        Ok((nonce, options)) => (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response(),
        Err(e) => second_factor_error(e, "second-factor/register/begin"),
    }
}

#[derive(Deserialize)]
pub struct SecondFactorRegisterCompleteRequest {
    pub nonce: String,
    pub credential: serde_json::Value,
}

/// `POST /api/mfa/second-factor/register/complete`
pub async fn second_factor_register_complete(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
    Json(body): Json<SecondFactorRegisterCompleteRequest>,
) -> Response {
    let (key, name) = match pk_svc.finish_second_factor_registration(&body.nonce, &session.user_hash, body.credential) {
        Ok(t) => t,
        Err(e) => return second_factor_error(e, "second-factor/register/complete: finish failed"),
    };
    let cred_id = second_factor::key_cred_id(&key);
    let json = match second_factor::serialize_key(&key) {
        Ok(j) => j,
        Err(e) => {
            tracing::error!(error = %e, "second-factor/register/complete: serialize failed");
            return internal_error();
        }
    };
    let result = db::pool::with_user_db(&db_pool_manager, &session.user_hash, {
        let (cred_id, name) = (cred_id.clone(), name.clone());
        move |conn| {
            // The same authenticator as a passwordless passkey of this user
            // is refused too: one credential, one role.
            if db::mfa::get_passkey(conn, &cred_id)?.is_some() {
                return Err("UNIQUE constraint: passwordless passkey".to_string());
            }
            db::mfa::insert_second_factor_key(conn, &cred_id, &json, &name)
        }
    })
    .await;
    match result {
        Ok(()) => (
            StatusCode::CREATED,
            [("content-type", "application/json")],
            serde_json::json!({ "id": cred_id, "name": name }).to_string(),
        )
            .into_response(),
        Err(e) if e.contains("UNIQUE constraint") => already_enrolled(),
        Err(e) => {
            tracing::error!(error = %e, "second-factor/register/complete: DB insert failed");
            internal_error()
        }
    }
}

/// `GET /api/mfa/second-factor/keys`
pub async fn second_factor_list(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
) -> Response {
    let infos = match db::pool::with_user_db(&db_pool_manager, &session.user_hash, db::mfa::list_second_factor_keys_info).await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!(error = %e, "second-factor/list: DB error");
            return internal_error();
        }
    };
    let keys: Vec<serde_json::Value> = infos
        .into_iter()
        .map(|k| {
            serde_json::json!({
                "id": k.credential_id,
                "name": k.name,
                "created_at": k.created_at,
                "last_used_at": k.last_used_at,
            })
        })
        .collect();
    (StatusCode::OK, [("content-type", "application/json")], serde_json::json!({ "keys": keys }).to_string()).into_response()
}

/// `DELETE /api/mfa/second-factor/keys/{id}`
pub async fn second_factor_delete(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Path(cred_id): Path<String>,
) -> Response {
    match db::pool::with_user_db(&db_pool_manager, &session.user_hash, move |conn| {
        db::mfa::delete_second_factor_key(conn, &cred_id)
    })
    .await
    {
        Ok(true) => (StatusCode::OK, [("content-type", "application/json")], serde_json::json!({ "deleted": true }).to_string())
            .into_response(),
        Ok(false) => (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json")],
            serde_json::json!({
                "error": { "code": "NOT_FOUND", "message": "Passkey not found.", "status": 404 }
            })
            .to_string(),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(error = %e, "second-factor/delete: DB error");
            internal_error()
        }
    }
}

/// `POST /api/mfa/second-factor/challenge`: a challenge for the signed-in
/// user's second-factor passkeys, for an administrator's re-authentication
/// (`routes/admin.rs`). 404 when they have none.
pub async fn second_factor_challenge(
    Extension(session): Extension<SessionState>,
    Extension(db_pool_manager): Extension<Arc<db::pool::DbPoolManager>>,
    Extension(pk_svc): Extension<Arc<PasskeyService>>,
) -> Response {
    if pk_svc.webauthn.is_none() {
        return service_unavailable("Passkeys are not configured on this server");
    }
    let keys = match load_second_factor_keys(&db_pool_manager, &session.user_hash).await {
        Ok(k) => k,
        Err(e) => {
            tracing::error!(error = %e, "second-factor/challenge: DB error");
            return internal_error();
        }
    };
    if keys.is_empty() {
        return (
            StatusCode::NOT_FOUND,
            [("content-type", "application/json")],
            serde_json::json!({
                "error": { "code": "NOT_FOUND", "message": "No passkey for two-step verification.", "status": 404 }
            })
            .to_string(),
        )
            .into_response();
    }
    match pk_svc.begin_second_factor_authentication(&session.user_hash, Purpose::Reauth, &keys) {
        Ok((nonce, options)) => (
            StatusCode::OK,
            [("content-type", "application/json")],
            serde_json::json!({ "nonce": nonce, "options": options }).to_string(),
        )
            .into_response(),
        Err(e) => second_factor_error(e, "second-factor/challenge"),
    }
}

/// A passkey's answer to a second-factor challenge, as sent with a sign-in
/// or re-authentication.
#[derive(Clone, Deserialize)]
pub struct SecondFactorAssertion {
    pub nonce: String,
    pub credential: serde_json::Value,
}

/// A challenge for sign-in: before the password is checked (as the TOTP
/// prompt is), bound to the data directory read for this login.
pub(crate) fn sign_in_challenge(
    pk_svc: &PasskeyService,
    user_hash: &str,
    keys: &[webauthn_rs::prelude::SecurityKey],
) -> Option<serde_json::Value> {
    match pk_svc.begin_second_factor_authentication(user_hash, Purpose::SignIn, keys) {
        Ok((nonce, options)) => Some(serde_json::json!({ "nonce": nonce, "options": options })),
        Err(e) => {
            tracing::warn!(error = %e, "login: no second-factor passkey challenge");
            None
        }
    }
}

/// Check a second-factor passkey answer to a challenge made for the user of
/// `user_hash` and `purpose`. The ceremony is used up whatever the outcome;
/// nothing is stored: [`settle_second_factor`] does that once the password
/// was checked too.
pub(crate) fn check_second_factor(
    pk_svc: &PasskeyService,
    user_hash: &str,
    purpose: Purpose,
    assertion: SecondFactorAssertion,
) -> Option<webauthn_rs::prelude::AuthenticationResult> {
    match pk_svc.finish_second_factor_authentication(&assertion.nonce, user_hash, purpose, assertion.credential) {
        Ok(r) => Some(r),
        Err(e) => {
            tracing::warn!(error = %e, "second-factor passkey not accepted");
            None
        }
    }
}

/// The outcome of [`check_second_factor`] in the user's database: a key
/// that is still enrolled gets its sign count and last use stored and the
/// lockout counter is reset (`Ok(true)`); otherwise (no result, or the key
/// was removed since the challenge was made) the counter goes up as for a
/// wrong TOTP code (`Ok(false)`). The caller checks the lockout first.
pub(crate) async fn settle_second_factor(
    db_pool_manager: &Arc<db::pool::DbPoolManager>,
    user_hash: &str,
    verified: Option<webauthn_rs::prelude::AuthenticationResult>,
) -> Result<bool, String> {
    db::pool::with_user_db(db_pool_manager, user_hash, move |conn| {
        let key = verified.and_then(|auth| {
            let cred_id = URL_SAFE_NO_PAD.encode(auth.cred_id().as_ref());
            match db::mfa::get_second_factor_key(conn, &cred_id) {
                Ok(Some(json)) => Some((auth, cred_id, json)),
                _ => None,
            }
        });
        let Some((auth, cred_id, json)) = key else {
            db::mfa::increment_lockout(conn, totp::MAX_FAILURES, totp::LOCKOUT_SECONDS)?;
            return Ok(false);
        };
        let mut key = second_factor::deserialize_key(&json)?;
        key.update_credential(&auth);
        db::mfa::record_second_factor_key_use(conn, &cred_id, &second_factor::serialize_key(&key)?)?;
        db::mfa::reset_lockout(conn)?;
        Ok(true)
    })
    .await
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn already_enrolled() -> Response {
    (
        StatusCode::CONFLICT,
        [("content-type", "application/json")],
        serde_json::json!({
            "error": {
                "code": "ALREADY_ENROLLED",
                "message": "This passkey is already enrolled.",
                "status": 409
            }
        })
        .to_string(),
    )
        .into_response()
}

fn internal_error() -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        [("content-type", "application/json")],
        serde_json::json!({
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An internal error occurred",
                "status": 500
            }
        })
        .to_string(),
    )
        .into_response()
}

fn bad_request(msg: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        [("content-type", "application/json")],
        serde_json::json!({
            "error": {
                "code": "BAD_REQUEST",
                "message": msg,
                "status": 400
            }
        })
        .to_string(),
    )
        .into_response()
}

fn unauthorized_response() -> Response {
    (
        StatusCode::UNAUTHORIZED,
        [("content-type", "application/json")],
        serde_json::json!({
            "error": {
                "code": "UNAUTHORIZED",
                "message": "Authentication failed",
                "status": 401
            }
        })
        .to_string(),
    )
        .into_response()
}

fn service_unavailable(msg: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        [("content-type", "application/json")],
        serde_json::json!({
            "error": {
                "code": "SERVICE_UNAVAILABLE",
                "message": msg,
                "status": 503
            }
        })
        .to_string(),
    )
        .into_response()
}
