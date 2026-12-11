# Rave application and data flows

[Architecture overview](architecture.md)

## Reading and syncing mail

The web app calls Rave's HTTP API. Rave uses per-user SQLite data for message
headers, list previews and cached bodies. Opening a message whose body is
missing from the cache triggers an IMAP fetch from the primary mailbox. Rave
keeps recent and recently opened bodies according to its
[body cache settings](body-cache.md).

Mailbox workers use IMAP IDLE and, where supported, NOTIFY to learn about
changes. Periodic checks cover servers or folders without those signals. Rave
syncs the mailbox and sends events over its WebSocket so the browser can refresh
its view. The browser polls when its WebSocket connection is unavailable.
See [mail server capabilities](mail-server.md).

## Receiving and sending through connected accounts

Fetch workers monitor connected mailboxes over IMAP and copy selected messages
into the primary mailbox. With LMTP configured, delivery can run the user's
Sieve rules when filtering is enabled for the account. Without LMTP, Rave uses
IMAP APPEND into Inbox or Junk. See [connected-account delivery](other-accounts.md#delivery-lmtp-recommended-or-imap-append).

Outgoing messages use the SMTP route selected for the sending identity. That
can be the server's default SMTP service, a connected account's SMTP service,
or a separately configured outgoing server. Scheduled mail is handled by the
server's outbox worker. See [connected accounts and sending](other-accounts.md).

## Search and integrations

Rave indexes mail in Tantivy. It can fetch older bodies from IMAP for deep
indexing, and with Tika configured it can extract searchable text from
attachments. The search index can be rebuilt from cached metadata and mailbox
content. See [body caching](body-cache.md#the-search-index) and
[attachment search](attachment-search.md).

- The Android shell uses the same web app. For native notifications, Rave
  encrypts the payload for the device and sends it through a relay that forwards
  it via Firebase Cloud Messaging. The PWA uses Web Push.
  See [Android push](android.md#notifications-native_push_relay).
- Calendar and contact integrations connect to provider services such as CalDAV
  and CardDAV. See [calendar and contacts](calendar.md) and
  [Google Calendar](google-calendar.md).
- The Matrix client runs on the Rave server. It keeps sessions and encryption
  keys there and connects to an internal or external homeserver. Optional
  bridges bring conversations from other networks into Matrix rooms.
  See [chat architecture](chat.md#how-it-works).
