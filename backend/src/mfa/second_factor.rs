//! Passkeys as a second factor: asked for after the password, as TOTP is.
//!
//! Passwordless passkeys (`passkey.rs`) need the PRF extension, whose output
//! unwraps the IMAP password; many password managers and some browsers do not
//! return it. A second-factor passkey only proves possession of the
//! credential, so it needs no PRF and works with any authenticator. They are
//! webauthn-rs `SecurityKey`s (user verification *preferred*), kept in their
//! own table (`mfa_second_factor_keys`, V092).
//!
//! Every pending ceremony is bound to the user's data directory (and, for
//! authentication, to what it is for), expires after [`CEREMONY_TTL`] and is
//! used once: `finish_*` removes it whatever the outcome.

use std::time::{Duration, Instant};

use dashmap::DashMap;
use webauthn_rs::prelude::{
    AuthenticationResult, CredentialID, PublicKeyCredential, RegisterPublicKeyCredential, SecurityKey,
    SecurityKeyAuthentication, SecurityKeyRegistration, WebauthnError,
};

use super::passkey::PasskeyService;

/// How long a challenge may be answered.
pub const CEREMONY_TTL: Duration = Duration::from_secs(300);

/// Most ceremonies waiting at once (each map). When full, a new one is
/// refused: nobody's waiting challenge is thrown out for another's. With
/// [`MAX_PER_SOURCE_TOTAL`], filling it takes a thousand sources (IPv6 counts
/// by its /64); a waiting ceremony is a few kilobytes at most.
pub const MAX_PENDING: usize = 20_000;

/// Most ceremonies waiting per account, purpose and source (an address, see
/// `mfa::totp::source_key`); a new one replaces that source's oldest.
/// Sign-in challenges are handed out before the password is checked, so
/// anyone can ask for them: counted per source, asking cannot replace the
/// challenge the account's owner is answering elsewhere.
pub const MAX_PER_SOURCE: usize = 5;

/// Most sign-in ceremonies waiting per source across all accounts; a new one
/// replaces that source's oldest. Without it one source asking for many
/// accounts could fill the map ([`MAX_PENDING`]) and so refuse everyone.
pub const MAX_PER_SOURCE_TOTAL: usize = 20;

/// Make room in `map` for one more ceremony of the account, purpose and
/// source `mine` picks out: its oldest beyond [`MAX_PER_SOURCE`] go, and of
/// those `from_source` picks out (the same source, any account) the oldest
/// beyond [`MAX_PER_SOURCE_TOTAL`]. When the map is full the stale ones go;
/// if it is still full, `false`: the new one is refused (other sources' are
/// never evicted for it).
#[must_use]
pub(crate) fn make_room<V>(
    map: &DashMap<String, V>,
    mine: impl Fn(&V) -> bool,
    from_source: impl Fn(&V) -> bool,
    created: impl Fn(&V) -> Instant,
    ttl: Duration,
) -> bool {
    let evict_oldest = |pick: &dyn Fn(&V) -> bool, cap: usize| {
        let mut own: Vec<(String, Instant)> =
            map.iter().filter(|e| pick(e.value())).map(|e| (e.key().clone(), created(e.value()))).collect();
        if own.len() >= cap {
            own.sort_by_key(|(_, at)| *at);
            for (nonce, _) in own.iter().take(own.len() + 1 - cap) {
                map.remove(nonce);
            }
        }
    };
    evict_oldest(&mine, MAX_PER_SOURCE);
    evict_oldest(&from_source, MAX_PER_SOURCE_TOTAL);
    if map.len() >= MAX_PENDING {
        map.retain(|_, v| created(v).elapsed() < ttl);
    }
    map.len() < MAX_PENDING
}

/// What an authentication challenge is for: one made for signing in cannot
/// be used for an administrator's re-authentication, nor the other way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Purpose {
    SignIn,
    Reauth,
}

pub struct PendingRegistration {
    state: SecurityKeyRegistration,
    /// The user's keys at the start, excluded from this registration.
    excluded: Vec<CredentialID>,
    user_hash: String,
    name: String,
    created_at: Instant,
}

pub struct PendingAuthentication {
    state: SecurityKeyAuthentication,
    user_hash: String,
    purpose: Purpose,
    /// Who asked for it (`mfa::totp::source_key`).
    source: String,
    created_at: Instant,
}

/// The pending second-factor ceremonies (kept in [`PasskeyService`]).
#[derive(Default)]
pub struct SecondFactorCeremonies {
    reg: DashMap<String, PendingRegistration>,
    auth: DashMap<String, PendingAuthentication>,
}

impl SecondFactorCeremonies {
    pub fn purge_stale(&self) {
        self.reg.retain(|_, v| v.created_at.elapsed() < CEREMONY_TTL);
        self.auth.retain(|_, v| v.created_at.elapsed() < CEREMONY_TTL);
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum SecondFactorError {
    /// WEBAUTHN_RP_ID / WEBAUTHN_RP_ORIGIN are not set.
    NotConfigured,
    /// Unknown, used or expired nonce, or one made for another user or purpose.
    Expired,
    /// The authenticator is enrolled already (it was in the excluded list).
    AlreadyEnrolled,
    /// The credential did not verify.
    Invalid(String),
    /// Too many ceremonies are waiting ([`MAX_PENDING`]); try again later.
    Busy,
}

impl std::fmt::Display for SecondFactorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotConfigured => write!(f, "passkeys are not configured"),
            Self::Expired => write!(f, "ceremony expired or nonce invalid"),
            Self::AlreadyEnrolled => write!(f, "this passkey is enrolled already"),
            Self::Invalid(e) => write!(f, "{e}"),
            Self::Busy => write!(f, "too many ceremonies are waiting"),
        }
    }
}

/// Options for the browser that suit a passkey from anywhere: no
/// `hints: ["security-key"]` (Chrome would offer only a USB key, not a
/// password manager or the device's own passkeys) and no `credProtect`
/// (a security key without a PIN could not use a credential that requires
/// user verification; second-factor verification is *preferred*, not
/// required, as the password is the other factor).
fn open_to_any_authenticator(options: &mut serde_json::Value) {
    if let Some(pk) = options.get_mut("publicKey").and_then(|v| v.as_object_mut()) {
        pk.remove("hints");
        if let Some(ext) = pk.get_mut("extensions").and_then(|v| v.as_object_mut()) {
            ext.retain(|k, _| k == "credProps");
        }
    }
}

fn credential_ids(keys: &[SecurityKey]) -> Vec<CredentialID> {
    keys.iter().map(|k| k.cred_id().clone()).collect()
}

impl PasskeyService {
    fn webauthn_or_err(&self) -> Result<&webauthn_rs::prelude::Webauthn, SecondFactorError> {
        self.webauthn.as_ref().ok_or(SecondFactorError::NotConfigured)
    }

    /// Begin enrolling a second-factor passkey for the user of `user_hash`.
    /// `existing` are the user's second-factor keys (excluded, so the same
    /// authenticator is not added twice). Returns `(nonce, creation options)`.
    pub fn begin_second_factor_registration(
        &self,
        user_hash: &str,
        email: &str,
        name: String,
        existing: &[SecurityKey],
    ) -> Result<(String, serde_json::Value), SecondFactorError> {
        let wbn = self.webauthn_or_err()?;
        let sf = &self.second_factor;
        // The signed-in user's own: counted per account.
        if !make_room(&sf.reg, |p| p.user_hash == user_hash, |_| false, |p| p.created_at, CEREMONY_TTL) {
            return Err(SecondFactorError::Busy);
        }
        let exclude = credential_ids(existing);
        let (ccr, state) = wbn
            .start_securitykey_registration(
                uuid::Uuid::new_v4(),
                email,
                email,
                (!exclude.is_empty()).then(|| exclude.clone()),
                None,
                None,
            )
            .map_err(|e| SecondFactorError::Invalid(format!("start_securitykey_registration: {e}")))?;
        let mut options =
            serde_json::to_value(&ccr).map_err(|e| SecondFactorError::Invalid(format!("serialize options: {e}")))?;
        open_to_any_authenticator(&mut options);
        let nonce = Self::generate_nonce();
        sf.reg.insert(
            nonce.clone(),
            PendingRegistration { state, excluded: exclude, user_hash: user_hash.to_string(), name, created_at: Instant::now() },
        );
        Ok((nonce, options))
    }

    /// Finish enrolling: the new key and the name given at the start.
    pub fn finish_second_factor_registration(
        &self,
        nonce: &str,
        user_hash: &str,
        credential: serde_json::Value,
    ) -> Result<(SecurityKey, String), SecondFactorError> {
        let wbn = self.webauthn_or_err()?;
        // Another user's nonce is left alone (and not used up).
        let (_, pending) =
            self.second_factor.reg.remove_if(nonce, |_, p| p.user_hash == user_hash).ok_or(SecondFactorError::Expired)?;
        if pending.created_at.elapsed() >= CEREMONY_TTL {
            return Err(SecondFactorError::Expired);
        }
        let reg: RegisterPublicKeyCredential = serde_json::from_value(credential)
            .map_err(|e| SecondFactorError::Invalid(format!("invalid credential JSON: {e}")))?;
        // An excluded key is refused by webauthn-rs (0.5.5 reports it as
        // CredentialAlteredAlgFromRequest); say so plainly.
        let enrolled_already = pending.excluded.iter().any(|id| id.as_slice() == reg.raw_id.as_slice());
        let key = wbn.finish_securitykey_registration(&reg, &pending.state).map_err(|e| match e {
            _ if enrolled_already => SecondFactorError::AlreadyEnrolled,
            WebauthnError::CredentialExcludedFromRequest | WebauthnError::CredentialAlreadyExists => {
                SecondFactorError::AlreadyEnrolled
            }
            e => SecondFactorError::Invalid(format!("finish_securitykey_registration: {e}")),
        })?;
        Ok((key, pending.name))
    }

    /// Begin a second-factor check for the user of `user_hash` with their
    /// enrolled `keys` (not empty), asked for by `source`. Returns `(nonce,
    /// request options)`.
    pub fn begin_second_factor_authentication(
        &self,
        user_hash: &str,
        purpose: Purpose,
        keys: &[SecurityKey],
        source: &str,
    ) -> Result<(String, serde_json::Value), SecondFactorError> {
        let wbn = self.webauthn_or_err()?;
        let sf = &self.second_factor;
        let mine = |p: &PendingAuthentication| p.user_hash == user_hash && p.purpose == purpose && p.source == source;
        if !make_room(&sf.auth, mine, |p| p.source == source, |p| p.created_at, CEREMONY_TTL) {
            return Err(SecondFactorError::Busy);
        }
        let (rcr, state) = wbn
            .start_securitykey_authentication(keys)
            .map_err(|e| SecondFactorError::Invalid(format!("start_securitykey_authentication: {e}")))?;
        let mut options =
            serde_json::to_value(&rcr).map_err(|e| SecondFactorError::Invalid(format!("serialize options: {e}")))?;
        open_to_any_authenticator(&mut options);
        let nonce = Self::generate_nonce();
        sf.auth.insert(
            nonce.clone(),
            PendingAuthentication {
                state,
                user_hash: user_hash.to_string(),
                purpose,
                source: source.to_string(),
                created_at: Instant::now(),
            },
        );
        Ok((nonce, options))
    }

    /// Whether `nonce` is a pending second-factor challenge (else it may be
    /// a passwordless passkey's re-authentication, see `passkey.rs`).
    pub fn is_second_factor_nonce(&self, nonce: &str) -> bool {
        self.second_factor.auth.contains_key(nonce)
    }

    /// How many second-factor challenges are waiting for the account and purpose.
    #[cfg(test)]
    pub fn pending_second_factor(&self, user_hash: &str, purpose: Purpose) -> usize {
        self.second_factor.auth.iter().filter(|e| e.user_hash == user_hash && e.purpose == purpose).count()
    }

    /// Check the browser's answer to a challenge from
    /// [`begin_second_factor_authentication`](Self::begin_second_factor_authentication)
    /// made for the same user and purpose. The nonce is used up either way;
    /// one made for another user or purpose is `Expired` and left alone.
    /// Only `Invalid` is a failed answer to a challenge for this account.
    pub fn finish_second_factor_authentication(
        &self,
        nonce: &str,
        user_hash: &str,
        purpose: Purpose,
        credential: serde_json::Value,
    ) -> Result<AuthenticationResult, SecondFactorError> {
        let wbn = self.webauthn_or_err()?;
        let (_, pending) = self
            .second_factor
            .auth
            .remove_if(nonce, |_, p| p.user_hash == user_hash && p.purpose == purpose)
            .ok_or(SecondFactorError::Expired)?;
        if pending.created_at.elapsed() >= CEREMONY_TTL {
            return Err(SecondFactorError::Expired);
        }
        let cred: PublicKeyCredential = serde_json::from_value(credential)
            .map_err(|e| SecondFactorError::Invalid(format!("invalid credential JSON: {e}")))?;
        wbn.finish_securitykey_authentication(&cred, &pending.state)
            .map_err(|e| SecondFactorError::Invalid(format!("finish_securitykey_authentication: {e}")))
    }
}

/// Serialize a second-factor key for the database.
pub fn serialize_key(key: &SecurityKey) -> Result<String, String> {
    serde_json::to_string(key).map_err(|e| format!("Failed to serialize security key: {e}"))
}

/// Read a second-factor key from the database.
pub fn deserialize_key(json: &str) -> Result<SecurityKey, String> {
    serde_json::from_str(json).map_err(|e| format!("Failed to deserialize security key: {e}"))
}

/// The base64url credential id of a second-factor key.
pub fn key_cred_id(key: &SecurityKey) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key.cred_id().as_ref())
}

/// The user's second-factor keys from `(credential_id, json)` rows; rows
/// that do not deserialize are logged and skipped.
pub fn keys_from_rows(rows: &[(String, String)]) -> Vec<SecurityKey> {
    rows.iter()
        .filter_map(|(id, json)| match deserialize_key(json) {
            Ok(k) => Some(k),
            Err(e) => {
                tracing::error!(error = %e, credential_id = %id, "second-factor passkey does not deserialize, skipped");
                None
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (account, source, created)
    type Entry = (String, String, Instant);

    fn ask(map: &DashMap<String, Entry>, account: &str, source: &str) -> Option<String> {
        let ok = make_room(
            map,
            |e: &Entry| e.0 == account && e.1 == source,
            |e: &Entry| e.1 == source,
            |e: &Entry| e.2,
            CEREMONY_TTL,
        );
        ok.then(|| {
            let nonce = PasskeyService::generate_nonce();
            map.insert(nonce.clone(), (account.to_string(), source.to_string(), Instant::now()));
            nonce
        })
    }

    /// One source asking for many accounts keeps at most
    /// [`MAX_PER_SOURCE_TOTAL`] waiting, its own oldest replaced: it cannot
    /// fill the map, and others still get their challenge.
    #[test]
    fn one_source_cannot_fill_the_pool_across_accounts() {
        let map: DashMap<String, Entry> = DashMap::new();
        let owner = ask(&map, "erik", "192.0.2.1").unwrap();
        for n in 0..MAX_PENDING + 100 {
            assert!(ask(&map, &format!("u{n}"), "198.51.100.7").is_some());
        }
        assert_eq!(map.iter().filter(|e| e.1 == "198.51.100.7").count(), MAX_PER_SOURCE_TOTAL);
        assert!(map.contains_key(&owner), "another source's challenge stays");
        assert!(ask(&map, "frida", "203.0.113.5").is_some(), "a legitimate user still gets one");
        // Per account and source the tighter cap still holds.
        for _ in 0..10 {
            ask(&map, "erik", "203.0.113.9");
        }
        assert_eq!(map.iter().filter(|e| e.0 == "erik" && e.1 == "203.0.113.9").count(), MAX_PER_SOURCE);
    }

    /// When many sources fill the map, a new one is refused and nobody's
    /// waiting challenge is evicted for it.
    #[test]
    fn a_full_pool_refuses_without_evicting() {
        let map: DashMap<String, Entry> = DashMap::new();
        let owner = ask(&map, "erik", "192.0.2.1").unwrap();
        for n in 1..MAX_PENDING {
            map.insert(format!("filler-{n}"), (format!("u{n}"), format!("s{n}"), Instant::now()));
        }
        assert!(ask(&map, "new", "192.0.2.99").is_none());
        assert!(map.contains_key(&owner));
    }

    #[test]
    fn options_are_opened_to_password_managers() {
        let mut options = serde_json::json!({
            "publicKey": {
                "challenge": "abc",
                "hints": ["security-key"],
                "userVerification": "preferred",
                "extensions": {
                    "credentialProtectionPolicy": "userVerificationRequired",
                    "enforceCredentialProtectionPolicy": false,
                    "uvm": true,
                    "credProps": true
                }
            }
        });
        open_to_any_authenticator(&mut options);
        assert_eq!(
            options,
            serde_json::json!({
                "publicKey": {
                    "challenge": "abc",
                    "userVerification": "preferred",
                    "extensions": { "credProps": true }
                }
            })
        );
    }
}
