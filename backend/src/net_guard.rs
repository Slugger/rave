//! Guards for outbound HTTP requests to hosts named in untrusted input (WKD lookups,
//! remote images in mail): refuse anything that resolves to a non-public address so the
//! server cannot be used to reach the LAN, loopback or cloud metadata endpoints (SSRF).

use std::net::IpAddr;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};

/// DNS resolver that rejects any name resolving to a non-public IP, closing the
/// DNS-rebinding TOCTOU gap. The check runs inside reqwest's own connection setup -
/// the same lookup drives both validation and the socket connect, so no second
/// independent lookup can be substituted.
pub struct PrivateFilterResolver;

impl Resolve for PrivateFilterResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let hostname = name.as_str().to_owned();
        Box::pin(async move {
            let addrs = tokio::net::lookup_host(format!("{hostname}:0")).await?;
            let mut out: Vec<std::net::SocketAddr> = Vec::new();
            for addr in addrs {
                if is_non_public_ip(addr.ip()) {
                    return Err(format!("{hostname} resolves to non-public IP: {}", addr.ip()).into());
                }
                out.push(addr);
            }
            if out.is_empty() {
                return Err("Domain does not resolve".into());
            }
            let addrs: Addrs = Box::new(out.into_iter());
            Ok(addrs)
        })
    }
}

fn is_non_public_v4(v4: std::net::Ipv4Addr) -> bool {
    let o = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_unspecified()
        || v4.is_broadcast()
        || v4.is_multicast()
        // Carrier-grade NAT 100.64.0.0/10 (also used by Tailscale and similar overlays)
        || (o[0] == 100 && (o[1] & 0xc0) == 64)
}

/// Returns true for IPs that must never be the target of an outbound request.
pub fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_non_public_v4(v4),
        IpAddr::V6(v6) => {
            // Unwrap IPv4-mapped (::ffff:x.x.x.x) and classify as IPv4.
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_non_public_v4(v4);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00 // ULA fc00::/7
                || (v6.segments()[0] & 0xffc0) == 0xfe80 // link-local fe80::/10
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_non_public_ip;

    #[test]
    fn classifies_addresses() {
        for ip in ["127.0.0.1", "10.1.2.3", "192.168.1.10", "169.254.169.254", "100.64.1.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0"] {
            assert!(is_non_public_ip(ip.parse().unwrap()), "{ip} should be non-public");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "100.128.0.1"] {
            assert!(!is_non_public_ip(ip.parse().unwrap()), "{ip} should be public");
        }
    }
}
