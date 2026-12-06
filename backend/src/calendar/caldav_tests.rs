//! CalDAV accounts end to end against an in-process fake CalDAV server
//! (listed in the private-host allowlist as `127.0.0.1/32`): discovery through
//! `/.well-known/caldav`, principal and home set; sync-collection with tokens
//! (incremental, truncated, forgotten), the ctag/etag fallback, multiget,
//! Basic and Digest, deletions, recurrence with overrides and EXDATE, and
//! credentials that never reach another origin.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use base64::Engine;

use super::*;
use crate::calendar::dav::{auth_params, digest_header, escape, DigestChallenge};
use crate::calendar::http::{CalendarHttp, PrivateHosts};

const USER: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const LOGIN: &str = "alex@example.com";
const PASSWORD: &str = "app-password-1";

/// Weekly on Mondays at 09:00 Stockholm time across the spring change; 15
/// March excluded, 22 March moved to 10:30.
const STANDUP: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Example//Test//EN\r\n\
BEGIN:VEVENT\r\nUID:standup@example.com\r\nDTSTART;TZID=Europe/Stockholm:20270301T090000\r\nDTEND;TZID=Europe/Stockholm:20270301T091500\r\n\
RRULE:FREQ=WEEKLY;COUNT=6\r\nEXDATE;TZID=Europe/Stockholm:20270315T090000\r\nSUMMARY:Standup\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:standup@example.com\r\nRECURRENCE-ID;TZID=Europe/Stockholm:20270322T090000\r\nDTSTART;TZID=Europe/Stockholm:20270322T103000\r\n\
DTEND;TZID=Europe/Stockholm:20270322T104500\r\nSUMMARY:Standup (late)\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

fn single(uid: &str, start: &str, summary: &str) -> String {
    format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:{uid}\r\nDTSTART:{start}\r\nDURATION:PT1H\r\nSUMMARY:{summary}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Basic,
    Digest,
}

struct Obj {
    etag: u64,
    data: String,
    mod_tok: u64,
}

struct FakeCal {
    name: String,
    color: Option<String>,
    comp: &'static str,
    sync: bool,
    objects: BTreeMap<String, Obj>,
    ctag: u64,
    /// (token, object name) of every change, deletions included.
    log: Vec<(u64, String)>,
}

struct Fake {
    pass: String,
    mode: Mode,
    cals: BTreeMap<String, FakeCal>,
    token: u64,
    /// Tokens below this are unknown (403).
    forget_before: u64,
    /// At most this many members per sync-collection answer.
    page: Option<usize>,
    well_known_to: Option<String>,
    home_href: Option<String>,
    foreign_href: Option<String>,
    /// sync-token offered, the report refused (501).
    sync_broken: bool,
    /// (method, path, depth, had credentials)
    requests: Vec<(String, String, String, bool)>,
    /// Hrefs asked for by multiget.
    multiget: Vec<String>,
}

type Shared = Arc<Mutex<Fake>>;

impl Fake {
    fn new(mode: Mode) -> Self {
        Fake {
            pass: PASSWORD.into(),
            mode,
            cals: BTreeMap::new(),
            token: 1,
            forget_before: 0,
            page: None,
            well_known_to: None,
            home_href: None,
            foreign_href: None,
            sync_broken: false,
            requests: Vec::new(),
            multiget: Vec::new(),
        }
    }

    fn calendar(&mut self, id: &str, name: &str, comp: &'static str, sync: bool) {
        self.cals.insert(
            id.into(),
            FakeCal { name: name.into(), color: Some("#FF2968FF".into()), comp, sync, objects: BTreeMap::new(), ctag: 1, log: Vec::new() },
        );
    }

    fn put(&mut self, cal: &str, name: &str, data: &str) {
        self.token += 1;
        let tok = self.token;
        let c = self.cals.get_mut(cal).unwrap();
        c.ctag += 1;
        let etag = c.objects.get(name).map_or(1, |o| o.etag + 1);
        c.objects.insert(name.into(), Obj { etag, data: data.into(), mod_tok: tok });
        c.log.push((tok, name.into()));
    }

    fn delete(&mut self, cal: &str, name: &str) {
        self.token += 1;
        let tok = self.token;
        let c = self.cals.get_mut(cal).unwrap();
        c.ctag += 1;
        c.objects.remove(name);
        c.log.push((tok, name.into()));
    }
}

fn ms(inner: String) -> Response {
    (
        StatusCode::MULTI_STATUS,
        [("content-type", "application/xml; charset=utf-8")],
        format!(
            r#"<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/">{inner}</d:multistatus>"#
        ),
    )
        .into_response()
}

fn resp(href: &str, props: &str) -> String {
    format!("<d:response><d:href>{href}</d:href><d:propstat><d:prop>{props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>")
}

fn token_url(n: u64) -> String {
    format!("http://fake.example/sync/{n}")
}

fn between<'a>(s: &'a str, a: &str, b: &str) -> Option<&'a str> {
    let i = s.find(a)? + a.len();
    let j = s[i..].find(b)? + i;
    Some(&s[i..j])
}

fn authorized(st: &Fake, method: &str, uri: &Uri, auth: Option<&str>) -> bool {
    match (st.mode, auth) {
        (Mode::Basic, Some(a)) => a == format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{LOGIN}:{}", st.pass))),
        (Mode::Digest, Some(a)) if a.starts_with("Digest ") => {
            let p = auth_params(&a[7..]);
            let ch = DigestChallenge { realm: "Fake".into(), nonce: "n0nce".into(), opaque: None, qop_auth: true, stale: false };
            let (Some(nc), Some(cnonce), Some(uri_p)) = (p.get("nc"), p.get("cnonce"), p.get("uri")) else { return false };
            let nc = u32::from_str_radix(nc, 16).unwrap_or(0);
            let expected = auth_params(&digest_header(LOGIN, &st.pass, method, uri.path(), &ch, nc, cnonce)[7..]);
            p.get("username").map(String::as_str) == Some(LOGIN) && uri_p == uri.path() && p.get("response") == expected.get("response")
        }
        _ => false,
    }
}

async fn handle(State(st): State<Shared>, method: Method, uri: Uri, headers: HeaderMap, body: String) -> Response {
    let mut st = st.lock().unwrap();
    let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).map(str::to_string);
    let depth = headers.get("depth").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    st.requests.push((method.to_string(), uri.path().to_string(), depth.clone(), auth.is_some()));
    let path = uri.path().to_string();
    if path == "/.well-known/caldav" {
        let to = st.well_known_to.clone().unwrap_or_else(|| "/dav/".into());
        return (StatusCode::MOVED_PERMANENTLY, [("location", to)]).into_response();
    }
    if !authorized(&st, method.as_str(), &uri, auth.as_deref()) {
        let challenge = match st.mode {
            Mode::Basic => r#"Basic realm="Fake""#.to_string(),
            Mode::Digest => r#"Digest realm="Fake", qop="auth", nonce="n0nce", algorithm=MD5"#.to_string(),
        };
        return (StatusCode::UNAUTHORIZED, [("www-authenticate", challenge)]).into_response();
    }
    match (method.as_str(), path.as_str()) {
        ("PROPFIND", "/dav/") => ms(resp(
            "/dav/",
            "<d:resourcetype><d:collection/></d:resourcetype><d:current-user-principal><d:href>/principals/alex/</d:href></d:current-user-principal>",
        )),
        ("PROPFIND", "/principals/alex/") => {
            let home = st.home_href.clone().unwrap_or_else(|| "/calendars/alex/".into());
            ms(resp("/principals/alex/", &format!("<c:calendar-home-set><d:href>{home}</d:href></c:calendar-home-set>")))
        }
        ("PROPFIND", "/calendars/alex/") => {
            let mut out = resp("/calendars/alex/", "<d:resourcetype><d:collection/></d:resourcetype>");
            for (id, c) in &st.cals {
                let sync = if c.sync { format!("<d:sync-token>{}</d:sync-token>", token_url(st.token)) } else { String::new() };
                let color = c.color.as_ref().map(|c| format!("<a:calendar-color>{c}</a:calendar-color>")).unwrap_or_default();
                out.push_str(&resp(
                    &format!("/calendars/alex/{id}/"),
                    &format!(
                        r#"<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>{}</d:displayname>{color}
<c:supported-calendar-component-set><c:comp name="{}"/></c:supported-calendar-component-set><cs:getctag>ctag-{}</cs:getctag>{sync}
<d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>"#,
                        escape(&c.name),
                        c.comp,
                        c.ctag
                    ),
                ));
            }
            if let Some(f) = &st.foreign_href {
                out.push_str(&resp(f, "<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Elsewhere</d:displayname>"));
            }
            ms(out)
        }
        (m, p) if p.starts_with("/calendars/alex/") => {
            let id = p.trim_start_matches("/calendars/alex/").trim_end_matches('/').to_string();
            let token_now = st.token;
            let page = st.page;
            let forget_before = st.forget_before;
            let sync_broken = st.sync_broken;
            let Some(cal) = st.cals.get(&id) else { return StatusCode::NOT_FOUND.into_response() };
            let base = format!("/calendars/alex/{id}/");
            if m == "PROPFIND" {
                let mut out = resp(&base, &format!("<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><cs:getctag>ctag-{}</cs:getctag>", cal.ctag));
                if depth == "1" {
                    for (name, o) in &cal.objects {
                        out.push_str(&resp(&format!("{base}{name}"), &format!("<d:getetag>\"{}\"</d:getetag><d:resourcetype/>", o.etag)));
                    }
                }
                return ms(out);
            }
            if m == "REPORT" && body.contains("sync-collection") {
                if !cal.sync {
                    return StatusCode::FORBIDDEN.into_response();
                }
                if sync_broken {
                    return StatusCode::NOT_IMPLEMENTED.into_response();
                }
                let given = between(&body, "<d:sync-token>", "</d:sync-token>").unwrap_or("").to_string();
                let since = if given.is_empty() {
                    None
                } else {
                    match given.strip_prefix("http://fake.example/sync/").and_then(|n| n.parse::<u64>().ok()) {
                        Some(n) if n >= forget_before => Some(n),
                        _ => return (StatusCode::FORBIDDEN, "<d:error xmlns:d=\"DAV:\"><d:valid-sync-token/></d:error>").into_response(),
                    }
                };
                // (token, name), latest per name, in token order.
                let mut entries: Vec<(u64, String)> = match since {
                    None => cal.objects.iter().map(|(n, o)| (o.mod_tok, n.clone())).collect(),
                    Some(t) => {
                        let mut latest: BTreeMap<String, u64> = BTreeMap::new();
                        for (tok, n) in cal.log.iter().filter(|(tok, _)| *tok > t) {
                            latest.insert(n.clone(), *tok);
                        }
                        latest.into_iter().map(|(n, t)| (t, n)).collect()
                    }
                };
                entries.sort();
                let mut new_token = token_now;
                let mut truncated = false;
                if let Some(k) = page
                    && entries.len() > k
                {
                    entries.truncate(k);
                    new_token = entries.last().unwrap().0;
                    truncated = true;
                }
                let mut out = String::new();
                for (_, name) in &entries {
                    match cal.objects.get(name) {
                        Some(o) => out.push_str(&resp(&format!("{base}{name}"), &format!("<d:getetag>\"{}\"</d:getetag>", o.etag))),
                        None => out.push_str(&format!("<d:response><d:href>{base}{name}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>")),
                    }
                }
                if truncated {
                    out.push_str(&format!("<d:response><d:href>{base}</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response>"));
                }
                out.push_str(&format!("<d:sync-token>{}</d:sync-token>", token_url(new_token)));
                return ms(out);
            }
            if m == "REPORT" && body.contains("calendar-multiget") {
                let mut out = String::new();
                let mut asked = Vec::new();
                let mut rest = body.as_str();
                while let Some(h) = between(rest, "<d:href>", "</d:href>") {
                    let h = h.replace("&amp;", "&");
                    rest = &rest[rest.find("</d:href>").unwrap() + 9..];
                    let name = h.trim_start_matches(base.as_str()).to_string();
                    match cal.objects.get(&name) {
                        Some(o) => out.push_str(&resp(
                            &h,
                            &format!("<d:getetag>\"{}\"</d:getetag><c:calendar-data>{}</c:calendar-data>", o.etag, escape(&o.data)),
                        )),
                        None => out.push_str(&format!("<d:response><d:href>{h}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>")),
                    }
                    asked.push(name);
                }
                st.multiget.extend(asked);
                return ms(out);
            }
            StatusCode::METHOD_NOT_ALLOWED.into_response()
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn serve(fake: Fake) -> (String, Shared) {
    let shared: Shared = Arc::new(Mutex::new(fake));
    let app = axum::Router::new().fallback(handle).with_state(Arc::clone(&shared));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://{addr}"), shared)
}

struct Fixture {
    _tmp: tempfile::TempDir,
    pool: Arc<db::pool::DbPoolManager>,
    svc: Arc<CalDavAccounts>,
}

fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_string_lossy().to_string();
    crate::auth::user_data::provision_user_data(&dir, USER).unwrap();
    let pool = Arc::new(db::pool::DbPoolManager::new(dir, 2, Duration::from_secs(600), 10));
    let http = CalendarHttp::new(PrivateHosts::parse("127.0.0.1/32").unwrap()).unwrap();
    let svc = Arc::new(CalDavAccounts::new(http, SecretBox::derive(&[5u8; 32], "calendar-source-secret", false), Arc::clone(&pool)));
    Fixture { _tmp: tmp, pool, svc }
}

impl Fixture {
    async fn add(&self, url: &str, password: &str) -> Result<i64, AddError> {
        let input = AddInput {
            url: url.into(),
            username: LOGIN.into(),
            password: password.into(),
            name: Some("Work server".into()),
            preset: Some("other".into()),
            refresh_minutes: None,
        };
        self.svc.add(USER, input).await
    }

    async fn sync(&self, id: i64) -> Result<(), String> {
        assert!(self.svc.claim(USER, id));
        let r = self.svc.sync_claimed(USER, id).await;
        self.svc.release(USER, id);
        r
    }

    async fn view(&self, id: i64) -> AccountView {
        db::pool::with_user_db(&self.pool, USER, move |c| get(c, id)).await.unwrap().unwrap()
    }

    async fn events(&self) -> Vec<(String, String)> {
        let mut out: Vec<(String, String)> =
            db::pool::with_user_db(&self.pool, USER, |c| super::super::store::events_in_range(c, "2027-01-01T00:00:00", "2027-12-31T00:00:00"))
                .await
                .unwrap()
                .into_iter()
                .inspect(|e| assert_eq!(e.source, "caldav-readonly"))
                .map(|e| (e.start_time, e.title))
                .collect();
        out.sort();
        out
    }

    async fn column(&self, sql: &'static str, id: i64) -> Option<String> {
        db::pool::with_user_db(&self.pool, USER, move |c| c.query_row(sql, [id], |r| r.get(0)).map_err(|e| e.to_string())).await.unwrap()
    }
}

fn standard(mode: Mode, sync: bool) -> Fake {
    let mut f = Fake::new(mode);
    f.calendar("work", "Work", "VEVENT", sync);
    f.calendar("tasks", "Tasks", "VTODO", sync);
    f.put("work", "standup.ics", STANDUP);
    f.put("work", "lunch%40example.com.ics", &single("lunch@example.com", "20270303T120000Z", "Lunch"));
    f
}

const STANDUPS: [(&str, &str); 5] = [
    ("2027-03-01T08:00:00Z", "Standup"),
    ("2027-03-08T08:00:00Z", "Standup"),
    ("2027-03-22T09:30:00Z", "Standup (late)"),
    ("2027-03-29T07:00:00Z", "Standup"),
    ("2027-04-05T07:00:00Z", "Standup"),
];

fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = v.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
    out.sort();
    out
}

#[tokio::test]
async fn discovery_and_sync_collection_follow_changes() {
    let (base, fake) = serve(standard(Mode::Basic, true)).await;
    let f = fixture();
    let id = f.add(&base, PASSWORD).await.unwrap();

    // Found through /.well-known/caldav → principal → home; the task list left out.
    let v = f.view(id).await;
    assert_eq!((v.name.as_str(), v.username.as_str(), v.host.as_str(), v.status.as_str()), ("Work server", LOGIN, "127.0.0.1", "pending"));
    assert_eq!(v.calendars.iter().map(|c| (c.name.as_str(), c.color.as_str(), c.can_write)).collect::<Vec<_>>(), [("Work", "red", true)]);
    // Plain http (a listed private host): nothing sent before the server asked; Basic learnt.
    assert_eq!(f.column("SELECT auth_scheme FROM cal_sources WHERE id = ?1", id).await.as_deref(), Some("basic"));
    assert!(!fake.lock().unwrap().requests[0].3, "no credentials before a challenge over http");

    f.sync(id).await.unwrap();
    let mut want = pairs(&STANDUPS);
    want.push(("2027-03-03T12:00:00Z".into(), "Lunch".into()));
    want.sort();
    assert_eq!(f.events().await, want);
    let v = f.view(id).await;
    assert_eq!((v.status.as_str(), v.calendars[0].events), ("ok", 6));
    assert!(v.next_sync_at > now() + 12 * 60, "next sync about 15 minutes away");
    // The calendar's own alarms remind nobody.
    let due = db::pool::with_user_db(&f.pool, USER, |c| {
        let t = chrono::DateTime::parse_from_rfc3339("2027-03-01T07:00:00Z").unwrap().timestamp();
        super::super::store::due_reminders(c, t, t + 2 * 3600)
    })
    .await
    .unwrap();
    assert!(due.is_empty());

    // Changes on the server: one edited, one deleted, one added.
    {
        let mut s = fake.lock().unwrap();
        s.put("work", "lunch%40example.com.ics", &single("lunch@example.com", "20270303T120000Z", "Team lunch"));
        s.delete("work", "standup.ics");
        s.put("work", "review.ics", &single("review@example.com", "20270310T140000Z", "Review"));
        s.multiget.clear();
    }
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await, pairs(&[("2027-03-03T12:00:00Z", "Team lunch"), ("2027-03-10T14:00:00Z", "Review")]));
    let mut asked = fake.lock().unwrap().multiget.clone();
    asked.sort();
    assert_eq!(asked, ["lunch%40example.com.ics", "review.ics"], "only what changed is fetched");

    // Nothing changed: no bodies fetched.
    fake.lock().unwrap().multiget.clear();
    f.sync(id).await.unwrap();
    assert!(fake.lock().unwrap().multiget.is_empty());

    // The server forgot the token (and an object went meanwhile): from the start.
    {
        let mut s = fake.lock().unwrap();
        s.delete("work", "review.ics");
        s.forget_before = s.token + 1;
        for c in s.cals.values_mut() {
            c.log.clear();
        }
    }
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await, pairs(&[("2027-03-03T12:00:00Z", "Team lunch")]));

    // Hidden: not synced any more; removed: everything gone, nothing asked of the server.
    let cal = f.view(id).await.calendars[0].id;
    db::pool::with_user_db(&f.pool, USER, move |c| update_calendar(c, id, cal, &CalendarChanges { visible: Some(false), ..Default::default() }))
        .await
        .unwrap();
    let before = fake.lock().unwrap().requests.len();
    f.sync(id).await.unwrap();
    assert!(
        fake.lock().unwrap().requests[before..].iter().all(|(m, p, _, _)| m == "PROPFIND" && p == "/calendars/alex/"),
        "only the listing"
    );
    assert!(db::pool::with_user_db(&f.pool, USER, move |c| delete(c, id)).await.unwrap());
    assert!(f.events().await.is_empty());
    let objects: i64 = db::pool::with_user_db(&f.pool, USER, |c| c.query_row("SELECT COUNT(*) FROM cal_objects", [], |r| r.get(0)).map_err(|e| e.to_string()))
        .await
        .unwrap();
    assert_eq!(objects, 0);
}

#[tokio::test]
async fn a_truncated_sync_collection_is_continued() {
    let mut fake = standard(Mode::Basic, true);
    fake.page = Some(1);
    let (base, fake) = serve(fake).await;
    let f = fixture();
    let id = f.add(&format!("{base}/dav/"), PASSWORD).await.unwrap();
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await.len(), 6);
    let reports = fake.lock().unwrap().requests.iter().filter(|(m, _, _, a)| m == "REPORT" && *a).count();
    assert!(reports >= 3, "two sync rounds and a multiget: {reports}");
}

#[tokio::test]
async fn without_sync_collection_ctag_and_etags_are_compared() {
    let (base, fake) = serve(standard(Mode::Basic, false)).await;
    let f = fixture();
    let id = f.add(&base, PASSWORD).await.unwrap();
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await.len(), 6);
    let listings = |s: &Fake| s.requests.iter().filter(|(m, p, d, a)| m == "PROPFIND" && p == "/calendars/alex/work/" && d == "1" && *a).count();
    assert_eq!(listings(&fake.lock().unwrap()), 1);

    // Same ctag: the calendar is not listed again.
    f.sync(id).await.unwrap();
    assert_eq!(listings(&fake.lock().unwrap()), 1);

    // Changed: listed, and only the changed body fetched; the deleted one gone.
    {
        let mut s = fake.lock().unwrap();
        s.put("work", "lunch%40example.com.ics", &single("lunch@example.com", "20270304T120000Z", "Lunch moved"));
        s.delete("work", "standup.ics");
        s.multiget.clear();
    }
    f.sync(id).await.unwrap();
    assert_eq!(listings(&fake.lock().unwrap()), 2);
    assert_eq!(fake.lock().unwrap().multiget, ["lunch%40example.com.ics"]);
    assert_eq!(f.events().await, pairs(&[("2027-03-04T12:00:00Z", "Lunch moved")]));
}

#[tokio::test]
async fn a_refused_first_sync_report_falls_back_to_etags() {
    let mut fake = standard(Mode::Basic, true);
    fake.sync_broken = true;
    let (base, _fake) = serve(fake).await;
    let f = fixture();
    let id = f.add(&base, PASSWORD).await.unwrap();
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await.len(), 6);
}

#[tokio::test]
async fn digest_is_used_when_asked_and_a_refused_password_stops_the_account() {
    let (base, fake) = serve(standard(Mode::Digest, true)).await;
    let f = fixture();
    assert_eq!(f.add(&base, "wrong").await.unwrap_err(), AddError::Discovery(FetchFail::new(codes::AUTH)));
    let id = f.add(&base, PASSWORD).await.unwrap();
    assert_eq!(f.column("SELECT auth_scheme FROM cal_sources WHERE id = ?1", id).await.as_deref(), Some("digest"));
    f.sync(id).await.unwrap();
    assert_eq!(f.events().await.len(), 6);

    // The password is changed on the server: stopped until a new one is entered.
    fake.lock().unwrap().pass = "rotated".into();
    assert!(f.sync(id).await.is_err());
    let v = f.view(id).await;
    assert_eq!((v.status.as_str(), v.error.as_deref()), ("needs_auth", Some(codes::AUTH)));
    assert!(v.next_sync_at > now() + 365 * 24 * 3600);
    assert_eq!(f.events().await.len(), 6, "the last copy stays");
    // Changing other settings does not start it again.
    db::pool::with_user_db(&f.pool, USER, move |c| update(c, id, &AccountChanges { refresh_minutes: Some(30), ..Default::default() })).await.unwrap();
    assert!(f.view(id).await.next_sync_at > now() + 365 * 24 * 3600);

    let sealed = f.svc.seal_password(USER, id, "rotated");
    db::pool::with_user_db(&f.pool, USER, move |c| set_credentials(c, id, LOGIN, &sealed)).await.unwrap();
    assert_eq!(f.view(id).await.next_sync_at, 0);
    f.sync(id).await.unwrap();
    assert_eq!(f.view(id).await.status, "ok");
}

#[tokio::test]
async fn credentials_never_reach_another_origin() {
    let (other, other_fake) = serve(standard(Mode::Basic, true)).await;
    let f = fixture();

    // /.well-known/caldav points at another server: refused, nothing sent there.
    let mut fake = standard(Mode::Basic, true);
    fake.well_known_to = Some(format!("{other}/dav/"));
    let (base, _a) = serve(fake).await;
    assert_eq!(f.add(&base, PASSWORD).await.unwrap_err(), AddError::Discovery(FetchFail::new(codes::CROSS_ORIGIN)));

    // A home set on another server: refused.
    let mut fake = standard(Mode::Basic, true);
    fake.home_href = Some(format!("{other}/calendars/alex/"));
    let (base, _b) = serve(fake).await;
    assert_eq!(f.add(&format!("{base}/dav/"), PASSWORD).await.unwrap_err(), AddError::Discovery(FetchFail::new(codes::CROSS_ORIGIN)));

    // A calendar listed on another server: left out.
    let mut fake = standard(Mode::Basic, true);
    fake.foreign_href = Some(format!("{other}/calendars/alex/work/"));
    let (base, _c) = serve(fake).await;
    let id = f.add(&format!("{base}/dav/"), PASSWORD).await.unwrap();
    assert_eq!(f.view(id).await.calendars.len(), 1);
    f.sync(id).await.unwrap();

    assert!(other_fake.lock().unwrap().requests.is_empty(), "the other server was never contacted");
}

#[tokio::test]
async fn hosts_outside_the_allowlist_are_refused_before_any_request() {
    let (base, fake) = serve(standard(Mode::Basic, true)).await;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_string_lossy().to_string();
    crate::auth::user_data::provision_user_data(&dir, USER).unwrap();
    let pool = Arc::new(db::pool::DbPoolManager::new(dir, 2, Duration::from_secs(600), 10));
    let svc = Arc::new(CalDavAccounts::new(CalendarHttp::new(PrivateHosts::default()).unwrap(), SecretBox::derive(&[5u8; 32], "x", false), pool));
    let input = AddInput { url: base, username: LOGIN.into(), password: PASSWORD.into(), name: None, preset: None, refresh_minutes: None };
    assert_eq!(svc.add(USER, input).await.unwrap_err(), AddError::Discovery(FetchFail::new(codes::REFUSED)));
    assert!(fake.lock().unwrap().requests.is_empty());
}

#[test]
fn credentials_are_checked() {
    assert!(check_credentials("alex@example.com", "pw").is_ok());
    assert_eq!(check_credentials(" ", "pw"), Err("username"));
    assert_eq!(check_credentials("alex", ""), Err("password"));
    assert_eq!(check_credentials("alex", "a\r\nb"), Err("password"));
    assert_eq!(check_refresh(Some(5)), Err("refresh_minutes"));
    assert!(check_refresh(Some(15)).is_ok());
}
