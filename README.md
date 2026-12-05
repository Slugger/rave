<div align="center">

# Rave

**All your email addresses in one self-hosted inbox.**

Webmail that fetches mail from all your accounts, sends through each of them, and searches the
whole archive as you type. A self-hosted replacement for Gmail's *Check mail from other accounts*
and *Send mail as*, which Google removes in January 2027. No mail server to expose: no MX record,
no port 25.

[![CI](https://github.com/henrikekblad/rave/actions/workflows/ci.yml/badge.svg)](https://github.com/henrikekblad/rave/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docker](https://img.shields.io/badge/docker-ghcr.io%2Fhenrikekblad%2Frave-blue)](https://github.com/henrikekblad/rave/pkgs/container/rave)

</div>

<p align="center">
  <img src="docs/screenshots/desktop-light.png" alt="Rave on the desktop: folders, message list and a message with an inline image" width="100%">
</p>

**Status:** 0.x, MIT licensed, a fork of [Rav](https://github.com/naust-mail/rav). Used daily by its
author on a 125,000-message archive; expect configuration changes between minor versions.

## Why Rave

Many people use Gmail as the one place for all their mail: it fetches the work address and the old
ISP account, and *Send mail as* answers from the right address. According to
[Gmail Help](https://support.google.com/mail/answer/17101213) (as of December 2026), Gmail on the
web removes POP fetching from other accounts, Gmailify and *Send mail as* through other providers
in January 2027. Google suggests the Gmail mobile app, each provider's own app, or a mail client
that connects to every account over IMAP and SMTP. Rave is the third, in the browser and on your
own server:

- **One inbox for every address.** Rave fetches your Gmail, Outlook.com and work accounts into a
  mailbox you own and replies through the account each message belongs to.
- **Search as you type** over the whole archive, including words inside attachments.
- **An app on phone and desktop** with push notifications for new mail.

Already run a mail server (Dovecot, mailcow, Mailu)? Rave also works on its own in front of it,
in place of Roundcube or SnappyMail. It is not a mail platform: it connects to the server you have.

## Get started

You need a machine that runs Docker with the compose plugin (a NAS, a VPS, a home server), about
2 GB of free memory, and for use from other devices a host name with HTTPS.

**The stack** ([deploy/stack](deploy/stack/README.md)): Rave, a preconfigured Dovecot that stores
the mail, and Apache Tika for attachment search, in one Compose file.

```bash
git clone https://github.com/henrikekblad/rave.git
cd rave/deploy/stack
cp .env.example .env
$EDITOR .env                          # at least RAVE_DOMAIN=mail.example.com
docker compose up -d
./rave-stack adduser you@example.com  # asks for a password (10+ characters)
```

Open `http://127.0.0.1:3001` on that machine and sign in. For other devices, put it behind HTTPS:
your own reverse proxy ([docs/reverse-proxy.md](docs/reverse-proxy.md)), or the bundled Caddy with
`docker compose --profile caddy up -d` (ports 80 and 443 open, DNS pointing at the host).

**Your first account:** Settings → My account → Connected accounts → Add account. A Gmail
[app password](https://myaccount.google.com/apppasswords) works straight away. *Sign in with
Google* and Outlook.com (*Sign in with Microsoft*) need an OAuth app you register once for your
server ([docs/other-accounts.md](docs/other-accounts.md)). Under *Existing mail*, choose *The last
N days* to bring recent mail in, or for Gmail *The whole account*.

**Rave alone, in front of your IMAP server:**

```bash
curl -O https://raw.githubusercontent.com/henrikekblad/rave/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/henrikekblad/rave/main/.env.example
$EDITOR .env                          # IMAP_HOST, SMTP_HOST
docker compose up -d
```

It answers on `http://127.0.0.1:3001`. `.env.example` sets `ENVIRONMENT=production`, whose cookies
need HTTPS; for a quick test over plain HTTP set `ENVIRONMENT=development`. People sign in with
their own mail login. Attachment search needs a Tika server
([docs/attachment-search.md](docs/attachment-search.md)); [docs/mail-server.md](docs/mail-server.md)
lists what your mail server adds (IMAP NOTIFY, ManageSieve, LMTP).

## Features

**Connected accounts** ([docs/other-accounts.md](docs/other-accounts.md))
- Fetch from any IMAP account: *Sign in with Google* or *Microsoft* (your own OAuth app), or a password.
- Spam both ways: the source's spam folder is fetched into Junk, and marking junk (or not junk)
  is reported back to the account the message came from.
- Fetched mail goes through your Sieve filters (in the stack, or with `LMTP_HOST`), or into a
  folder per account.
- Each address sends through its own account's SMTP server, or one you choose.
- Import a whole Gmail account once: All Mail with labels as tags, in the background within
  Gmail's daily limit, with an estimate first, progress on the card, Stop and Resume.
- Optional cleanup at the source after N days, off by default and with a preview first.
- Google calendars from the same account next to Rave's own, editable both ways, with
  Accept / Maybe / Decline on invitations.

**Search** ([docs/attachment-search.md](docs/attachment-search.md))
- Results as you type, ranked, across all folders, from Rave's own index (Tantivy).
- Words inside PDF, Office and OpenDocument attachments (with Tika), and in scanned PDFs and
  images with `TIKA_OCR`; a result says which attachment matched.
- `from:`, `to:`, `subject:`, `has:attachment`, `filename:`, `has:invite`, `is:starred`,
  `after:`/`before:`, `-word` to exclude. Saved searches sit in the folder list.

**Phone and desktop**
- Installable as an app (Chrome and Edge on desktop, Android). Push notifications, also with no
  window open; new mail within a second through IMAP IDLE and NOTIFY.
- Share to Rave from other apps on Android: links, text and files open a new message (files as
  attachments).
- `mailto:` links open Rave; the unread count on the app icon (on Linux with
  [contrib/linux-badge](contrib/linux-badge), through a read-only app token and the
  [badge API](docs/badge-api.md)).
- A phone layout with swipe actions and pull to refresh; a three-pane desktop with movable compose
  windows. Conversations as a tree, tags, stars, undo, keyboard shortcuts, dark theme, several
  accounts side by side.
- A big archive folder by year: the years sit under it in the folder list with their counts, and
  each opens the archive's list for that year.
- English and Swedish, following the browser ([translations welcome](docs/translating.md)).

**Privacy and security**
- Filters are your server-side Sieve script, so they run when Rave is closed
  (`SIEVE_HOST` and `SIEVE_SCRIPT`, set in the stack).
- Remote images through Rave's proxy, so senders never see your IP; tracking pixels dropped (on
  in the provided configurations).
- In-browser PGP, passkeys and TOTP. Passwords and tokens of connected accounts are stored
  encrypted (AES-256-GCM) under keys in the data volume and never sent to the browser.
- Several users: an administrator page to add users, reset passwords, disable, export a
  mailbox (Maildir) and delete with a 30-day grace period (in the stack).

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

## How fast is search?

A search request takes **about 40 ms** on the server, measured on a mailbox of 82,000 messages
(median of 7 runs per query, warm cache, from the request to the JSON with the matching headers).
The search engine alone, on a 124,634-message archive with bodies and attachment text indexed
(169 MB index):

| Query | Median (30 runs, warm) |
|---|---|
| One word | 0.04–0.1 ms |
| Two words | 0.1 ms |
| A phrase | 1.2 ms |
| A very common word (49,036 hits, 39 % of all mail) | 0.3 ms |

Both return the top 50 results and the total count. Measured December 2026 on an AMD Ryzen AI 9
HX PRO 370 with mail and index on ZFS (spinning disks, data in RAM cache). The first indexing of
a large mailbox fetches every message over IMAP and takes a while; progress is shown under
Settings → Server → Status.

## Compared with

As of Roundcube 1.6 (December 2026); plugins can add more.

| | Rave | Roundcube |
|---|---|---|
| Search | as you type, Rave's own index | on Enter, the IMAP server's search |
| Words inside attachments | yes, with Tika | if the mail server's full-text search indexes them |
| Fetch mail from other accounts | yes | not in core |
| Send through other providers' SMTP | yes, per address | not in core (third-party plugins) |
| Push notifications with no window open | yes | not in core |
| Installable app | yes | not in core |

## Moving in

- **From Gmail:** see [Coming from Gmail](deploy/stack/README.md) in the stack guide: connected
  accounts with *Also fetch existing mail*, and imapsync for the old archive. Keep Gmail's
  fetching on until Rave has caught up.
- **From Roundcube:** point Rave at the same IMAP server, with `SIEVE_HOST` and
  `SIEVE_SCRIPT=active` so the filters Rave edits are the ones you have.

## Running it

- **Resources:** Rave itself uses about 250 MB with a 125,000-message mailbox. Tika takes most of
  the stack's memory (up to about 1 GB while extracting); it is optional.
- **Backups:** `./rave-stack backup <dir>` copies all volumes consistently, or back up `DATA_DIR`
  when Rave runs alone. A backup holds the keys that decrypt connected accounts: keep it as
  private as the mail.
- **Updates:** `git pull && docker compose pull && docker compose up -d` in the stack;
  `docker compose pull && docker compose up -d` for Rave alone. Migrations run at start. Images:
  `latest`, `sha-<commit>` per build, and version tags such as `0.3.0`.
- **Configuration:** [docs/configuration.md](docs/configuration.md).

More: [changelog](CHANGELOG.md) · [what Rave adds to Rav](docs/changes.md) ·
[Google calendars](docs/google-calendar.md) · [roadmap](ROADMAP.md)

## Development

```bash
cd frontend && bun install && bun run build      # or: bun run dev (hot reload)
cd backend && cargo build --release
STATIC_DIR=../frontend/out IMAP_HOST=mail.example.com SMTP_HOST=mail.example.com \
  ./target/release/rav-email-server

cd frontend && bunx vitest run && bun run lint   # tests and lint
cd backend && cargo test && cargo clippy -- -D warnings
```

Rust (Axum, Tokio, async-imap, Lettre, Tantivy, SQLite) behind a Next.js 16 / React 19 frontend;
one binary serves both. Contributions are welcome: fork, branch, and open a pull request against
`main`.

## License

[MIT](LICENSE). Rave started as a fork of [Rav](https://github.com/naust-mail/rav) (itself a fork
of [oxi](https://github.com/c0h1b4/oxi)); the name is short for *Rav Extension*.

<sub>Gmail and Google are trademarks of Google LLC; Outlook and Microsoft are trademarks of
Microsoft Corporation. Rave is not affiliated with either.</sub>
