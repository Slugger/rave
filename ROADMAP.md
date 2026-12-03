# Roadmap

What Rave is missing compared with the clients people switch from (Gmail, Fastmail, Outlook,
Proton, Thunderbird, Roundcube, SnappyMail), roughly in the order it would be built. Ideas and
votes are welcome in the issues.

## Next

- **Send later**: pick a send time in compose. The outbox that already handles *Undo send* holds
  the message until then.
- **One-click unsubscribe**: a button in the message header from `List-Unsubscribe`
  (RFC 8058 one-click POST where offered).
- **Snooze**: hide a message until a chosen time; the server brings it back to the inbox (with a
  push) even when no Rave window is open.
- **Templates**: canned replies per account, picked from compose.
- **Saved searches**: pin a search to the folder list.
- **Attachment reminder**: warn before sending when the text mentions an attachment and none is
  added.

## Later

- **UI languages** (the interface is English only).
- **CardDAV / CalDAV** for contacts and calendars beyond Google, so phones and other clients see
  the same data.
- **Sender trust**: show DKIM/SPF/DMARC results and warn about look-alike or external senders.
- **Select all matching** a search or folder, not just the loaded rows.
- **Unified inbox** across accounts.
- **Mute thread**, follow-up reminders.
- **Reading layout options**: reading pane right/bottom/off, conversation view on/off,
  configurable mark-as-read delay.
- **Swipe actions** in the message list on phones.
- **Offline reading** of recent mail in the installed app.
- **Export** a message or thread as `.eml`/mbox; forward as attachment.
- **Tags as IMAP keywords**, so other clients see them.
- **Large attachments as links**.

## Maybe

- Share target (share a file from the phone into a new mail), OAuth2 login for Gmail/Microsoft 365
  IMAP accounts, tracker statistics, free/busy and shared calendars, ICS subscriptions, a date-range
  picker in search, accessibility settings (font size, high contrast).

## Under the hood

- Push subscriptions and the background login in the per-user database instead of loose files;
  fewer process-wide globals.
- Inline images stored apart from the cached HTML (smaller payloads, no regex passes over
  megabytes).
- Use the server's `COPYUID` after a move instead of searching for the new UID.
- A Content-Security-Policy for the app itself.
