<div align="center">

# Rav

**Modern, fast, and secure open-source webmail client built with React + Rust.**

A feature-complete replacement for Roundcube that connects to any existing IMAP/SMTP mail server.\
Not a mail platform - just a clean, modern webmail UI.

[![CI](https://github.com/naust-mail/rav/actions/workflows/ci.yml/badge.svg)](https://github.com/naust-mail/rav/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/c0h1b4/oxi)](https://github.com/c0h1b4/oxi/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/naust-mail/rav)](https://github.com/naust-mail/rav/commits/main)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-blue)](https://ghcr.io/naust-mail/rav)

</div>

---

<p align="center">
  <img src="docs/screenshots/desktop-light.png" alt="Rav on the desktop: folders, message list and a message with an inline image" width="100%">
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

## About this fork

This is a fork of [naust-mail/rav](https://github.com/naust-mail/rav) (itself a fork of
[c0h1b4/oxi](https://github.com/c0h1b4/oxi)), used daily against a Dovecot server with a large
(100k+ message) archive. It combines fixes that were waiting upstream with new features.

**Included from others:** the bug fixes from [heraldb](https://github.com/heraldb/rav)'s deployment
branch (search index, sync, sessions, UI and ports of oxi fixes), and two security fixes from
[roniahmadi](https://github.com/roniahmadi/rav) (print XSS, draft path traversal).

**Added in this fork:**

*Server side*

- **Server-side Sieve as the source of truth** (`SIEVE_SCRIPT`): the filter editor reads and writes
  the Sieve script on the server over ManageSieve, so rules made in Roundcube, Thunderbird or by hand
  show up in Rav and survive. Unchanged rules keep their exact text (an untouched script round-trips
  byte for byte, CRLF included); Roundcube's `# rule:[name]` and `if false #` conventions are used;
  anything the editor cannot show is kept and edited as Sieve text. New "domain contains/is"
  conditions (`address :domain`). ManageSieve now uses STARTTLS.
- **"Always junk from this sender"**: after *Mark as Junk* the confirmation offers to block the
  sender. Blocked senders go into a "Spam senders" Sieve rule that is kept first in the script;
  *Not Junk* takes the sender out again.
- **Privacy image proxy** (`IMAGE_PROXY_ENABLED`): remote images load through the server, so senders
  never see the reader's IP, browser or cookies; tracking pixels are removed; images of new mail are
  prefetched on sync (like Apple Mail Privacy Protection), so opening a message reveals nothing.
  Remote stylesheets and web fonts (e.g. Google Fonts) are dropped, as Gmail does.
- **Web Push** (`PUSH_SUBJECT`): notifications for new mail also while Rav is closed, on the desktop
  and on phones. VAPID keys are generated on first start; payloads are encrypted for the browser
  (RFC 8291), so the push service only carries ciphertext. Pushes cover INBOX (after filtering) and
  the other folders picked under Settings → Notifications; a click opens the message. Spam and
  Trash never notify. Settings → Notifications can send a test notification now or in 1 or 5
  minutes, stamped with its send time, to see how long a sleeping phone takes to show it.
- **Mail is watched without an open window**: for users with push notifications or the vacation
  responder on, the server keeps IMAP IDLE and the sync running after the last Rav window closes, so
  notifications and out-of-office replies do not depend on a browser being open somewhere. The IMAP
  login of the last session is kept encrypted with a server key (`DATA_DIR/background.key`, one file
  per user) so this survives restarts; it is deleted on sign-out or after the session timeout without
  a client. Note that whoever has the whole data directory can decrypt it; `BACKGROUND_WATCH=false`
  turns this off.
- **Message list previews**: the first line of each message, taken when bodies are cached (quoted
  text and signatures left out), and filled in for already cached mail. HTML-only mail is now
  full-text indexed as well.
- **New mail in every folder at once**: when the server offers IMAP NOTIFY (RFC 5465, e.g. Dovecot),
  the IDLE connection also hears about new mail in all other folders, so mail that server-side filters
  file straight into a folder appears within seconds instead of at the next 30-second check. The deep
  indexer yields to waiting new mail.
- **Sessions survive restarts** (`SESSION_PERSIST`): stored encrypted with a key derived from the
  session cookie, which never touches the disk. Database migrations also run when a user's database
  is first opened, so a new one does not wait for the next login.
- **Pages are served `no-cache`** and hashed assets as immutable, and an open app notices a new
  deploy: it reloads in the background (not while a message is being written) or offers *Reload*.
- Server key files (`*.key` in `DATA_DIR`) are created readable by the owner only.

*In the app*

- **Installable app**: web app manifest, icons and a service worker, so Chrome and Android install
  Rav as an app with its own window. The unread count is shown in the tab title, on the favicon and,
  where the platform supports it, on the app icon; the window title names the open folder and the
  owner (the default identity's name).
- **Phone layout**: rows with letter avatars and three lines (sender, subject, preview); pull down to
  check the folder on the server; the folder tree as a drawer over the list; search behind a button
  in the top bar; a one-line reading header; 44 px touch targets; a tapped message is marked read at
  once. The bottom tab bar only appears when it has more than one tab. The reading header has a
  trash button (with *Undo*); the floating button writes mail in the mail view, creates an event in
  the calendar and is hidden in contacts and settings. The logo goes to the inbox.
- **Faster triage**: *Trash* and *Archive* move the message at once and *Undo* moves it back; read
  state and flags change in the list immediately. On the desktop, opening a folder shows its newest
  message, marked read after the same short dwell as one you pick.
- **Windows instead of dialogs** on the desktop: compose and the event view/form are movable,
  resizable windows that leave the rest of Rav usable (read another message while writing). Place
  and size are remembered; double-clicking the title bar maximizes. Recipient suggestions can reach
  past the bottom of the compose window.
- **Date format** (Settings → Display): the browser's format or ISO (`2026-12-03 14:00`), an account
  setting that all devices follow; every date and time in Rav uses it, including the event form.
- **The view is in the URL**: a reload keeps the open folder, message, search or settings tab, and the
  browser's Back/Forward move between views.
- **Recent searches**: the last ten searches (run with Enter or used to open a result) are kept on
  the server, so every device lists them under the search field. Arrow keys and Enter pick one; ×
  or Delete forgets one, and *Clear recent searches* forgets them all. Search results show a star
  that can be toggled, like the message list.
- **Saved images keep their names**: "Save image as" on an embedded (`cid:`) image offers the
  attachment's filename, and on a remote image the name from its original URL, instead of
  "download". Embedded images are served from the cached body for display; replies and forwards
  still carry them inline.
- **Images in messages**: large images (from the image button, paste or drag and drop) ask for a
  size (Small / Medium / Large / Original, with the real file sizes) and are shrunk in the browser,
  which also drops location and camera data; the choice can be remembered. A selected image gets
  25 / 50 / 100 % width buttons. Pasted images are sent as inline attachments, not data URIs.
- **Conversations as a tree**: the thread shows replies under what they answer, including your own
  replies from Sent (marked *You*); it stays open while you move between its messages.
- **Settings → Account** holds the account list, *Add account* and *Sign out* (the keyboard shortcuts
  are under Display);
  the account switcher only appears with more than one account, and the side rail is reduced to the
  views, theme and Settings.

*Calendars*

- **Meeting invitations**: an invitation (`text/calendar`, iMIP) shows as a card above the message with
  *Accept / Maybe / Decline*; the answer goes to the organizer as a `METHOD:REPLY` from the invited
  identity, so Google Calendar, Outlook and Apple Calendar record it.
  Google Calendar's own Yes/No/Maybe buttons inside such a mail (which only lead to Google) are hidden.
- **Google calendars** (`GOOGLE_*`): connect one or more Google accounts under Settings → Calendars and
  pick which calendars to show. Events are synced incrementally (sync tokens, recurring events
  expanded) and shown next to Rav's own; a meeting seen through two accounts is shown once. New
  events can be created in any writable Google calendar, and Google events edited or deleted (guests
  get Google's invitations). The event detail shows how to join (Meet, phone numbers with PIN), the
  guests and their answers, attachments, links to Google Calendar and to the invitation mail, and
  *Yes / Maybe / No* for your own answer. Refresh tokens are stored encrypted. Rav only calls
  Google, so it needs no public address.
- **Reminders as push notifications**: Google events' popup reminders (or the calendar's default)
  arrive as notifications with a calendar icon, also while Rav is open; declined meetings and all-day
  events are skipped. Google calendars are kept in sync every ten minutes for this.
- **Calendar view**: the week can start on Monday, ISO week numbers can be shown, and event colours
  are tinted for readable titles. The chosen view (month/week/day) is remembered per device;
  double-clicking an event opens it for editing; on phones the month fits the screen (two events per
  day plus "+N more").

  Google requires each installation to have its own OAuth client: in Google Cloud Console create a
  project, enable the *Google Calendar API*, configure the OAuth consent screen (External, scope
  `.../auth/calendar`) and **publish** it (unpublished apps lose access after 7 days; an unverified
  app shows a warning on consent, which is fine for your own server), then create an OAuth client of
  type *Web application* with the redirect URI above. Google Workspace accounts may need the admin to
  trust the client under Security → API controls.

*Fixes*

- Indexing fetched bodies with `BODY[]` and so marked every indexed message read on the server; it
  uses `BODY.PEEK[]` now.
- The deep indexer cached raw attachment data (gigabytes on a large archive) and left `cid:` images
  unresolved, so inline images and the attachment list were missing; it now caches what opening a
  message does, and such cache rows are refetched.
- Images shown in the body are not listed again as attachments, and embedded images no longer count
  towards the length at which a message is clipped.
- Opening a message in a long thread took seconds on a large cache: the thread lookup scanned
  `references_header` with `LIKE '%id%'` once per message id; it now uses the indexed `thread_id`.
- The folder list recounted unread mail and built thread previews for every folder on each request
  (about 2 s on a 127k-message cache); previews are only sent on the first load and the counts use an
  index.
- Adaptive dark-mode emails took the first background in their dark CSS for the whole message (a
  Google Calendar invitation turned light blue); only page or wrapper rules count now.
- **Security** (from a code review): mail HTML shown in the app itself (the reply quote, the
  signature preview) is sanitized with DOMPurify, and recipient suggestions are escaped; both let a
  crafted mail or sender name run script in Rav. The WebSocket requires the account's HttpOnly
  session cookie. ManageSieve refuses to log in without STARTTLS when `TLS_ENABLED`. Connecting a
  Google account is bound to the browser that started it. With the image proxy on, the mail view
  loads no remote image directly.
- Saving a draft wrote the new copy only after deleting the old one, so a failed save lost the
  draft while showing "saved".
- Signing out removes that browser's push subscription; signing out on one device no longer stops
  the background watch for the others; a stored login the server rejects is dropped instead of
  retried every minute (fail2ban).
- Search index writes no longer get lost when two happen at once; bodies that cannot be fetched
  are skipped after three tries; the indexer only yields to real new mail. Server search keeps
  partial hits and pauses itself on servers without full-text indexes.
- Junk and trash folders are recognised by their special-use flags and by name in several
  languages (`INBOX.Junk`, `Junk E-mail`, `Papperskorg`), in one place.
- `LINK_PROXY_ENABLED` works (links pointed at a route that did not exist), and Rav works under a
  `BASE_PATH` (service worker, manifest and icons assumed `/`).
- A reply or forward started with `<p><br></p>`, which the editor kept as a hard break: two empty
  lines above the signature, and the reply was sent as `<p>text<br></p>`. It starts with one empty
  paragraph now.
- Drafts: reopening a draft right after closing shows the latest edit, the Drafts list updates at
  once and opens the new copy, and images removed from the text are not sent as attachments.
  *Discard* removes every copy of the draft on the server (found by its Message-ID), also when the
  stored UID was lost, and saving clears old copies left behind.
- Full-text indexing no longer stalls behind trash/spam and runs on a time budget (hours instead of
  days for a large archive).
- New mail in folders other than the open one shows up in its list; a reload no longer flashes
  "No messages" or a load error.
- vCard import of grouped properties (`ITEM1.EMAIL`, as written by Thunderbird and Apple Contacts);
  non-ASCII folder names (IMAP modified UTF-7) shown decoded; Message-ID in the sender's domain;
  dark native controls and thin scrollbars; collapsed folders are remembered.

| Variable | Default | Description |
|---|---|---|
| `SIEVE_SCRIPT` | none | Edit this server-side script as the filter rules (a name, or `active`). Needs `SIEVE_HOST`. Without it, rules stay in SQLite as upstream. |
| `IMAGE_PROXY_ENABLED` | `false` | Load remote images through the privacy proxy and drop tracking pixels. |
| `IMAGE_PREFETCH_DAYS` | `14` | Prefetch images of messages newer than this when they are synced. |
| `SESSION_PERSIST` | `false` | Keep sessions across restarts (encrypted under `DATA_DIR/sessions`). |
| `BACKGROUND_WATCH` | `true` | Watch mail for push and the vacation responder while no Rav window is open. Keeps the IMAP login encrypted under `DATA_DIR`; `false` never stores it. |
| `PUSH_SUBJECT` | project URL | Contact sent to push services with each push (a `mailto:` or `https:` URL). |
| `GOOGLE_CLIENT_ID` | none | OAuth client for Google calendars (all three `GOOGLE_*` must be set). |
| `GOOGLE_CLIENT_SECRET` | none | Its secret. |
| `GOOGLE_REDIRECT_URI` | none | `https://<your host>/api/calendar/google/callback`; must be an authorized redirect URI of the client. |

There is no published image for this fork yet; build it with `docker build -t rav .`.

<!-- Add a screenshot here: ![Rav screenshot](assets/screenshot.png) -->

## Features

- **Mail** - Compose, reply, forward, and organize with a rich text editor (Tiptap), tags, folders, saved searches, and multiple send-as identities
- **Contacts and calendar** - Address book with contact groups, iCal event parsing
- **Full-text search** - Instant local search powered by Tantivy
- **Real-time sync** - WebSocket-driven live mailbox updates
- **Security** - PGP (sign/encrypt/verify/decrypt), passkey + TOTP login, IMAP credential auth, session timeouts, rate limiting, HMAC-signed safe link rewriting
- **Automation** - Sieve filters (local and ManageSieve), out-of-office autoresponder, optional rspamd spam/ham training
- **Fast and self-hosted** - Rust backend with per-user SQLite caching, single Docker image, static frontend served from the same binary
- **Stickers** (optional) - Mood-based reaction stickers, enabled via the `stickers` build feature

## Comparison to alternatives

Rav fills a gap - a modern webmail UI without the baggage of a full mail platform.

|                        | Rav             | Roundcube | SOGo        | Mailcow      |
|------------------------|-----------------|-----------|-------------|--------------|
| Backend language       | Rust            | PHP       | Objective-C | PHP / Python |
| Frontend framework     | React / Next.js | jQuery    | Angular     | Vue.js       |
| Modern UI              | Yes             | No        | No          | No           |
| Memory-safe backend    | Yes             | No        | No          | No           |
| Full-text search       | Yes             | No        | Yes         | Yes          |
| No bundled mail server | Yes             | Yes       | Yes         | No           |
| WebSocket live sync    | Yes             | No        | No          | No           |
| Single Docker image    | Yes             | Yes       | No          | No           |
| PGP encryption         | Yes             | Plugin    | No          | No           |
| Passkey / TOTP login   | Yes             | No        | No          | No           |


## Tech Stack

| Layer        | Technology                                                               |
|--------------|--------------------------------------------------------------------------|
| **Frontend** | Next.js 16, React 19, Tailwind CSS 4, Shadcn/ui, Zustand, TanStack Query |
| **Backend**  | Rust, Axum, Tokio, async-imap, Lettre (SMTP)                             |
| **Search**   | Tantivy (Rust-native full-text search)                                   |
| **Database** | SQLite per user (local cache via rusqlite + Refinery migrations)         |
| **Editor**   | Tiptap (rich text compose)                                               |
| **Deploy**   | Docker (GHCR), single binary serves frontend + API                       |

## Quick Start

### Docker (recommended)

The image `ghcr.io/henrikekblad/rav` is built from this fork on every push (`latest`, plus a
`sha-<commit>` tag for each build). You need an IMAP/SMTP server; people sign in with their own
mail login.

```bash
curl -O https://raw.githubusercontent.com/henrikekblad/rav/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/henrikekblad/rav/main/.env.example
# edit .env: at least IMAP_HOST and SMTP_HOST
docker compose up -d
```

Rav now answers on `http://127.0.0.1:3001`. To try it quickly without a proxy:

```bash
docker run -d --name rav -p 3001:3001 \
  -e IMAP_HOST=mail.example.com -e SMTP_HOST=mail.example.com \
  -v rav-data:/data ghcr.io/henrikekblad/rav:latest
```

Behind HTTPS, set `ENVIRONMENT=production` (as `.env.example` does): session cookies are then
marked `Secure` and cross-origin requests are refused. Over plain HTTP the browser would drop
those cookies, so the default (`development`) is what makes the quick test above work.

**For everyday use, put it behind HTTPS.** The installable app, push notifications and passkeys
only work on a secure origin. [docs/reverse-proxy.md](docs/reverse-proxy.md) has ready
configurations for Caddy, Traefik and nginx.

**What your mail server adds:** instant new mail in all folders (IMAP NOTIFY), search inside
attachments (Dovecot FTS + Tika) and server-side filters (ManageSieve).
[docs/mail-server.md](docs/mail-server.md) lists them with Dovecot settings.

**Updating:** `docker compose pull && docker compose up -d`. Database migrations run on start,
and with `SESSION_PERSIST=true` nobody is signed out.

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
| `BASE_PATH`      | none      | Base path prefix for a reverse proxy (e.g. `/rav`) |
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
| `PASSWORD_CHANGE_TIMEOUT_SECS` | `10`        | Seconds the password helper may run before it is killed                       |
| `RUST_LOG`                   | `info`        | Log level filter                                                               |

</details>

### Password changes

IMAP has no command to change a password, so Rav delegates it to a helper
program that knows where your mail server keeps its credentials. Set
`PASSWORD_CHANGE_COMMAND` to its path to let users change their password
under Settings → Security. Rav first checks the current password over IMAP,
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
is an example helper for Dovecot with a MySQL/MariaDB passdb.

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

## Roadmap

Rav is under active development. Core email functionality (read, compose, search, contacts, calendar), PGP, passkey/TOTP login, and Sieve filters are implemented. Coming next:

- Attachment previews
- Keyboard shortcuts
- Theme customization
- Multi-account support

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/my-feature`)
3. Commit your changes
4. Open a pull request against `main`

## License

[MIT](LICENSE)

