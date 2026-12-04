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
        // "This network" 0.0.0.0/8
        || o[0] == 0
        // IETF protocol assignments 192.0.0.0/24
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        // Benchmarking 198.18.0.0/15
        || (o[0] == 198 && (o[1] & 0xfe) == 18)
        // Reserved 240.0.0.0/4 (with broadcast)
        || o[0] >= 240
}

/// The IPv4 address an IPv6 address carries, when it is one of the forms
/// that reach an IPv4 host: IPv4-mapped `::ffff:a.b.c.d`, IPv4-compatible
/// `::a.b.c.d`, NAT64 `64:ff9b::a.b.c.d` and 6to4 `2002:aabb:ccdd::`.
fn embedded_v4(v6: std::net::Ipv6Addr) -> Option<std::net::Ipv4Addr> {
    let s = v6.segments();
    let low = |hi: u16, lo: u16| std::net::Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8);
    if let Some(v4) = v6.to_ipv4_mapped() {
        return Some(v4);
    }
    // ::a.b.c.d (not :: and ::1, which are checked as IPv6)
    if s[..6] == [0; 6] && (s[6] != 0 || s[7] > 1) {
        return Some(low(s[6], s[7]));
    }
    // NAT64 well-known prefix 64:ff9b::/96
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        return Some(low(s[6], s[7]));
    }
    // 6to4 2002::/16
    if s[0] == 0x2002 {
        return Some(low(s[1], s[2]));
    }
    None
}

/// Returns true for IPs that must never be the target of an outbound request.
pub fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_non_public_v4(v4),
        IpAddr::V6(v6) => {
            // Addresses that carry an IPv4 address are classified by it.
            if let Some(v4) = embedded_v4(v6) {
                return is_non_public_v4(v4);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00 // ULA fc00::/7
                || (v6.segments()[0] & 0xffc0) == 0xfe80 // link-local fe80::/10
                || (v6.segments()[0] & 0xffc0) == 0xfec0 // site-local fec0::/10 (deprecated)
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

    #[test]
    fn classifies_reserved_ranges_and_embedded_ipv4() {
        for ip in [
            "0.1.2.3",           // 0.0.0.0/8
            "192.0.0.8",         // 192.0.0.0/24
            "198.18.0.1",        // 198.18.0.0/15
            "198.19.255.255",
            "240.0.0.1",         // 240.0.0.0/4
            "255.255.255.255",
            "64:ff9b::7f00:1",   // NAT64 → 127.0.0.1
            "64:ff9b::a00:1",    // NAT64 → 10.0.0.1
            "::7f00:1",          // IPv4-compatible 127.0.0.1
            "::a9fe:a9fe",       // IPv4-compatible 169.254.169.254
            "2002:7f00:1::",     // 6to4 of 127.0.0.1
            "2002:c0a8:101::1",  // 6to4 of 192.168.1.1
            "fec0::1",           // site-local
        ] {
            assert!(is_non_public_ip(ip.parse().unwrap()), "{ip} should be non-public");
        }
        for ip in ["64:ff9b::808:808", "2002:808:808::1", "198.20.0.1", "192.0.1.1", "::808:808"] {
            assert!(!is_non_public_ip(ip.parse().unwrap()), "{ip} should be public");
        }
    }
}
