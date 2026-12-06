/// Pre-built transport configuration for IMAP and SMTP connections.
///
/// Built once at startup from AppConfig. Routes and clients extract this from
/// axum extensions instead of handling certs or connection addresses themselves.
/// All TLS cert loading, trust store setup, and connect-address resolution
/// happens here so nothing leaks into HTTP or business logic layers.
use lettre::transport::smtp::client::TlsParameters;

use crate::config::AppConfig;

pub struct MailTransport {
    /// Pre-built TLS connector for IMAP. Includes any custom CA cert.
    /// Used by RealImapClient for all server connections.
    pub imap_connector: async_native_tls::TlsConnector,

    /// TCP address for IMAP connections. May differ from the IMAP hostname
    /// when the server cannot reach its own public IP (hairpin NAT).
    /// The IMAP hostname is still used for TLS SNI.
    pub imap_connect_host: String,

    /// TCP address for SMTP connections. Same hairpin NAT rationale.
    /// The SMTP hostname is still used for TLS SNI and Message-ID.
    pub smtp_connect_host: String,

    /// Pre-built TLS parameters for SMTP. Includes any custom CA cert.
    /// None when SMTP host is not configured or TLS params fail to build.
    pub smtp_tls_params: Option<TlsParameters>,
}

impl MailTransport {
    pub fn from_config(config: &AppConfig) -> Self {
        // Load extra CA cert from disk once. Warn and continue with system
        // roots if the path is missing or the cert is malformed.
        let extra_cert: Option<native_tls::Certificate> =
            config.tls_ca_cert_path.as_ref().and_then(|path| {
                match std::fs::read(path) {
                    Ok(pem) => match native_tls::Certificate::from_pem(&pem) {
                        Ok(cert) => Some(cert),
                        Err(e) => {
                            tracing::warn!(%path, error = %e, "TLS_CA_CERT_PATH cert is invalid, falling back to system roots");
                            None
                        }
                    },
                    Err(e) => {
                        tracing::warn!(%path, error = %e, "Cannot read TLS_CA_CERT_PATH, falling back to system roots");
                        None
                    }
                }
            });

        // Build the IMAP TLS connector.
        // async_native_tls::TlsConnector wraps a TlsConnectorBuilder (not a built connector),
        // so we convert the builder directly via From<TlsConnectorBuilder>.
        let imap_connector = {
            let mut builder = native_tls::TlsConnector::builder();
            if let Some(ref cert) = extra_cert {
                builder.add_root_certificate(cert.clone());
            }
            builder.into()
        };

        let imap_host = config.imap_host.as_deref().unwrap_or("localhost");
        let smtp_host_ref = config.smtp_host.as_deref().unwrap_or(imap_host);

        let imap_connect_host = config
            .imap_connect_host
            .clone()
            .unwrap_or_else(|| imap_host.to_string());

        let smtp_connect_host = config
            .smtp_connect_host
            .clone()
            .unwrap_or_else(|| smtp_host_ref.to_string());

        // Build SMTP TLS params, adding the same CA cert if provided.
        // lettre has its own Certificate wrapper distinct from native_tls::Certificate,
        // so we re-parse from the raw PEM bytes.
        let smtp_ca_cert: Option<lettre::transport::smtp::client::Certificate> =
            config.tls_ca_cert_path.as_ref().and_then(|path| {
                std::fs::read(path).ok().and_then(|pem| {
                    lettre::transport::smtp::client::Certificate::from_pem(&pem).ok()
                })
            });

        let smtp_tls_params = config.smtp_host.as_deref().and_then(|smtp_host| {
            let mut builder = TlsParameters::builder(smtp_host.to_string());
            if let Some(cert) = smtp_ca_cert {
                builder = builder.add_root_certificate(cert);
            }
            match builder.build_native() {
                Ok(params) => Some(params),
                Err(e) => {
                    tracing::warn!(error = %e, "Failed to build SMTP TLS params, falling back to lettre defaults");
                    None
                }
            }
        });

        Self {
            imap_connector,
            imap_connect_host,
            smtp_connect_host,
            smtp_tls_params,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;
    use std::io::Write;

    fn base_config() -> AppConfig {
        AppConfig {
            host: "127.0.0.1".to_string(),
            port: 3001,
            imap_host: Some("mail.example.com".to_string()),
            imap_port: 993,
            smtp_host: Some("mail.example.com".to_string()),
            smtp_port: 587,
            tls_enabled: true,
            tls_ca_cert_path: None,
            imap_connect_host: None,
            smtp_connect_host: None,
            data_dir: "/tmp".to_string(),
            session_timeout_hours: 24,
            static_dir: "/tmp".to_string(),
            environment: "test".to_string(),
            base_path: None,
            allow_custom_mail_servers: false,
            rspamd_url: None,
            link_proxy_enabled: false,
            image_proxy_enabled: false,
            csp_enabled: true,
            session_persist: false,
            background_watch: true,
            image_prefetch_days: 14,
            push_subject: String::new(),
            native_push_relay: None,
            google_client_id: None,
            google_client_secret: None,
            google_redirect_uri: None,
            pgp_enabled: true,
            webauthn_rp_id: None,
            webauthn_rp_origin: None,
            trusted_proxies: String::new(),
            sieve_host: None,
            sieve_port: 4190,
            sieve_script: None,
            db_pool_max_connections_per_user: 4,
            db_pool_idle_timeout_secs: 600,
            db_pool_max_users: 500,
            password_change_command: None,
            password_min_length: 8,
            password_change_timeout_secs: 10,
            user_directory_command: None,
            rave_admins: String::new(),
            rave_admin_require_2fa: true,
            doveadm_api_url: None,
            doveadm_api_key_file: None,
            doveadm_api_key: None,
            user_delete_grace_days: 30,
            login_case: "exact".to_string(),
            fetch_accounts_enabled: true,
            fetch_allowed_ports: "993,143".to_string(),
            fetch_allow_private_hosts: false,
            fetch_max_message_mb: 50,
            fetch_max_accounts: 10,
            fetch_import_daily_mb: 2048,
            fetch_max_parallel_downloads: 4,
            fetch_allow_plain_imap: false,
            calendar_allowed_private_hosts: String::new(),
            lmtp_host: None,
            lmtp_port: 24,
            lmtp_recipient: "{login}".to_string(),
            microsoft_client_id: None,
            microsoft_client_secret: None,
            microsoft_redirect_uri: None,
            microsoft_tenant: None,
            tika_url: None,
            tika_max_bytes: 20 * 1024 * 1024,
            tika_timeout_secs: None,
            tika_content_types: None,
            tika_ocr: false,
            tika_min_image_bytes: 30 * 1024,
            tika_generation: 0,
            office_converter_url: None,
            office_preview_max_mb: 25,
            office_preview_timeout_secs: 60,
            office_preview_cache_mb: 500,
            office_preview_concurrency: 2,
            office_preview_cache_only: false,
            server_search: "auto".into(),
            body_cache_days: "30".into(),
            body_cache_recent_open_days: 14,
            body_cache_vacuum_hours: "2-5".into(),
            demo: Default::default(),
            identity_smtp_enabled: true,
        }
    }

    #[test]
    fn connect_host_defaults_to_imap_host() {
        let t = MailTransport::from_config(&base_config());
        assert_eq!(t.imap_connect_host, "mail.example.com");
        assert_eq!(t.smtp_connect_host, "mail.example.com");
    }

    #[test]
    fn connect_host_override_takes_precedence() {
        let mut config = base_config();
        config.imap_connect_host = Some("127.0.0.1".to_string());
        config.smtp_connect_host = Some("127.0.0.1".to_string());
        let t = MailTransport::from_config(&config);
        assert_eq!(t.imap_connect_host, "127.0.0.1");
        assert_eq!(t.smtp_connect_host, "127.0.0.1");
    }

    #[test]
    fn no_smtp_host_gives_none_tls_params() {
        let mut config = base_config();
        config.smtp_host = None;
        let t = MailTransport::from_config(&config);
        assert!(t.smtp_tls_params.is_none());
    }

    #[test]
    fn smtp_host_set_gives_some_tls_params() {
        let t = MailTransport::from_config(&base_config());
        assert!(t.smtp_tls_params.is_some());
    }

    #[test]
    fn missing_cert_path_does_not_panic() {
        let mut config = base_config();
        config.tls_ca_cert_path = Some("/nonexistent/cert.pem".to_string());
        // Should not panic, falls back gracefully
        let t = MailTransport::from_config(&config);
        // SMTP params still built (without the extra cert)
        assert!(t.smtp_tls_params.is_some());
    }

    #[test]
    fn invalid_cert_content_does_not_panic() {
        let mut file = tempfile::NamedTempFile::new().unwrap();
        writeln!(file, "this is not a pem certificate").unwrap();
        let mut config = base_config();
        config.tls_ca_cert_path = Some(file.path().to_str().unwrap().to_string());
        // Should not panic
        let _ = MailTransport::from_config(&config);
    }
}
