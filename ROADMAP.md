# Roadmap

What Rave is missing compared with the clients people switch from (Gmail, Fastmail, Outlook,
Proton, Thunderbird, Roundcube, SnappyMail), roughly in the order it would be built. Ideas and
votes are welcome in the issues.

## Next

- **Templates**: canned replies per account, picked from compose.

## Later

- **Gmail mode**: OAuth2 sign-in for Gmail accounts, labels shown either as tags (through
  Gmail's `X-GM-LABELS`, one message with several labels) or as folders, *All Mail* as the
  archive, and the `[Gmail]` duplicates hidden. The choice is made when the account is added.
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
