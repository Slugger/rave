use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use totp_rs::{Algorithm, Secret, TOTP};

use crate::db::mfa as db;

const TOTP_DIGITS: usize = 6;
const TOTP_STEP: u64 = 30;
const TOTP_SKEW: u8 = 1;
/// Wrong codes (or second-factor passkey answers) before the lockout.
pub const MAX_FAILURES: i64 = 5;
/// How long the first lockout lasts; each one after it in a row lasts twice
/// as long, up to a day (`db::mfa::lock_seconds`).
pub const LOCKOUT_SECONDS: i64 = 900; // 15 minutes

/// Generates a new random TOTP secret and returns its base32 representation.
pub fn generate_secret() -> Result<String, String> {
    let secret = Secret::generate_secret();
    secret
        .to_encoded()
        .to_string()
        .parse::<String>()
        .map_err(|e| format!("Secret encoding failed: {e}"))
}

/// Returns the `otpauth://` URI for QR code display.
pub fn get_url(secret_b32: &str, email: &str, issuer: &str) -> Result<String, String> {
    let secret_bytes = Secret::Encoded(secret_b32.to_string())
        .to_bytes()
        .map_err(|e| format!("Invalid base32 secret: {e}"))?;

    let totp = TOTP::new(
        Algorithm::SHA1,
        TOTP_DIGITS,
        TOTP_SKEW,
        TOTP_STEP,
        secret_bytes,
        Some(issuer.to_string()),
        email.to_string(),
    )
    .map_err(|e| format!("TOTP init failed: {e}"))?;

    Ok(totp.get_url())
}

/// Verifies `code` against `secret_b32` with a ±1 step window.
/// On success, marks the matched step as used (replay prevention) and resets
/// the lockout counter. On failure, increments the lockout counter.
///
/// Returns `Ok(true)` when valid, `Ok(false)` when invalid or replayed.
/// Returns `Err` only for unexpected DB or crypto failures.
pub fn verify_and_record(
    conn: &Connection,
    secret_b32: &str,
    code: &str,
) -> Result<bool, String> {
    let secret_bytes = Secret::Encoded(secret_b32.to_string())
        .to_bytes()
        .map_err(|e| format!("Invalid base32 secret: {e}"))?;

    let totp = TOTP::new(
        Algorithm::SHA1,
        TOTP_DIGITS,
        TOTP_SKEW,
        TOTP_STEP,
        secret_bytes,
        None,
        String::new(),
    )
    .map_err(|e| format!("TOTP init failed: {e}"))?;

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("Clock error: {e}"))?
        .as_secs();

    let current_step = now / TOTP_STEP;

    // Prune used steps older than 5 minutes before checking.
    db::prune_used_steps(conn, now.saturating_sub(300))?;

    for offset in [-1i64, 0, 1] {
        let check_step = current_step.saturating_add_signed(offset);
        let check_time = check_step * TOTP_STEP;
        let expected = totp.generate(check_time);

        if constant_eq(code.trim(), &expected) {
            if db::is_step_used(conn, check_step)? {
                // Valid code but already consumed - replay attempt.
                return Ok(false);
            }
            db::record_used_step(conn, check_step)?;
            db::reset_lockout(conn)?;
            return Ok(true);
        }
    }

    db::increment_lockout(conn, MAX_FAILURES, LOCKOUT_SECONDS)?;
    Ok(false)
}

fn now() -> Result<i64, String> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| format!("Clock error: {e}"))?.as_secs() as i64)
}

/// Returns `true` if the account is currently locked out (five wrong
/// second factors after a correct password, from anywhere).
pub fn is_locked_out(conn: &Connection) -> Result<bool, String> {
    db::check_lockout(conn, now()?)
}

/// What failures are counted by: an IPv4 address, or the /64 of an IPv6
/// address (one host usually has a whole /64 to pick addresses from).
pub fn source_key(ip: std::net::IpAddr) -> String {
    match ip {
        std::net::IpAddr::V4(v4) => v4.to_string(),
        std::net::IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => {
                let s = v6.segments();
                format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
            }
        },
    }
}

/// Whether sign-in steps for this account are refused from `source`: the
/// account is locked out, or this source is.
pub fn is_locked_out_from(conn: &Connection, source: &str) -> Result<bool, String> {
    Ok(is_locked_out(conn)? || db::check_source_lockout(conn, source, now()?)?)
}

/// A failed step from `source` (a wrong password or passkey answer to a
/// challenge made for this account, or a wrong code): counted for that
/// source only, so a stranger cannot lock the account's owner out.
pub fn record_source_failure(conn: &Connection, source: &str) -> Result<(), String> {
    db::increment_source_lockout(conn, source, MAX_FAILURES, LOCKOUT_SECONDS)
}

/// Every step passed from `source`: its count and the account's start over.
pub fn record_success(conn: &Connection, source: &str) -> Result<(), String> {
    db::reset_source_lockout(conn, source)?;
    db::reset_lockout(conn)
}

/// The outcome of [`check_code`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeCheck {
    Accepted,
    Rejected,
    /// The account or the source is locked out: the code was not compared.
    LockedOut,
}

/// Check a TOTP code from `source` after the right password: the lock is
/// read, the code compared and the outcome counted in one write
/// transaction, so requests sent side by side cannot all be compared
/// before the first failures lock the account (each sees the counts of
/// those before it).
pub fn check_code(conn: &Connection, secret_b32: &str, code: &str, source: &str) -> Result<CodeCheck, String> {
    conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| format!("DB error starting the code check: {e}"))?;
    let outcome = (|| {
        if is_locked_out_from(conn, source)? {
            return Ok(CodeCheck::LockedOut);
        }
        if verify_and_record(conn, secret_b32, code)? {
            record_success(conn, source)?;
            Ok(CodeCheck::Accepted)
        } else {
            record_source_failure(conn, source)?;
            Ok(CodeCheck::Rejected)
        }
    })();
    match outcome {
        Ok(v) => {
            conn.execute_batch("COMMIT").map_err(|e| format!("DB error ending the code check: {e}"))?;
            Ok(v)
        }
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

/// Constant-time string comparison to prevent timing oracles.
fn constant_eq(a: &str, b: &str) -> bool {
    let a = a.as_bytes();
    let b = b.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::pool::open_test_db;

    #[test]
    fn sources_are_addresses_and_ipv6_prefixes() {
        let key = |s: &str| source_key(s.parse().unwrap());
        assert_eq!(key("192.0.2.7"), "192.0.2.7");
        assert_eq!(key("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
        assert_eq!(key("2001:db8:1:2:bbbb::9"), key("2001:db8:1:2::1"), "one /64");
        assert_ne!(key("2001:db8:1:3::1"), key("2001:db8:1:2::1"));
        assert_eq!(key("::ffff:192.0.2.7"), "192.0.2.7");
    }

    #[test]
    fn a_source_is_locked_alone_and_an_expired_lock_starts_over() {
        let conn = open_test_db();
        for _ in 0..MAX_FAILURES {
            assert!(!is_locked_out_from(&conn, "192.0.2.1").unwrap());
            record_source_failure(&conn, "192.0.2.1").unwrap();
        }
        assert!(is_locked_out_from(&conn, "192.0.2.1").unwrap());
        assert!(!is_locked_out_from(&conn, "198.51.100.1").unwrap(), "another source is not");
        assert!(!is_locked_out(&conn).unwrap(), "nor the account");
        conn.execute("UPDATE mfa_lockout_sources SET locked_until = unixepoch() - 1", []).unwrap();
        assert!(!is_locked_out_from(&conn, "192.0.2.1").unwrap());
        record_source_failure(&conn, "192.0.2.1").unwrap();
        assert!(!is_locked_out_from(&conn, "192.0.2.1").unwrap(), "the count started over");

        // The account-wide lock, too.
        for _ in 0..MAX_FAILURES {
            db::increment_lockout(&conn, MAX_FAILURES, LOCKOUT_SECONDS).unwrap();
        }
        assert!(is_locked_out(&conn).unwrap());
        conn.execute("UPDATE mfa_lockout SET locked_until = unixepoch() - 1", []).unwrap();
        assert!(!is_locked_out(&conn).unwrap());
        let count: i64 = conn.query_row("SELECT failed_count FROM mfa_lockout", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 0, "reset when the lock ran out");
        db::increment_lockout(&conn, MAX_FAILURES, LOCKOUT_SECONDS).unwrap();
        assert!(!is_locked_out(&conn).unwrap());
    }

    #[test]
    fn each_lock_in_a_row_lasts_twice_as_long_up_to_a_day() {
        let conn = open_test_db();
        let until = |c: &Connection| -> i64 {
            c.query_row("SELECT locked_until - unixepoch() FROM mfa_lockout_sources WHERE source = 's'", [], |r| r.get(0))
                .unwrap()
        };
        let mut seen = Vec::new();
        for _ in 0..9 {
            for _ in 0..MAX_FAILURES {
                record_source_failure(&conn, "s").unwrap();
            }
            seen.push(until(&conn));
            conn.execute("UPDATE mfa_lockout_sources SET locked_until = unixepoch() - 1", []).unwrap();
            assert!(!is_locked_out_from(&conn, "s").unwrap());
        }
        let minutes: Vec<i64> = seen.iter().map(|s| (s + 30) / 60).collect();
        assert_eq!(minutes, [15, 30, 60, 120, 240, 480, 960, 1440, 1440]);
        // A success starts the account's over.
        for _ in 0..MAX_FAILURES {
            db::increment_lockout(&conn, MAX_FAILURES, LOCKOUT_SECONDS).unwrap();
        }
        record_success(&conn, "s").unwrap();
        for _ in 0..MAX_FAILURES {
            db::increment_lockout(&conn, MAX_FAILURES, LOCKOUT_SECONDS).unwrap();
        }
        let left: i64 =
            conn.query_row("SELECT locked_until - unixepoch() FROM mfa_lockout", [], |r| r.get(0)).unwrap();
        assert!((899..=900).contains(&left), "{left}");
    }

    /// Source rows are pruned when quiet or too many, never while locked.
    #[test]
    fn pruning_keeps_running_locks() {
        let conn = open_test_db();
        for _ in 0..MAX_FAILURES {
            record_source_failure(&conn, "locked").unwrap();
        }
        conn.execute("UPDATE mfa_lockout_sources SET last_failure = unixepoch() - 90000", []).unwrap();
        record_source_failure(&conn, "other").unwrap();
        assert!(is_locked_out_from(&conn, "locked").unwrap(), "a quiet row whose lock still runs is kept");
        conn.execute("UPDATE mfa_lockout_sources SET locked_until = unixepoch() - 1 WHERE source = 'locked'", []).unwrap();
        record_source_failure(&conn, "other").unwrap();
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM mfa_lockout_sources WHERE source = 'locked'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0, "pruned once the lock ran out");
    }

    #[test]
    fn totp_replay_second_use_rejected() {
        let conn = open_test_db();
        let secret = generate_secret().unwrap();

        let secret_bytes = Secret::Encoded(secret.clone()).to_bytes().unwrap();
        let totp = TOTP::new(Algorithm::SHA1, TOTP_DIGITS, TOTP_SKEW, TOTP_STEP, secret_bytes, None, String::new()).unwrap();
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let code = totp.generate(now / TOTP_STEP * TOTP_STEP);

        assert!(verify_and_record(&conn, &secret, &code).unwrap(), "first use must succeed");
        assert!(!verify_and_record(&conn, &secret, &code).unwrap(), "replayed code must be rejected");
    }
}
