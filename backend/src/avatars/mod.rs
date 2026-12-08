//! Sender images ("avatars") for the message list, the conversation and the
//! reading pane. The browser asks `GET /api/avatars?emails=...` for the
//! addresses it shows; this server finds an image for each and keeps it on
//! disk, so the browser never contacts anyone else. Sources, first hit wins:
//!
//! 1. The user's own contact photo: looked up in the browser before asking
//!    here (the contacts' photos are the user's own data, no request leaves).
//! 2. BIMI ([`bimi`]): the logo a domain publishes in DNS, only for domains with
//!    an enforcing DMARC policy and never for freemail domains (anyone can
//!    send from those). The SVG is rebuilt from an allow-list ([`svg`]).
//! 3. Libravatar (federated through DNS SRV `_avatars-sec._tcp.<domain>`),
//!    else Gravatar, else Libravatar's own server: SHA-256 of the address
//!    with `d=404`, so "no image" is a 404.
//! 4. The domain's icon (`/apple-touch-icon.png`, then `/favicon.ico`, on the
//!    address's domain and then its registrable domain), never for freemail;
//!    when neither has one, the icon their home pages declare
//!    (`<link rel="icon">`, [`site_icon`]).
//!
//! Images are fetched with the image proxy's client (`crate::image_proxy`:
//! public addresses only, no cookies or Referer, redirects checked), at most
//! [`MAX_IMAGE_BYTES`], and kept only as PNG, JPEG, GIF, WebP (decided by
//! their bytes, not the sender's Content-Type) or sanitised SVG. Results are
//! cached per user and per address under the image cache: images for
//! [`POSITIVE_TTL`], "none" for [`NEGATIVE_TTL`] ([`RETRY_TTL`] when a lookup
//! failed rather than found nothing).
//!
//! Why an address got no image is logged at debug level, per source, with the
//! domain only (never the address; Gravatar lookups add the first characters
//! of the address's hash): `RUST_LOG=info,rav_email_server::avatars=debug`.

pub mod bimi;
pub mod site_icon;
pub mod svg;

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

use crate::image_proxy::{FetchError, ImageProxy};

/// Largest image fetched for a sender.
pub const MAX_IMAGE_BYTES: usize = 256 * 1024;
/// An image found is used for this long before it is looked up again.
pub const POSITIVE_TTL: Duration = Duration::from_secs(30 * 24 * 3600);
/// "No image" is remembered for this long.
pub const NEGATIVE_TTL: Duration = Duration::from_secs(7 * 24 * 3600);
/// "No image" because a lookup failed (DNS timeout, server error): sooner.
pub const RETRY_TTL: Duration = Duration::from_secs(3600);
/// Longest time one address may take to look up.
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(12);
/// Lookups running at once over the whole server.
const CONCURRENT_LOOKUPS: usize = 6;
/// Image size asked for from Gravatar and Libravatar (2x the largest circle).
const AVATAR_PIXELS: u32 = 96;

/// Domains where anyone can have an address: no BIMI logo or site icon for
/// them (it would show the provider's logo for every one of its users).
/// Entries ending in `.` match the name under any public suffix
/// (`hotmail.` = hotmail.com, hotmail.co.uk, ...).
const FREEMAIL: &[&str] = &[
    "gmail.com", "googlemail.com", "outlook.", "hotmail.", "live.", "msn.com", "passport.com", "yahoo.",
    "ymail.com", "rocketmail.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.", "pm.me",
    "gmx.", "web.de", "mail.ru", "inbox.ru", "list.ru", "bk.ru", "yandex.", "ya.ru", "aol.", "aim.com",
    "zoho.com", "zohomail.", "mail.com", "email.com", "tutanota.", "tuta.", "tutamail.com", "fastmail.",
    "hey.com", "qq.com", "163.com", "126.com", "yeah.net", "sina.com", "naver.com", "daum.net", "hanmail.net",
    "seznam.cz", "o2.pl", "wp.pl", "interia.pl", "onet.pl", "libero.it", "virgilio.it", "tiscali.",
    "orange.fr", "wanadoo.fr", "free.fr", "laposte.net", "sfr.fr", "t-online.de", "freenet.de", "posteo.",
    "mailbox.org", "telia.com", "bredband.net", "spray.se", "comhem.se", "online.no", "rediffmail.com",
    "btinternet.com", "sky.com", "virginmedia.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net",
    "cox.net", "earthlink.net", "juno.com", "disroot.org", "riseup.net", "duck.com", "skiff.com",
];

/// Whether `domain` (lower-case) is a freemail domain or below one.
pub fn is_freemail(domain: &str) -> bool {
    let registrable = crate::smtp::identity::registrable_domain(domain);
    let candidates = [Some(domain), registrable.as_deref()];
    candidates.into_iter().flatten().any(|d| {
        FREEMAIL.iter().any(|f| match f.strip_suffix('.') {
            // "hotmail." : the first label of the registrable domain.
            Some(name) => d.split('.').next() == Some(name) && Some(d) == registrable.as_deref(),
            None => d == *f,
        })
    })
}

/// The sources a user has chosen (Settings → Appearance → Sender images).
/// Contact photos are looked up by the browser and are not part of this.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Sources {
    pub bimi: bool,
    pub gravatar: bool,
    pub favicon: bool,
}

impl Sources {
    /// From the stored comma list (see `db::display_preferences::SENDER_IMAGE_SOURCES`).
    pub fn from_list(list: &str) -> Self {
        let has = |s: &str| list.split(',').any(|p| p.trim() == s);
        Self { bimi: has("bimi"), gravatar: has("gravatar"), favicon: has("favicon") }
    }

    pub fn any(&self) -> bool {
        self.bimi || self.gravatar || self.favicon
    }

    fn mask(&self) -> u8 {
        u8::from(self.bimi) | (u8::from(self.gravatar) << 1) | (u8::from(self.favicon) << 2)
    }
}

/// The address as looked up: trimmed and lower-case, or None when it is not
/// a plain address with a usable domain.
pub fn normalize_email(email: &str) -> Option<String> {
    let email = email.trim().to_lowercase();
    if email.len() > 254 || email.chars().any(|c| c.is_whitespace() || c.is_control() || c == '/' || c == '\\') {
        return None;
    }
    let (local, domain) = email.rsplit_once('@')?;
    if local.is_empty() || local.contains('@') || !crate::fetch::autoconfig::valid_domain(domain) {
        return None;
    }
    Some(email)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The hash Gravatar and Libravatar look addresses up by (SHA-256 of the
/// trimmed, lower-case address; both also take MD5, which is not needed).
pub fn avatar_hash(email: &str) -> String {
    hex(&Sha256::digest(email.trim().to_lowercase().as_bytes()))
}

/// Why a fetch gave nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Miss {
    /// There is nothing there (404, not an image, too large, refused).
    Missing,
    /// The lookup failed (server error, DNS failure): try again sooner.
    Transient,
}

/// A request that gave nothing: whether to try again sooner, and why (for
/// the debug log: "HTTP 404 Not Found", "too large", "timed out: ...").
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub miss: Miss,
    pub reason: String,
}

impl From<Miss> for Failure {
    fn from(miss: Miss) -> Self {
        let reason = match miss {
            Miss::Missing => "missing",
            Miss::Transient => "failed",
        };
        Self { miss, reason: reason.into() }
    }
}

/// The network as the lookups see it (a fake one in tests).
#[async_trait::async_trait]
pub trait Net: Send + Sync {
    async fn txt(&self, name: &str) -> Result<Vec<String>, Failure>;
    async fn srv(&self, name: &str) -> Option<(String, u16)>;
    async fn get(&self, url: &str) -> Result<(Vec<u8>, String), Failure>;
    /// One request for an HTML page (redirects given back, not followed).
    async fn page(&self, url: &url::Url) -> Result<site_icon::PageAnswer, Failure>;
}

/// The real network: DNS through the system resolver, HTTP through the image proxy's client.
struct LiveNet {
    proxy: Arc<ImageProxy>,
}

#[async_trait::async_trait]
impl Net for LiveNet {
    async fn txt(&self, name: &str) -> Result<Vec<String>, Failure> {
        crate::fetch::autoconfig::srv::txt(name).await.map_err(|_| Failure {
            miss: Miss::Transient,
            reason: "DNS lookup failed (no answer, timeout or SERVFAIL)".into(),
        })
    }

    async fn srv(&self, name: &str) -> Option<(String, u16)> {
        crate::fetch::autoconfig::srv::lookup(name).await
    }

    async fn get(&self, url: &str) -> Result<(Vec<u8>, String), Failure> {
        self.proxy.fetch_capped(url, MAX_IMAGE_BYTES).await.map_err(failure_of)
    }

    async fn page(&self, url: &url::Url) -> Result<site_icon::PageAnswer, Failure> {
        self.proxy.fetch_page_once(url, site_icon::MAX_PAGE_BYTES).await.map_err(failure_of)
    }
}

/// A fetch error as a miss: server errors and rate limits are retried soon.
fn failure_of(e: FetchError) -> Failure {
    match e {
        FetchError::Failed(m) if m.starts_with("HTTP 5") || m.starts_with("HTTP 429") => Failure { miss: Miss::Transient, reason: m },
        FetchError::Failed(m) | FetchError::NotAllowed(m) => Failure { miss: Miss::Missing, reason: m },
    }
}

/// Where an image came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Bimi,
    Gravatar,
    Favicon,
}

impl Source {
    fn as_str(self) -> &'static str {
        match self {
            Source::Bimi => "bimi",
            Source::Gravatar => "gravatar",
            Source::Favicon => "favicon",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Resolved {
    Image { bytes: Vec<u8>, content_type: &'static str, source: Source },
    /// Nothing found; `retry_soon` when a lookup failed on the way.
    Nothing { retry_soon: bool },
}

/// The content types served, and the only ones kept.
pub const SERVED_TYPES: &[&str] = &["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"];

/// A raster image as it will be served: its type from its bytes (PNG, JPEG,
/// GIF, WebP), or the largest PNG inside an icon file. None otherwise.
pub fn accept_raster(bytes: Vec<u8>) -> Option<(Vec<u8>, &'static str)> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return None;
    }
    match crate::image_proxy::sniff_image_type(&bytes)? {
        t @ ("image/png" | "image/jpeg" | "image/gif" | "image/webp") => Some((bytes, t)),
        "image/x-icon" => png_from_ico(&bytes).map(|png| (png, "image/png")),
        _ => None,
    }
}

/// The largest PNG image in an ICO file (icons holding only BMP images are
/// not used: browsers would have to guess them).
fn png_from_ico(bytes: &[u8]) -> Option<Vec<u8>> {
    let count = u16::from_le_bytes([*bytes.get(4)?, *bytes.get(5)?]) as usize;
    let mut best: Option<(u32, &[u8])> = None;
    for i in 0..count.min(64) {
        let e = bytes.get(6 + i * 16..6 + i * 16 + 16)?;
        let width = if e[0] == 0 { 256 } else { u32::from(e[0]) };
        let size = u32::from_le_bytes([e[8], e[9], e[10], e[11]]) as usize;
        let offset = u32::from_le_bytes([e[12], e[13], e[14], e[15]]) as usize;
        let Some(data) = bytes.get(offset..offset.checked_add(size)?) else { continue };
        if data.starts_with(b"\x89PNG\r\n\x1a\n") && best.is_none_or(|(w, _)| width > w) {
            best = Some((width, data));
        }
    }
    best.map(|(_, d)| d.to_vec())
}

/// Debug log: a source gave no image for an address at `domain`, and why.
fn no_image(domain: &str, source: Source, reason: &str) {
    tracing::debug!(domain, source = source.as_str(), reason, "sender image: none from this source");
}

/// Debug log: a fetch for `source` gave nothing. `at` is where it was asked
/// (a host, or host and path; never anything with the address in it).
fn fetch_failed(domain: &str, source: Source, at: &str, f: &Failure) {
    tracing::debug!(
        domain,
        source = source.as_str(),
        at,
        reason = %f.reason,
        retry_soon = f.miss == Miss::Transient,
        "sender image: fetch failed"
    );
}

/// Debug log: a fetched file is not usable as an image (`accept_raster`).
fn not_an_image(domain: &str, source: Source, at: &str, len: usize, content_type: &str) {
    let reason = if len > MAX_IMAGE_BYTES { "too large" } else { "not a PNG, JPEG, GIF, WebP or PNG icon" };
    tracing::debug!(domain, source = source.as_str(), at, reason, content_type, bytes = len, "sender image: not used");
}

/// Look up an image for `email` (normalised) from `sources`, in order.
pub async fn resolve(net: &dyn Net, email: &str, sources: Sources) -> Resolved {
    let Some((_, domain)) = email.rsplit_once('@') else { return Resolved::Nothing { retry_soon: false } };
    let freemail = is_freemail(domain);
    let org = crate::smtp::identity::registrable_domain(domain).filter(|o| o != domain);
    let mut retry_soon = false;

    if sources.bimi {
        if freemail {
            no_image(domain, Source::Bimi, "freemail domain skipped");
        } else {
            match bimi_logo(net, domain, org.as_deref()).await {
                Ok(Some(bytes)) => {
                    tracing::debug!(domain, source = "bimi", "sender image: found");
                    return Resolved::Image { bytes, content_type: "image/svg+xml", source: Source::Bimi };
                }
                Ok(None) => {}
                Err(_) => retry_soon = true,
            }
        }
    }
    if sources.gravatar {
        let hash = avatar_hash(email);
        // Enough to tell addresses apart in the log, not to look one up.
        let short = &hash[..8];
        let query = format!("s={AVATAR_PIXELS}&d=404");
        // A domain running its own Libravatar server answers for its addresses.
        let urls = match net.srv(&format!("_avatars-sec._tcp.{domain}")).await {
            Some((host, port)) if crate::fetch::autoconfig::valid_domain(&host) => {
                vec![format!("https://{host}:{port}/avatar/{hash}?{query}")]
            }
            _ => vec![
                format!("https://gravatar.com/avatar/{hash}?{query}"),
                format!("https://seccdn.libravatar.org/avatar/{hash}?{query}"),
            ],
        };
        for url in urls {
            let host = url::Url::parse(&url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
            match net.get(&url).await {
                Ok((bytes, ct)) => {
                    let len = bytes.len();
                    if let Some((bytes, content_type)) = accept_raster(bytes) {
                        tracing::debug!(domain, source = "gravatar", hash = short, at = %host, "sender image: found");
                        return Resolved::Image { bytes, content_type, source: Source::Gravatar };
                    }
                    tracing::debug!(
                        domain,
                        source = "gravatar",
                        hash = short,
                        at = %host,
                        reason = if len > MAX_IMAGE_BYTES { "too large" } else { "not a PNG, JPEG, GIF or WebP" },
                        content_type = %ct,
                        "sender image: not used"
                    );
                }
                Err(f) => {
                    // A 404 is Gravatar's (and Libravatar's) "no image for this address".
                    tracing::debug!(
                        domain,
                        source = "gravatar",
                        hash = short,
                        at = %host,
                        reason = %f.reason,
                        retry_soon = f.miss == Miss::Transient,
                        "sender image: fetch failed"
                    );
                    if f.miss == Miss::Transient {
                        retry_soon = true;
                    }
                }
            }
        }
    }
    if sources.favicon {
        if freemail {
            no_image(domain, Source::Favicon, "freemail domain skipped");
        } else {
            let hosts: Vec<&str> = std::iter::once(domain).chain(org.as_deref()).collect();
            let mut tried = Vec::new();
            for host in &hosts {
                for path in ["/apple-touch-icon.png", "/favicon.ico"] {
                    let at = format!("{host}{path}");
                    tried.push(format!("https://{at}"));
                    match net.get(&format!("https://{at}")).await {
                        Ok((bytes, ct)) => {
                            let len = bytes.len();
                            if let Some((bytes, content_type)) = accept_raster(bytes) {
                                tracing::debug!(domain, source = "favicon", at, "sender image: found");
                                return Resolved::Image { bytes, content_type, source: Source::Favicon };
                            }
                            not_an_image(domain, Source::Favicon, &at, len, &ct);
                        }
                        Err(f) => {
                            fetch_failed(domain, Source::Favicon, &at, &f);
                            if f.miss == Miss::Transient {
                                retry_soon = true;
                            }
                        }
                    }
                }
            }
            for host in &hosts {
                if let Some((bytes, content_type)) = site_icon::from_home_page(net, domain, host, &tried, &mut retry_soon).await {
                    return Resolved::Image { bytes, content_type, source: Source::Favicon };
                }
            }
        }
    }
    tracing::debug!(domain, retry_soon, "sender image: none found");
    Resolved::Nothing { retry_soon }
}

/// A TXT lookup for BIMI; a failure is logged (with the name asked) as a miss
/// to retry soon.
async fn bimi_txt(net: &dyn Net, domain: &str, name: &str) -> Result<Vec<String>, Miss> {
    net.txt(name).await.map_err(|f| {
        fetch_failed(domain, Source::Bimi, name, &f);
        Miss::Transient
    })
}

/// The domain's BIMI logo, sanitised; `Err` when a lookup failed. Why there
/// is none is logged at debug level.
async fn bimi_logo(net: &dyn Net, domain: &str, org: Option<&str>) -> Result<Option<Vec<u8>>, Miss> {
    // DMARC: the domain's own record, else its organisational domain's (sp=).
    let (dmarc, subdomain) = match bimi::dmarc_of(&bimi_txt(net, domain, &format!("_dmarc.{domain}")).await?) {
        Some(d) => (Some(d), false),
        None => match org {
            Some(org) => (bimi::dmarc_of(&bimi_txt(net, domain, &format!("_dmarc.{org}")).await?), true),
            None => (None, false),
        },
    };
    match dmarc {
        None => {
            no_image(domain, Source::Bimi, "no DMARC record");
            return Ok(None);
        }
        Some(d) if !d.enforcing(subdomain) => {
            let policy = if subdomain { d.sp.as_deref().unwrap_or(&d.p) } else { &d.p };
            let reason = format!("DMARC not enforcing (policy {policy}, pct {})", d.pct);
            no_image(domain, Source::Bimi, &reason);
            return Ok(None);
        }
        Some(_) => {}
    }
    let mut record = bimi::bimi_of(&bimi_txt(net, domain, &format!("default._bimi.{domain}")).await?);
    if record.is_none()
        && let Some(org) = org
    {
        record = bimi::bimi_of(&bimi_txt(net, domain, &format!("default._bimi.{org}")).await?);
    }
    let url = match record {
        Some(bimi::Bimi::Logo(url)) => url,
        Some(bimi::Bimi::Declined) => {
            no_image(domain, Source::Bimi, "BIMI record declines a logo (empty l=)");
            return Ok(None);
        }
        None => {
            no_image(domain, Source::Bimi, "no BIMI record (or not a valid one)");
            return Ok(None);
        }
    };
    let at = url::Url::parse(&url).map(|u| format!("{}{}", u.host_str().unwrap_or(""), u.path())).unwrap_or_default();
    let (bytes, content_type) = match net.get(&url).await {
        Ok(found) => found,
        Err(f) => {
            fetch_failed(domain, Source::Bimi, &at, &f);
            return if f.miss == Miss::Transient { Err(Miss::Transient) } else { Ok(None) };
        }
    };
    if content_type != "image/svg+xml" {
        no_image(domain, Source::Bimi, &format!("logo has the wrong content type ({content_type}, not image/svg+xml)"));
        return Ok(None);
    }
    let logo = svg::sanitize(&bytes);
    if logo.is_none() {
        no_image(domain, Source::Bimi, "logo is not an SVG the sanitiser accepts");
    }
    Ok(logo)
}

/// What is remembered about one address (next to its image, if any).
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Entry {
    /// When it was looked up (seconds since the epoch): the image URL's version.
    pub at: u64,
    /// How long it holds, in seconds.
    pub ttl: u64,
    /// The image's type, when there is one.
    pub ct: Option<String>,
    pub src: Option<String>,
}

impl Entry {
    pub fn fresh(&self, now: u64) -> bool {
        now < self.at.saturating_add(self.ttl)
    }
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The cache key of an address under a choice of sources (another choice
/// looks it up again).
pub fn cache_key(email: &str, sources: Sources) -> String {
    hex(&Sha256::digest(format!("avatar-v1\n{}\n{email}", sources.mask()).as_bytes()))
}

fn is_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

async fn read_entry(dir: &Path, key: &str) -> Option<Entry> {
    let raw = tokio::fs::read(dir.join(format!("{key}.json"))).await.ok()?;
    serde_json::from_slice(&raw).ok()
}

async fn write_entry(dir: &Path, key: &str, entry: &Entry, image: Option<&[u8]>) {
    if tokio::fs::create_dir_all(dir).await.is_err() {
        return;
    }
    if let Some(bytes) = image {
        let tmp = dir.join(format!("{key}.img.tmp"));
        if tokio::fs::write(&tmp, bytes).await.is_err() || tokio::fs::rename(&tmp, dir.join(format!("{key}.img"))).await.is_err() {
            return;
        }
    }
    let Ok(json) = serde_json::to_vec(entry) else { return };
    let tmp = dir.join(format!("{key}.json.tmp"));
    if tokio::fs::write(&tmp, json).await.is_ok() {
        let _ = tokio::fs::rename(&tmp, dir.join(format!("{key}.json"))).await;
    }
}

/// The entry to remember for a lookup's result.
pub fn entry_for(resolved: &Resolved, now: u64) -> Entry {
    match resolved {
        Resolved::Image { content_type, source, .. } => Entry {
            at: now,
            ttl: POSITIVE_TTL.as_secs(),
            ct: Some((*content_type).to_string()),
            src: Some(source.as_str().to_string()),
        },
        Resolved::Nothing { retry_soon } => Entry {
            at: now,
            ttl: if *retry_soon { RETRY_TTL } else { NEGATIVE_TTL }.as_secs(),
            ct: None,
            src: None,
        },
    }
}

pub struct AvatarService {
    proxy: Arc<ImageProxy>,
    net: Arc<dyn Net>,
    slots: Semaphore,
}

static GLOBAL: OnceLock<Arc<AvatarService>> = OnceLock::new();

#[cfg(test)]
thread_local! {
    static TEST_SERVICE: std::cell::Cell<Option<&'static Arc<AvatarService>>> = const { std::cell::Cell::new(None) };
}

/// Make the service available to the routes (AVATARS_ENABLED).
pub fn install(service: Arc<AvatarService>) {
    let _ = GLOBAL.set(service);
}

/// Tests: a service for the calling thread only.
#[cfg(test)]
pub fn install_for_this_thread(service: Arc<AvatarService>) {
    let leaked: &'static Arc<AvatarService> = Box::leak(Box::new(service));
    TEST_SERVICE.with(|c| c.set(Some(leaked)));
}

/// The service, when sender images are on.
pub fn global() -> Option<&'static Arc<AvatarService>> {
    #[cfg(test)]
    if let Some(s) = TEST_SERVICE.with(std::cell::Cell::get) {
        return Some(s);
    }
    GLOBAL.get()
}

impl AvatarService {
    pub fn new(proxy: Arc<ImageProxy>) -> Self {
        let net = Arc::new(LiveNet { proxy: Arc::clone(&proxy) });
        Self::with_net(proxy, net)
    }

    pub fn with_net(proxy: Arc<ImageProxy>, net: Arc<dyn Net>) -> Self {
        Self { proxy, net, slots: Semaphore::new(CONCURRENT_LOOKUPS) }
    }

    fn dir(&self, user_hash: &str) -> Option<PathBuf> {
        self.proxy.avatar_dir(user_hash)
    }

    /// The image key and version for `email` (normalised), looked up now
    /// when it is not cached. None: no image.
    pub async fn lookup(&self, user_hash: &str, email: &str, sources: Sources) -> Option<(String, u64)> {
        let dir = self.dir(user_hash)?;
        let key = cache_key(email, sources);
        let now = now_secs();
        if let Some(entry) = read_entry(&dir, &key).await
            && entry.fresh(now)
        {
            return entry.ct.is_some().then_some((key, entry.at));
        }
        let resolved = {
            let _permit = self.slots.acquire().await.ok()?;
            tokio::time::timeout(LOOKUP_TIMEOUT, resolve(self.net.as_ref(), email, sources))
                .await
                .unwrap_or_else(|_| {
                    let domain = email.rsplit_once('@').map_or("", |(_, d)| d);
                    tracing::debug!(domain, reason = "timeout", secs = LOOKUP_TIMEOUT.as_secs(), "sender image: lookup timed out");
                    Resolved::Nothing { retry_soon: true }
                })
        };
        let entry = entry_for(&resolved, now);
        let image = match &resolved {
            Resolved::Image { bytes, .. } => Some(bytes.as_slice()),
            Resolved::Nothing { .. } => None,
        };
        write_entry(&dir, &key, &entry, image).await;
        entry.ct.is_some().then_some((key, entry.at))
    }

    /// A cached image by its key: its bytes and type.
    pub async fn image(&self, user_hash: &str, key: &str) -> Option<(Vec<u8>, &'static str)> {
        if !is_key(key) {
            return None;
        }
        let dir = self.dir(user_hash)?;
        let entry = read_entry(&dir, key).await?;
        let ct = SERVED_TYPES.iter().copied().find(|t| Some(*t) == entry.ct.as_deref())?;
        let bytes = tokio::fs::read(dir.join(format!("{key}.img"))).await.ok()?;
        Some((bytes, ct))
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    /// A network of fixed answers; records every request.
    #[derive(Default)]
    pub struct FakeNet {
        pub txt: HashMap<String, Result<Vec<String>, Miss>>,
        pub srv: HashMap<String, (String, u16)>,
        pub http: HashMap<String, Result<(Vec<u8>, String), Miss>>,
        pub pages: HashMap<String, Result<site_icon::PageAnswer, Miss>>,
        pub asked: Mutex<Vec<String>>,
    }

    impl FakeNet {
        pub fn txt(mut self, name: &str, records: &[&str]) -> Self {
            self.txt.insert(name.into(), Ok(records.iter().map(|r| r.to_string()).collect()));
            self
        }
        pub fn http(mut self, url: &str, bytes: &[u8], ct: &str) -> Self {
            self.http.insert(url.into(), Ok((bytes.to_vec(), ct.into())));
            self
        }
        pub fn http_miss(mut self, url: &str, miss: Miss) -> Self {
            self.http.insert(url.into(), Err(miss));
            self
        }
        pub fn page(mut self, url: &str, html: &str) -> Self {
            self.pages.insert(url.into(), Ok(site_icon::PageAnswer::Html(html.as_bytes().to_vec())));
            self
        }
        pub fn redirect(mut self, url: &str, to: &str) -> Self {
            self.pages.insert(url.into(), Ok(site_icon::PageAnswer::Redirect(url::Url::parse(to).unwrap())));
            self
        }
        fn asked(&self) -> Vec<String> {
            self.asked.lock().unwrap().clone()
        }
    }

    #[async_trait::async_trait]
    impl Net for FakeNet {
        async fn txt(&self, name: &str) -> Result<Vec<String>, Failure> {
            self.asked.lock().unwrap().push(format!("txt {name}"));
            self.txt.get(name).cloned().unwrap_or(Ok(Vec::new())).map_err(Failure::from)
        }
        async fn srv(&self, name: &str) -> Option<(String, u16)> {
            self.asked.lock().unwrap().push(format!("srv {name}"));
            self.srv.get(name).cloned()
        }
        async fn get(&self, url: &str) -> Result<(Vec<u8>, String), Failure> {
            self.asked.lock().unwrap().push(url.to_string());
            self.http.get(url).cloned().unwrap_or(Err(Miss::Missing)).map_err(Failure::from)
        }
        async fn page(&self, url: &url::Url) -> Result<site_icon::PageAnswer, Failure> {
            self.asked.lock().unwrap().push(format!("page {url}"));
            self.pages.get(url.as_str()).cloned().unwrap_or(Err(Miss::Missing)).map_err(Failure::from)
        }
    }

    pub const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    pub const LOGO: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c00"/></svg>"##;

    const ALL: Sources = Sources { bimi: true, gravatar: true, favicon: true };

    fn bimi_net() -> FakeNet {
        FakeNet::default()
            .txt("_dmarc.shop.example", &["v=DMARC1; p=reject"])
            .txt("default._bimi.shop.example", &["v=BIMI1; l=https://cdn.shop.example/logo.svg"])
            .http("https://cdn.shop.example/logo.svg", LOGO.as_bytes(), "image/svg+xml")
    }

    #[test]
    fn freemail_domains() {
        for d in ["gmail.com", "hotmail.com", "hotmail.co.uk", "live.se", "yahoo.co.jp", "gmx.de", "proton.me", "yandex.ru", "icloud.com", "web.de", "mail.ru"] {
            assert!(is_freemail(d), "{d}");
        }
        for d in ["example.com", "shop.example", "github.com", "news.hotmailer.com", "liverpool.ac.uk", "mail.example.com"] {
            assert!(!is_freemail(d), "{d}");
        }
        assert!(is_freemail("eu.gmail.com"), "below a freemail domain");
    }

    #[test]
    fn hashing_and_normalising() {
        // SHA-256 of "myemailaddress@example.com", Gravatar's documented example.
        let expected = "84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee";
        assert_eq!(avatar_hash(" MyEmailAddress@example.com "), expected);
        assert_eq!(normalize_email(" Anna@Example.COM ").as_deref(), Some("anna@example.com"));
        for bad in ["", "anna", "@example.com", "anna@", "anna@localhost", "anna@127.0.0.1", "a b@example.com", "a@b@example.com", "a@exa/mple.com"] {
            assert_eq!(normalize_email(bad), None, "{bad}");
        }
        assert_eq!(normalize_email(&format!("{}@example.com", "a".repeat(250))), None, "too long");
    }

    #[test]
    fn raster_images_by_their_bytes() {
        assert_eq!(accept_raster(PNG.to_vec()).map(|r| r.1), Some("image/png"));
        assert_eq!(accept_raster(vec![0xFF, 0xD8, 0xFF, 0xE0]).map(|r| r.1), Some("image/jpeg"));
        assert_eq!(accept_raster(b"GIF89a....".to_vec()).map(|r| r.1), Some("image/gif"));
        assert_eq!(accept_raster(b"RIFF\0\0\0\0WEBPVP8 ".to_vec()).map(|r| r.1), Some("image/webp"));
        assert_eq!(accept_raster(LOGO.as_bytes().to_vec()), None, "SVG only from BIMI, sanitised");
        assert_eq!(accept_raster(b"<html>".to_vec()), None);
        assert_eq!(accept_raster(b"BM\0\0\0\0\0\0\0\0\0\0\0\0\0\0".to_vec()), None, "BMP");
        let mut big = PNG.to_vec();
        big.resize(MAX_IMAGE_BYTES + 1, 0);
        assert_eq!(accept_raster(big), None, "too large");
    }

    #[test]
    fn icons_give_their_largest_png() {
        let small = [PNG, b"small"].concat();
        let large = [PNG, b"large!"].concat();
        let mut ico = vec![0, 0, 1, 0, 3, 0];
        let header = 6 + 3 * 16;
        let bmp = b"\x28\0\0\0bmpdata".to_vec();
        let parts: [(u8, &[u8]); 3] = [(16, &small), (0, &large), (48, &bmp)];
        let mut offset = header;
        for (w, data) in parts {
            ico.extend_from_slice(&[w, w, 0, 0, 1, 0, 32, 0]);
            ico.extend_from_slice(&(data.len() as u32).to_le_bytes());
            ico.extend_from_slice(&(offset as u32).to_le_bytes());
            offset += data.len();
        }
        for (_, data) in parts {
            ico.extend_from_slice(data);
        }
        assert_eq!(accept_raster(ico), Some((large, "image/png")));
        // Only BMP inside: not used.
        let mut bmp_only = vec![0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0];
        bmp_only.extend_from_slice(&(bmp.len() as u32).to_le_bytes());
        bmp_only.extend_from_slice(&22u32.to_le_bytes());
        bmp_only.extend_from_slice(&bmp);
        assert_eq!(accept_raster(bmp_only), None);
    }

    #[tokio::test]
    async fn bimi_logo_for_an_enforcing_domain() {
        let net = bimi_net();
        match resolve(&net, "news@shop.example", ALL).await {
            Resolved::Image { bytes, content_type, source } => {
                assert_eq!((content_type, source), ("image/svg+xml", Source::Bimi));
                assert!(String::from_utf8(bytes).unwrap().contains(r##"fill="#c00""##));
            }
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn no_bimi_without_an_enforcing_policy() {
        for policy in ["v=DMARC1; p=none", "v=DMARC1; p=reject; pct=20"] {
            let net = bimi_net().txt("_dmarc.shop.example", &[policy]);
            let only_bimi = Sources { bimi: true, ..Default::default() };
            assert_eq!(resolve(&net, "news@shop.example", only_bimi).await, Resolved::Nothing { retry_soon: false }, "{policy}");
            assert!(!net.asked().iter().any(|a| a.contains("_bimi")), "BIMI is not even looked up");
        }
    }

    #[tokio::test]
    async fn bimi_for_a_subdomain_uses_the_organisational_policy_and_record() {
        let net = FakeNet::default()
            .txt("_dmarc.shop.example.com", &[])
            .txt("_dmarc.example.com", &["v=DMARC1; p=none; sp=quarantine"])
            .txt("default._bimi.example.com", &["v=BIMI1; l=https://example.com/b.svg"])
            .http("https://example.com/b.svg", LOGO.as_bytes(), "image/svg+xml");
        let r = resolve(&net, "a@shop.example.com", Sources { bimi: true, ..Default::default() }).await;
        assert!(matches!(r, Resolved::Image { source: Source::Bimi, .. }), "{r:?}");
    }

    #[tokio::test]
    async fn bimi_refuses_freemail_wrong_types_and_bad_svg() {
        let only_bimi = Sources { bimi: true, ..Default::default() };
        let net = FakeNet::default()
            .txt("_dmarc.gmail.com", &["v=DMARC1; p=reject"])
            .txt("default._bimi.gmail.com", &["v=BIMI1; l=https://g.example/logo.svg"]);
        assert_eq!(resolve(&net, "anna@gmail.com", only_bimi).await, Resolved::Nothing { retry_soon: false });
        assert!(net.asked().is_empty(), "nothing asked for freemail: {:?}", net.asked());

        let png_logo = bimi_net().http("https://cdn.shop.example/logo.svg", PNG, "image/png");
        assert_eq!(resolve(&png_logo, "a@shop.example", only_bimi).await, Resolved::Nothing { retry_soon: false });
        let html = bimi_net().http("https://cdn.shop.example/logo.svg", b"<html></html>", "image/svg+xml");
        assert_eq!(resolve(&html, "a@shop.example", only_bimi).await, Resolved::Nothing { retry_soon: false });
    }

    #[tokio::test]
    async fn dns_failures_are_retried_soon() {
        let mut net = bimi_net();
        net.txt.insert("_dmarc.shop.example".into(), Err(Miss::Transient));
        let r = resolve(&net, "a@shop.example", Sources { bimi: true, ..Default::default() }).await;
        assert_eq!(r, Resolved::Nothing { retry_soon: true });
        assert_eq!(entry_for(&r, 1000).ttl, RETRY_TTL.as_secs());
    }

    #[tokio::test]
    async fn gravatar_then_libravatar_then_favicon() {
        let hash = avatar_hash("bo@example.org");
        let gravatar = format!("https://gravatar.com/avatar/{hash}?s=96&d=404");
        let libravatar = format!("https://seccdn.libravatar.org/avatar/{hash}?s=96&d=404");
        let sources = Sources { gravatar: true, favicon: true, ..Default::default() };

        let net = FakeNet::default().http(&gravatar, PNG, "image/png");
        assert!(matches!(resolve(&net, "bo@example.org", sources).await, Resolved::Image { source: Source::Gravatar, .. }));

        let net = FakeNet::default().http_miss(&gravatar, Miss::Missing).http(&libravatar, &[0xFF, 0xD8, 0xFF, 0xE0], "image/jpeg");
        assert!(matches!(resolve(&net, "bo@example.org", sources).await, Resolved::Image { content_type: "image/jpeg", .. }));

        // Gravatar says a PNG but sends HTML: not used.
        let net = FakeNet::default().http(&gravatar, b"<html>", "image/png").http("https://example.org/favicon.ico", PNG, "image/x-icon");
        let r = resolve(&net, "bo@example.org", sources).await;
        assert!(matches!(r, Resolved::Image { source: Source::Favicon, content_type: "image/png", .. }), "{r:?}");
        assert_eq!(
            net.asked(),
            vec![
                "srv _avatars-sec._tcp.example.org".to_string(),
                gravatar.clone(),
                libravatar.clone(),
                "https://example.org/apple-touch-icon.png".into(),
                "https://example.org/favicon.ico".into(),
            ]
        );
    }

    #[tokio::test]
    async fn libravatar_federation_through_srv() {
        let hash = avatar_hash("bo@example.org");
        let mut net = FakeNet::default().http(&format!("https://avatars.example.org:8443/avatar/{hash}?s=96&d=404"), PNG, "image/png");
        net.srv.insert("_avatars-sec._tcp.example.org".into(), ("avatars.example.org".into(), 8443));
        let r = resolve(&net, "bo@example.org", Sources { gravatar: true, ..Default::default() }).await;
        assert!(matches!(r, Resolved::Image { source: Source::Gravatar, .. }));
        assert!(!net.asked().iter().any(|a| a.contains("gravatar.com")), "the domain's own server only");
    }

    #[tokio::test]
    async fn favicons_never_for_freemail_and_fall_back_to_the_registrable_domain() {
        let net = FakeNet::default().http("https://gmail.com/favicon.ico", PNG, "image/x-icon");
        assert_eq!(resolve(&net, "a@gmail.com", Sources { favicon: true, ..Default::default() }).await, Resolved::Nothing { retry_soon: false });
        assert!(net.asked().is_empty());

        let net = FakeNet::default().http("https://example.com/apple-touch-icon.png", PNG, "image/png");
        let r = resolve(&net, "a@news.example.com", Sources { favicon: true, ..Default::default() }).await;
        assert!(matches!(r, Resolved::Image { source: Source::Favicon, .. }));

        let net = FakeNet::default().http_miss("https://example.com/favicon.ico", Miss::Transient);
        assert_eq!(resolve(&net, "a@example.com", Sources { favicon: true, ..Default::default() }).await, Resolved::Nothing { retry_soon: true });
    }

    #[tokio::test]
    async fn the_icon_the_home_page_declares_when_the_usual_paths_have_none() {
        let favicon = Sources { favicon: true, ..Default::default() };
        // loopia.se-like: the home page redirects to www., which declares its icons.
        let head = r#"<html><head><link rel="icon" href="/img/fav-16.png" sizes="16x16"><link rel="icon" type="image/png" sizes="64x64" href="/img/fav-64.png"></head>"#;
        let net = FakeNet::default()
            .redirect("https://shop.example/", "https://www.shop.example/sv")
            .page("https://www.shop.example/sv", head)
            .http("https://www.shop.example/img/fav-64.png", PNG, "image/png");
        let r = resolve(&net, "info@shop.example", favicon).await;
        assert!(matches!(r, Resolved::Image { source: Source::Favicon, content_type: "image/png", .. }), "{r:?}");
        assert_eq!(
            net.asked(),
            vec![
                "https://shop.example/apple-touch-icon.png",
                "https://shop.example/favicon.ico",
                "page https://shop.example/",
                "page https://www.shop.example/sv",
                "https://www.shop.example/img/fav-64.png",
            ]
        );

        // A subdomain: its own home page, then the registrable domain's.
        let net = FakeNet::default()
            .page("https://example.com/", r#"<link rel="apple-touch-icon" href="https://cdn.example.net/touch.png">"#)
            .http("https://cdn.example.net/touch.png", PNG, "image/png");
        let r = resolve(&net, "a@news.example.com", favicon).await;
        assert!(matches!(r, Resolved::Image { source: Source::Favicon, .. }), "{r:?}");
        assert!(net.asked().contains(&"page https://news.example.com/".to_string()));

        // The declared icon must pass the raster checks; HTML is not an image.
        let net = FakeNet::default().page("https://shop.example/", head).http("https://shop.example/img/fav-64.png", b"<html>", "image/png");
        assert_eq!(resolve(&net, "info@shop.example", favicon).await, Resolved::Nothing { retry_soon: false });

        // Redirects elsewhere, over http, or too many are not followed.
        for to in ["https://evil.example/", "http://www.shop.example/", "https://www.shop.example:8443/"] {
            let net = FakeNet::default().redirect("https://shop.example/", to).page(to, head).http("https://evil.example/img/fav-64.png", PNG, "image/png");
            assert_eq!(resolve(&net, "info@shop.example", favicon).await, Resolved::Nothing { retry_soon: false }, "{to}");
            assert!(!net.asked().contains(&format!("page {to}")), "{to} not fetched");
        }
        let net = FakeNet::default()
            .redirect("https://shop.example/", "https://www.shop.example/1")
            .redirect("https://www.shop.example/1", "https://www.shop.example/2")
            .redirect("https://www.shop.example/2", "https://www.shop.example/3")
            .redirect("https://www.shop.example/3", "https://www.shop.example/4")
            .page("https://www.shop.example/4", head)
            .http("https://www.shop.example/img/fav-64.png", PNG, "image/png");
        assert_eq!(resolve(&net, "info@shop.example", favicon).await, Resolved::Nothing { retry_soon: false });
        assert!(!net.asked().contains(&"page https://www.shop.example/4".to_string()));

        // A home page that fails is retried soon.
        let mut net = FakeNet::default();
        net.pages.insert("https://shop.example/".into(), Err(Miss::Transient));
        assert_eq!(resolve(&net, "info@shop.example", favicon).await, Resolved::Nothing { retry_soon: true });
    }

    #[tokio::test]
    async fn no_sources_ask_nothing() {
        let net = bimi_net();
        assert_eq!(resolve(&net, "a@shop.example", Sources::default()).await, Resolved::Nothing { retry_soon: false });
        assert!(net.asked().is_empty());
    }

    #[test]
    fn cache_lifetimes() {
        let found = Resolved::Image { bytes: PNG.to_vec(), content_type: "image/png", source: Source::Gravatar };
        let e = entry_for(&found, 1000);
        assert_eq!((e.ttl, e.ct.as_deref(), e.src.as_deref()), (30 * 86400, Some("image/png"), Some("gravatar")));
        assert!(e.fresh(1000 + 30 * 86400 - 1) && !e.fresh(1000 + 30 * 86400));
        let none = entry_for(&Resolved::Nothing { retry_soon: false }, 1000);
        assert_eq!(none.ttl, 7 * 86400);
        assert!(none.ct.is_none());
        assert_eq!(entry_for(&Resolved::Nothing { retry_soon: true }, 1000).ttl, 3600);
        // Another choice of sources is another entry.
        assert_ne!(cache_key("a@example.com", ALL), cache_key("a@example.com", Sources { bimi: true, ..Default::default() }));
        assert!(is_key(&cache_key("a@example.com", ALL)));
        assert!(!is_key("../../etc/passwd") && !is_key(&"A".repeat(64)));
    }

    pub fn service(data_dir: &str, net: FakeNet) -> Arc<AvatarService> {
        let proxy = Arc::new(ImageProxy::new(data_dir, 0).unwrap());
        Arc::new(AvatarService::with_net(proxy, Arc::new(net)))
    }

    #[tokio::test]
    async fn lookups_are_cached_on_disk() {
        let dir = tempfile::TempDir::new().unwrap();
        let net = Arc::new(bimi_net());
        let proxy = Arc::new(ImageProxy::new(dir.path().to_str().unwrap(), 0).unwrap());
        let svc = AvatarService::with_net(proxy, net.clone());
        let sources = Sources { bimi: true, ..Default::default() };
        let (key, v) = svc.lookup("u1", "a@shop.example", sources).await.expect("found");
        let (bytes, ct) = svc.image("u1", &key).await.unwrap();
        assert_eq!(ct, "image/svg+xml");
        assert!(bytes.starts_with(b"<svg"));
        assert!(dir.path().join("u1/imgcache/avatars").join(format!("{key}.json")).exists());
        assert!(svc.image("u2", &key).await.is_none(), "per user");
        let asked = net.asked().len();
        assert_eq!(svc.lookup("u1", "a@shop.example", sources).await, Some((key.clone(), v)));
        assert_eq!(net.asked().len(), asked, "from the cache");

        // A miss is remembered too.
        assert_eq!(svc.lookup("u1", "nobody@other.example", sources).await, None);
        let miss_key = cache_key("nobody@other.example", sources);
        let entry = read_entry(&dir.path().join("u1/imgcache/avatars"), &miss_key).await.unwrap();
        assert_eq!(entry.ttl, NEGATIVE_TTL.as_secs());
        assert!(svc.image("u1", &miss_key).await.is_none());
        assert!(svc.lookup("../x", "a@shop.example", sources).await.is_none(), "unsafe user");
    }
}
