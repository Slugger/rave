//! `TLS_CA_CERT_PATH` as an extra trusted root for connections to other
//! servers: other accounts (fetch IMAP) and identities sending through
//! another SMTP server. It is trusted in addition to the system roots, and the
//! host name is still verified, so a self-signed server (a local Proton Mail
//! Bridge, a LAN mail server) can be used without turning certificate checks
//! off. The main mailbox connection loads the same file in
//! [`crate::mail_transport::MailTransport`].

use std::sync::{Arc, OnceLock};

use lettre::transport::smtp::client::TlsParameters;

/// A parsed PEM certificate to trust.
pub struct ExtraCa {
    pem: Vec<u8>,
    cert: native_tls::Certificate,
}

impl std::fmt::Debug for ExtraCa {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ExtraCa(..)")
    }
}

impl ExtraCa {
    pub fn from_pem(pem: &[u8]) -> Result<Self, String> {
        let cert = native_tls::Certificate::from_pem(pem).map_err(|e| e.to_string())?;
        // lettre has its own certificate type; make sure it reads the file too.
        lettre::transport::smtp::client::Certificate::from_pem(pem).map_err(|e| e.to_string())?;
        Ok(Self { pem: pem.to_vec(), cert })
    }

    /// Read and parse the file. Missing or invalid: a warning, and `None`
    /// (system roots only).
    pub fn load(path: Option<&str>) -> Option<Self> {
        let path = path?;
        match std::fs::read(path) {
            Ok(pem) => match Self::from_pem(&pem) {
                Ok(ca) => Some(ca),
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
    }

    pub fn native_cert(&self) -> &native_tls::Certificate {
        &self.cert
    }

    pub fn lettre_cert(&self) -> lettre::transport::smtp::client::Certificate {
        // Checked in from_pem.
        lettre::transport::smtp::client::Certificate::from_pem(&self.pem).expect("parsed before")
    }
}

static GLOBAL: OnceLock<Option<Arc<ExtraCa>>> = OnceLock::new();

/// Load `TLS_CA_CERT_PATH` once at startup.
pub fn init(path: Option<&str>) {
    let ca = ExtraCa::load(path).map(Arc::new);
    if ca.is_some() {
        tracing::info!("TLS_CA_CERT_PATH is also trusted for other accounts and their SMTP servers");
    }
    let _ = GLOBAL.set(ca);
}

/// The certificate loaded by [`init`], if any.
pub fn global() -> Option<Arc<ExtraCa>> {
    GLOBAL.get().cloned().flatten()
}

/// An IMAP TLS connector: system roots plus `ca`, strict checks.
pub fn imap_connector(ca: Option<&ExtraCa>) -> async_native_tls::TlsConnector {
    let mut builder = native_tls::TlsConnector::builder();
    if let Some(ca) = ca {
        builder.add_root_certificate(ca.native_cert().clone());
    }
    builder.into()
}

/// SMTP TLS parameters for `host`: system roots plus `ca`, strict checks.
pub fn smtp_params(ca: Option<&ExtraCa>, host: &str) -> Result<TlsParameters, lettre::transport::smtp::Error> {
    let mut builder = TlsParameters::builder(host.to_string());
    if let Some(ca) = ca {
        builder = builder.add_root_certificate(ca.lettre_cert());
    }
    builder.build_native()
}

#[cfg(test)]
pub mod test_cert {
    //! A self-signed certificate for 127.0.0.1 only (EC P-256, valid until
    //! 2126), standing in for a server like Proton Mail Bridge.

    pub const CERT: &str = include_str!("../testdata/self_signed_cert.pem");
    pub const KEY: &str = include_str!("../testdata/self_signed_key.pem");

    pub fn acceptor() -> async_native_tls::TlsAcceptor {
        let id = native_tls::Identity::from_pkcs8(CERT.as_bytes(), KEY.as_bytes()).unwrap();
        native_tls::TlsAcceptor::new(id).unwrap().into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_pem_and_refuses_junk() {
        assert!(ExtraCa::from_pem(test_cert::CERT.as_bytes()).is_ok());
        assert!(ExtraCa::from_pem(b"not a certificate").is_err());
        assert!(ExtraCa::load(Some("/nonexistent/cert.pem")).is_none());
        assert!(ExtraCa::load(None).is_none());
    }

    #[test]
    fn smtp_params_build_with_and_without_the_ca() {
        let ca = ExtraCa::from_pem(test_cert::CERT.as_bytes()).unwrap();
        assert!(smtp_params(Some(&ca), "127.0.0.1").is_ok());
        assert!(smtp_params(None, "smtp.example.com").is_ok());
    }
}
