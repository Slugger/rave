<div align="center">

# Rave

**A fast, modern webmail for your own IMAP server.**

Search like Gmail, push notifications on every device, Google calendar sync and server-side
filters, in one small Rust + React container. Not a mail platform: it connects to the mail server
you already have.

[![CI](https://github.com/henrikekblad/rave/actions/workflows/ci.yml/badge.svg)](https://github.com/henrikekblad/rave/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/docker-ghcr.io%2Fhenrikekblad%2Frave-blue)](https://github.com/henrikekblad/rave/pkgs/container/rave)

</div>

---

<p align="center">
  <img src="docs/screenshots/desktop-light.png" alt="Rave on the desktop: folders, message list and a message with an inline image" width="100%">
</p>
<p align="center">
  <img src="docs/screenshots/phone-list.png" alt="Message list on a phone" width="24%">
  <img src="docs/screenshots/phone-message.png" alt="Reading a message on a phone" width="24%">
  <img src="docs/screenshots/phone-list-dark.png" alt="Dark theme on a phone" width="24%">
</p>
<p align="center">
  <img src="docs/screenshots/desktop-compose.png" alt="Replying in a movable compose window" width="49%">
  <img src="docs/screenshots/desktop-calendar.png" alt="Calendar month view in the dark theme" width="49%">
</p>

<sub>Screenshots use a demo mailbox with made-up people and mail.</sub>

## Features

**Search that feels like Gmail's.** Results appear as you type, from Rave's own full-text index
(Tantivy) of every message, including words inside PDF, Office and OpenDocument attachments when
an Apache Tika server is set up ([docs/attachment-search.md](docs/attachment-search.md)); a result
says which attachment matched. Until Rave's index covers the mailbox, the mail server's index
(Dovecot FTS) fills in what Rave has not fetched yet. Operators such as
`from:`, `to:`, `subject:`, `has:attachment`, `filename:`, `has:invite`, `is:starred`, `after:`/`before:` and `-` to exclude.
Save a search and it sits in the folder list like a folder; saved and recent searches follow you
to every device.

**Push, everywhere.** New mail arrives within a second (IMAP IDLE and NOTIFY for all folders) and
as a notification on the desktop and phone, also when no Rave window is open. Install it as an
app on Android, Windows, macOS or Linux; on Linux [`rave-badge`](contrib/linux-badge) puts the
unread count on its icon, with an app token that can read nothing but that count
([badge API](#badge-api)).

**Calendar with Google sync.** Your Google calendars next to Rave's own, editable both ways,
with reminders as push notifications. Meeting invitations get an Accept / Maybe / Decline card
that answers the organizer properly.

**Filters that live on the server.** The filter editor edits your Sieve script directly, so rules
from Roundcube or Thunderbird are the same rules, they run when Rave is closed, and the vacation
responder is just another rule. *Mark as junk* can block the sender for good.

**Private by default.** Remote images load through Rave, so senders never see your IP or browser;
tracking pixels are dropped. In-browser PGP, passkey and TOTP login.

**Built for both screens.** A three-pane desktop with movable compose windows, and a phone layout
with pull-to-refresh, swipe actions, large touch targets and a dark theme. Conversations as a tree,
tags, stars, undo for trash and archive, keyboard shortcuts, several accounts side by side
(each with its own identities and signatures).

**Light to run.** One Docker image: a Rust server with a per-user SQLite cache in front of any
IMAP/SMTP server. No database server, no mail server bundled.

More detail: [changelog](CHANGELOG.md) · [what Rave adds to Rav](docs/changes.md) · [mail server features](docs/mail-server.md)
· [reverse proxy](docs/reverse-proxy.md) · [Google calendars](docs/google-calendar.md)
· [roadmap](ROADMAP.md)

## Quick Start

### Docker (recommended)

The image `ghcr.io/henrikekblad/rave` is built from this fork on every push (`latest`, plus a
`sha-<commit>` tag for each build); releases also get version tags such as `0.3.0`. You need an IMAP/SMTP server; people sign in with their own
mail login.

```bash
curl -O https://raw.githubusercontent.com/henrikekblad/rave/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/henrikekblad/rave/main/.env.example
# edit .env: at least IMAP_HOST and SMTP_HOST
docker compose up -d
```

Rave now answers on `http://127.0.0.1:3001`. To try it quickly without a proxy:

```bash
docker run -d --name rav -p 3001:3001 \
  -e IMAP_HOST=mail.example.com -e SMTP_HOST=mail.example.com \
  -v rav-data:/data ghcr.io/henrikekblad/rave:latest
```

Behind HTTPS, set `ENVIRONMENT=production` (as `.env.example` does): session cookies are then
marked `Secure` and cross-origin requests are refused. Over plain HTTP the browser would drop
those cookies, so the default (`development`) is what makes the quick test above work.

**For everyday use, put it behind HTTPS.** The installable app, push notifications and passkeys
only work on a secure origin. [docs/reverse-proxy.md](docs/reverse-proxy.md) has ready
configurations for Caddy, Traefik and nginx.

**What your mail server adds:** instant new mail in all folders (IMAP NOTIFY), search of mail Rave
has not indexed yet (Dovecot FTS; optional once Rave reads attachments through Tika itself) and
server-side filters (ManageSieve).
[docs/mail-server.md](docs/mail-server.md) lists them with Dovecot settings.

**Updating:** `docker compose pull && docker compose up -d`. Database migrations run on start,
and with `SESSION_PERSIST=true` nobody is signed out.

### Self-host the full stack

No mail server yet? [deploy/stack](deploy/stack/README.md) is a ready-made Docker Compose
bundle: Rave, a preconfigured Dovecot 2.4 as the mailbox store (IMAP, LMTP, Sieve) and Apache
Tika for attachment search, with a `rave-stack` script for users and backups. Rave fetches
mail from your Gmail, Outlook.com and work accounts into it and sends through each account's
own SMTP server, so there is no MX and no SMTP server to run: a self-hosted replacement for
Gmail's *Check mail from other accounts* and *Send mail as*, which Google removes in January 2027.

### Local Development

```bash
# Frontend
cd frontend && bun install && bun run build

# Backend
cd backend && cargo build --release

# Run (serves frontend + API on port 3001)
STATIC_DIR=../frontend/out IMAP_HOST=mail.example.com SMTP_HOST=mail.example.com \
  ./target/release/rav-email-server
```

## Configuration

All configuration is via environment variables. The essentials:

| Variable        | Default    | Description                           |
|------------------|-----------|----------------------------------------|
| `IMAP_HOST`      | none      | IMAP server hostname (**required**)    |
| `SMTP_HOST`      | none      | SMTP server hostname (**required**)    |
| `DATA_DIR`       | `/data`   | Persistent data storage directory      |
| `BASE_PATH`      | none      | Base path prefix for a reverse proxy (e.g. `/webmail`) |
| `PGP_ENABLED`    | `true`    | In-browser PGP sign/encrypt/verify/decrypt |
| `WEBAUTHN_RP_ID` | none      | WebAuthn relying party ID; required for passkey login |

<details>
<summary>Advanced configuration</summary>

| Variable                    | Default       | Description                                                                   |
|------------------------------|---------------|--------------------------------------------------------------------------------|
| `HOST`                       | `0.0.0.0`     | HTTP server bind address                                                       |
| `PORT`                       | `3001`        | HTTP server port                                                               |
| `IMAP_PORT`                  | `993`         | IMAP server port                                                               |
| `IMAP_CONNECT_HOST`          | `IMAP_HOST`   | TCP address for IMAP connections; set to `127.0.0.1` on hosts with hairpin NAT |
| `SMTP_PORT`                  | `587`         | SMTP server port                                                               |
| `SMTP_CONNECT_HOST`          | `SMTP_HOST`   | TCP address for SMTP connections, same rationale as `IMAP_CONNECT_HOST`        |
| `TLS_ENABLED`                | `true`        | Enable TLS for mail connections                                                |
| `TLS_CA_CERT_PATH`           | none          | PEM certificate to trust in-process, for self-signed mail server certs         |
| `ALLOW_CUSTOM_MAIL_SERVERS`  | `true`        | If `false`, users cannot override `IMAP_HOST`/`SMTP_HOST` from the UI          |
| `SESSION_TIMEOUT_HOURS`      | `24`          | Session expiry in hours                                                        |
| `STATIC_DIR`                 | `./static`    | Frontend static files directory                                                |
| `ENVIRONMENT`                | `development` | Runtime environment                                                            |
| `WEBAUTHN_RP_ORIGIN`         | none          | WebAuthn relying party origin (e.g. `https://box.example.com`); must match exactly |
| `SIEVE_HOST`                 | none          | ManageSieve server hostname; when set, filters are also pushed as Sieve scripts |
| `SIEVE_PORT`                 | `4190`        | ManageSieve server port                                                        |
| `RSPAMD_URL`                 | none          | Base URL for rspamd's HTTP API; enables spam/ham training when set             |
| `LINK_PROXY_ENABLED`         | `false`       | Rewrite links in rendered emails through an HMAC-signed proxy                  |
| `TRUSTED_PROXIES`            | none          | Comma-separated CIDRs whose forwarded-IP headers are trusted for rate limiting |
| `PASSWORD_CHANGE_COMMAND`    | none          | Helper program that changes mailbox passwords; enables Settings → Security → Password |
| `PASSWORD_MIN_LENGTH`        | `8`           | Minimum length of a new password                                              |
| `PASSWORD_CHANGE_TIMEOUT_SECS` | `10`        | Seconds the password helper (and the user directory helper) may run before it is killed |
| `USER_DIRECTORY_COMMAND`     | none          | User directory helper (list, add, reset, disable, enable users); enables Settings → Administration → Users for `RAVE_ADMINS`. Also changes passwords when `PASSWORD_CHANGE_COMMAND` is unset |
| `RAVE_ADMINS`                | none          | Administrators: logins, comma-separated (case does not matter). Only settable here, never from the web |
| `RAVE_ADMIN_REQUIRE_2FA`     | `true`        | Administrators need two-step verification (an authenticator app or a passkey) before any admin route answers them (403 `ADMIN_2FA_REQUIRED`, also for re-authentication). Operators who reach Rave only on a private network may set it to `false`: then it is only recommended |
| `LOGIN_CASE`                 | `exact`       | How a login names the person for Rave's own data (data directory, server database, sessions). `exact`: as typed, so `Anna@` and `anna@` get two separate data directories. `lower`: in lower case, so they are one person; an older directory made under the login as typed is moved at that person's next sign-in. The login sent to the mail server is always the one typed. Use `lower` only when the mail server compares logins without case (e.g. Dovecot with `auth_username_format = %{user \| lower}`); where logins are case-sensitive, two different people would share one data directory. Any other value stops Rave at start |
| `RUST_LOG`                   | `info`        | Log level filter                                                               |

| `SIEVE_SCRIPT` | none | Edit this server-side script as the filter rules (a name, or `active`). Needs `SIEVE_HOST`. Without it, rules stay in SQLite as upstream. |
| `IMAGE_PROXY_ENABLED` | `false` | Load remote images through the privacy proxy and drop tracking pixels. |
| `CSP_ENABLED` | `true` | Send a Content-Security-Policy with the app's pages: scripts only from this server plus the inline scripts hashed into `csp-hashes.json` by the frontend build (`bun run build`); without that file no policy is sent. `false` turns it off. |
| `IMAGE_PREFETCH_DAYS` | `14` | Prefetch images of messages newer than this when they are synced. |
| `SESSION_PERSIST` | `false` | Keep sessions across restarts (encrypted under `DATA_DIR/sessions`). |
| `BACKGROUND_WATCH` | `true` | Watch mail for push and the vacation responder while no Rave window is open. Keeps the IMAP login encrypted under `DATA_DIR`; `false` never stores it. |
| `PUSH_SUBJECT` | project URL | Contact sent to push services with each push (a `mailto:` or `https:` URL). |
| `GOOGLE_CLIENT_ID` | none | OAuth client for Google calendars (all three `GOOGLE_*` must be set). |
| `GOOGLE_CLIENT_SECRET` | none | Its secret. |
| `GOOGLE_REDIRECT_URI` | none | `https://<your host>/api/calendar/google/callback` (see [docs/google-calendar.md](docs/google-calendar.md)). Also used for *Sign in with Google* on connected accounts (one sign-in for mail and calendar). |
| `FETCH_ACCOUNTS_ENABLED` | `true` | Settings → My account → Connected accounts: fetch mail from other IMAP accounts (see [docs/other-accounts.md](docs/other-accounts.md)). `false` turns it off. |
| `FETCH_ALLOWED_PORTS` | `993,143` | IMAP ports other accounts may use. |
| `FETCH_ALLOW_PRIVATE_HOSTS` | `false` | Allow other accounts and identity SMTP servers on private/loopback addresses. |
| `FETCH_ALLOW_PLAIN_IMAP` | `false` | Testing only: allow unencrypted IMAP for other accounts. |
| `FETCH_MAX_MESSAGE_MB` | `50` | Larger messages are not fetched; they stay at the source and are listed as not delivered. |
| `FETCH_MAX_ACCOUNTS` | `10` | Most other accounts per user. |
| `FETCH_MAX_PARALLEL_DOWNLOADS` | `4` | Message bodies fetched at once, server-wide (each may take up to `FETCH_MAX_MESSAGE_MB` of memory). |
| `LMTP_HOST` | none | Deliver fetched mail over LMTP (Dovecot runs Sieve, quota, dedup); without it, IMAP APPEND. |
| `LMTP_PORT` | `24` | LMTP port. |
| `LMTP_RECIPIENT` | `{login}` | LMTP recipient template: `{login}` or `{local}` (before the @), e.g. `{local}@example.com`. |
| `IDENTITY_SMTP_ENABLED` | `true` | Settings → My account: *Send* on a connected account, *Send through* on an address: send an identity's mail through a connected account or another SMTP server. |
| `MICROSOFT_CLIENT_ID` | none | Azure app for *Sign in with Microsoft* (Outlook.com/Hotmail need it); all three must be set. |
| `MICROSOFT_CLIENT_SECRET` | none | Its secret. |
| `MICROSOFT_REDIRECT_URI` | none | `https://<your host>/api/fetch-accounts/oauth/microsoft/callback`. |
| `MICROSOFT_TENANT` | `common` | `common`, `consumers`, `organizations` or a tenant id. |
| `TIKA_URL` | none | Apache Tika server (e.g. `http://tika:9998`) for searching inside attachments (see [docs/attachment-search.md](docs/attachment-search.md)). Unset: only attachment names are indexed. |
| `TIKA_MAX_BYTES` | `20971520` | Largest attachment (decoded bytes, 20 MB) sent to Tika. |
| `TIKA_TIMEOUT_SECS` | `30` | Seconds Tika may take for one attachment. |
| `TIKA_CONTENT_TYPES` | PDF, Office, OpenDocument, RTF, text, CSV, HTML, e-mail | Comma-separated content types sent to Tika (`type/prefix*` for a prefix). |
| `SERVER_SEARCH` | `auto` | Ask the IMAP server's search (Dovecot FTS) too: `auto` until Rave's index covers the mailbox (bodies, and attachments with `TIKA_URL`), `always`, or `off`. |
| `BODY_CACHE_DAYS` | `30` | Keep message bodies of mail at most this many days old in the database; older ones are dropped once indexed and fetched from IMAP when opened (see [docs/body-cache.md](docs/body-cache.md)). `all` keeps every body. |
| `BODY_CACHE_RECENT_OPEN_DAYS` | `14` | Also keep the bodies of mail opened in the last this many days. |
| `BODY_CACHE_VACUUM_HOURS` | `2-5` | Hours (server local time) in which the one-time `VACUUM` that gives the space of dropped bodies back to the disk may run. |

</details>

### Password changes

IMAP has no command to change a password, so Rave delegates it to a helper
program that knows where your mail server keeps its credentials. Set
`PASSWORD_CHANGE_COMMAND` to its path (arguments may follow, separated by
spaces; there is no shell) to let users change their password under
Settings → Security. Rave first checks the current password over IMAP,
then runs the helper with `{"username": "...", "new_password": "..."}` as
JSON on stdin (never in argv or the environment). Exit status `0` means
changed, `1` new password rejected, `2` unknown user, anything else failure.
The helper runs with an empty environment apart from `PATH` and systemd's
`CREDENTIALS_DIRECTORY`, so database secrets can be supplied with
`LoadCredential=`.

After a change, the user's other sessions are signed out and their passkeys,
which wrap the old password, are removed. Accounts on custom mail servers
cannot change their password.

[`contrib/password-helpers/dovecot-sql`](contrib/password-helpers/dovecot-sql)
is an example helper for Dovecot with a MySQL/MariaDB passdb. For a Dovecot
passwd-file, Rave has one built in: `PASSWORD_CHANGE_COMMAND="/path/to/rav-email-server
user-directory passwd-file /etc/dovecot/passwd"` (ARGON2ID hashes in Dovecot's
format, the same `<file>.lock` flock as [`deploy/stack/rave-stack`](deploy/stack/rave-stack);
Rave must be allowed to write the file and its directory). The stack is set up
this way ([deploy/stack/README.md](deploy/stack/README.md#users)).

### Administrators

With `USER_DIRECTORY_COMMAND` set (same contract as above, with an `op` in the
request: `list` prints `{"users":[{"username","disabled"}]}` on stdout, `add`,
`set_password`, `disable`, `enable`; exit `4` when `add` finds the login
taken), the logins in `RAVE_ADMINS` get Settings → Administration → Users:
the users with their Rave data size, last sign-in and two-step status; *Add
user* and *Reset password* with a generated one-time password shown once (the
user must choose their own at the next sign-in, and is signed out
everywhere on a reset); *Disable* and *Enable*; and a log of every action.
Every admin call checks `RAVE_ADMINS` again and wants the administrator's
password (and two-step code) re-entered within the last ten minutes. With
`RAVE_ADMIN_REQUIRE_2FA` (the default) an administrator without two-step
verification (TOTP or a passkey) is refused every admin call, re-authentication
included, and the Users tab points them to Settings → My account → Security.
Administrators cannot reset or disable themselves or each other in the web.
A disabled user stays disabled across restarts (Rave's own record in
`DATA_DIR/server.sqlite`), even if the mail server would let them in.

## Badge API

A user can make **app tokens** under My account → Security → App tokens: narrow tokens
(`rave_<id>_<secret>`) for programs of their own that can only read the unread count, so those
programs need no mail password. The token is shown once; Rave keeps only its SHA-256. With
`Authorization: Bearer <token>` (no cookies or session):

| Endpoint | Answer |
|---|---|
| `GET /api/badge` | `{"unread": 3}` |
| `GET /api/badge/stream` | Server-Sent Events: `event: unread` / `data: {"unread": 3}` on connect and on every change, a `:` keep-alive every 30 s |

The count is the one in Rave's tab title: unread mail in subscribed folders, except junk and
trash. A wrong or revoked token gets 401, too many failures from one address 429. Tokens are
revoked by the user, or when an administrator disables the user, resets their password or deletes
their data. While a client asks, Rave keeps the mailbox synced in the background (as for push
notifications; not with `BACKGROUND_WATCH=false`), so the count is fresh without a Rave window. Example: the Linux badge script in
[`contrib/linux-badge`](contrib/linux-badge).

```bash
curl -H "Authorization: Bearer $TOKEN" https://mail.example.com/api/badge
curl -N -H "Authorization: Bearer $TOKEN" https://mail.example.com/api/badge/stream
```

## Tech Stack

| Layer        | Technology                                                               |
|--------------|--------------------------------------------------------------------------|
| **Frontend** | Next.js 16, React 19, Tailwind CSS 4, Shadcn/ui, Zustand, TanStack Query |
| **Backend**  | Rust, Axum, Tokio, async-imap, Lettre (SMTP)                             |
| **Search**   | Tantivy (Rust-native full-text search)                                   |
| **Database** | SQLite per user (local cache via rusqlite + Refinery migrations)         |
| **Editor**   | Tiptap (rich text compose)                                               |
| **Deploy**   | Docker (GHCR), single binary serves frontend + API                       |

## Architecture

```mermaid
graph LR
    Browser["Browser\n(Next.js)"] -->|HTTP / WS| Backend["Rust Backend\n(Axum)"]
    Backend -->|IMAP| IMAP["IMAP Server"]
    Backend -->|SMTP| SMTP["SMTP Server"]
    Backend --- SQLite["SQLite\n(cache)"]
    Backend --- Tantivy["Tantivy\n(search)"]
```

## Development

```bash
# Run frontend dev server (hot reload)
cd frontend && bun run dev

# Run backend
cd backend && cargo run

# Run tests
cd frontend && bunx vitest run
cd backend && cargo test

# Lint
cd frontend && bun run lint
cd backend && cargo clippy -- -D warnings
```

## Background

Rave started as a fork of [Rav](https://github.com/naust-mail/rav) (itself a fork of
[oxi](https://github.com/c0h1b4/oxi)) and is used daily against a Dovecot server with a 100k+
message archive. The name is short for *Rav Extension*; [docs/changes.md](docs/changes.md) lists
what it adds.

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/my-feature`)
3. Commit your changes
4. Open a pull request against `main`

## License

[MIT](LICENSE)

