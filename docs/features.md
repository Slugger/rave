# Features

<p align="center">
  <img src="screenshots/desktop-light.png" alt="Rave on the desktop: folders, message list and a message with an inline image" width="100%">
</p>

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

## What it does

**Connected accounts** ([other accounts](other-accounts.md))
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
  Accept / Maybe / Decline on invitations ([calendar](google-calendar.md)).

**Search** ([attachment search](attachment-search.md))
- Results as you type, ranked, across all folders, from Rave's own index (Tantivy).
- Words inside PDF, Office and OpenDocument attachments (with Tika), and in scanned PDFs and
  images with `TIKA_OCR`; a result says which attachment matched.
- `from:`, `to:`, `subject:`, `has:attachment`, `filename:`, `has:invite`, `is:starred`,
  `after:`/`before:`, `-word` to exclude. Saved searches sit in the folder list.

**Phone and desktop** ([browser, PWA and app](apps.md))
- Installable as an app (Chrome and Edge on desktop, Chrome on Android; Safari's home-screen and
  Dock web apps should work but are not yet tested), plus a native Android app. Push notifications, also with no window open; new mail within a second
  through IMAP IDLE and NOTIFY.
- Share to Rave from other apps on Android: links, text and files open a new message (files as
  attachments).
- `mailto:` links open Rave; the unread count on the app icon (on Linux with
  [contrib/linux-badge](../contrib/linux-badge), through a read-only app token and the
  [badge API](badge-api.md)).
- A phone layout with swipe actions and pull to refresh; a three-pane desktop with movable compose
  windows. Conversations as a tree, tags, stars, undo, keyboard shortcuts, dark theme, several
  accounts side by side.
- A big archive folder by year: the years sit under it in the folder list with their counts, and
  each opens the archive's list for that year.
- Tags are IMAP keywords, so other mail programs see them. Settings → Tags renames, recolours,
  merges and hides them in the sidebar, with "/" making a tag tree; a folder tree can be archived
  as tags (tagged, moved to the archive folder, empty folders deleted) and restored per tag.
- English and Swedish, following the browser ([translations welcome](translating.md)).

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
  <img src="screenshots/phone-list.png" alt="Message list on a phone" width="24%">
  <img src="screenshots/phone-message.png" alt="Reading a message on a phone" width="24%">
  <img src="screenshots/phone-list-dark.png" alt="Dark theme on a phone" width="24%">
</p>
<p align="center">
  <img src="screenshots/desktop-compose.png" alt="Replying in a movable compose window" width="49%">
  <img src="screenshots/desktop-calendar.png" alt="Calendar month view in the dark theme" width="49%">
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

## Compared with Roundcube

As of Roundcube 1.6 (December 2026); plugins can add more.

| | Rave | Roundcube |
|---|---|---|
| Search | as you type, Rave's own index | on Enter, the IMAP server's search |
| Words inside attachments | yes, with Tika | if the mail server's full-text search indexes them |
| Fetch mail from other accounts | yes | not in core |
| Send through other providers' SMTP | yes, per address | not in core (third-party plugins) |
| Push notifications with no window open | yes | not in core |
| Installable app | yes | not in core |

More: [what Rave adds to Rav](changes.md) · [roadmap](../ROADMAP.md) · [changelog](../CHANGELOG.md)
