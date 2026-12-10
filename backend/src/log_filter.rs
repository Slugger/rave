//! The log filter: `RUST_LOG` (default `info`), with the chat (Matrix SDK)
//! crates quieted unless `RUST_LOG` names them. The SDK logs every
//! undecryptable event and first-sync hiccup at INFO/WARN, and every failed
//! HTTP request at ERROR, including expected 404s for account data the
//! account has never set (`m.secret_storage.default_key`). Rave's own chat
//! logs (`rav_email_server::matrix`) are not affected.

/// Crates (targets) quieted by default, and their level. More specific
/// targets win, so the SDK's HTTP client is off while the rest logs warnings.
const QUIET: &[(&str, &str)] = &[
    ("matrix_sdk", "warn"),
    ("matrix_sdk::http_client", "off"),
    ("matrix_sdk_base", "warn"),
    ("matrix_sdk_common", "warn"),
    ("matrix_sdk_crypto", "warn"),
    ("matrix_sdk_sqlite", "warn"),
    ("matrix_sdk_ui", "warn"),
    ("ruma", "warn"),
    ("eyeball", "warn"),
];

const LEVELS: &[&str] = &["trace", "debug", "info", "warn", "error", "off"];

/// The filter for `RUST_LOG` (None or empty: `info`). A quiet target is left
/// out when a directive of `RUST_LOG` already covers it (`matrix_sdk=debug`
/// brings back all of the SDK, the HTTP client included).
pub fn log_filter(rust_log: Option<&str>) -> String {
    let base = rust_log.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("info");
    let targets: Vec<&str> = base
        .split(',')
        .map(str::trim)
        .filter(|d| d.contains('=') || !LEVELS.contains(&d.to_ascii_lowercase().as_str()))
        .map(|d| d.split(['=', '[']).next().unwrap_or("").trim())
        .filter(|t| !t.is_empty())
        .collect();
    let mut out = base.to_string();
    for (target, level) in QUIET {
        if !targets.iter().any(|t| target.starts_with(t)) {
            out.push_str(&format!(",{target}={level}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sdk_is_quieted_by_default() {
        let f = log_filter(None);
        assert!(f.starts_with("info,"), "{f}");
        assert!(f.contains(",matrix_sdk=warn,"), "{f}");
        assert!(f.contains(",matrix_sdk::http_client=off"), "{f}");
        assert!(f.contains(",matrix_sdk_crypto=warn"), "{f}");
        assert_eq!(log_filter(Some("  ")), f);
        // A global level is no target: the SDK stays quiet.
        assert!(log_filter(Some("debug")).contains(",matrix_sdk=warn"));
        // Every default directive parses.
        assert!(tracing_subscriber::EnvFilter::try_new(&f).is_ok());
    }

    #[test]
    fn rust_log_naming_a_crate_wins() {
        let f = log_filter(Some("info,tantivy=warn,matrix_sdk=debug"));
        assert!(!f.contains("matrix_sdk=warn") && !f.contains("http_client") && !f.contains("matrix_sdk_crypto="), "{f}");
        assert!(f.contains(",ruma=warn"), "{f}");
        let f = log_filter(Some("info,matrix_sdk::http_client=error"));
        assert!(f.contains(",matrix_sdk=warn") && !f.contains("http_client=off"), "{f}");
        let f = log_filter(Some("info,matrix_sdk_crypto[span]=trace"));
        assert!(!f.contains("matrix_sdk_crypto=warn") && f.contains(",matrix_sdk=warn"), "{f}");
        // Our own chat module is never quieted.
        assert!(!log_filter(None).contains("rav_email_server"));
    }
}
