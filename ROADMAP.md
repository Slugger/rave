# Roadmap

What Rave is missing compared with the clients people switch from (Gmail, Fastmail, Outlook,
Proton, Thunderbird, Roundcube, SnappyMail), roughly in the order it would be built. Ideas and
votes are welcome in the [issues](https://github.com/henrikekblad/rave/issues). What has shipped
is in the [changelog](CHANGELOG.md).

## Next

- **Tag settings**: a Settings page for tags: rename and recolour (the keyword is rewritten on the
  server), merge, delete, which tags the sidebar shows, and tags with `/` shown as a tree (Gmail's
  nested labels from an import too).
- **Archive a folder as tags**: turn an old folder hierarchy into tags in one go: the mail is
  tagged and moved to the archive, the empty folders removed. Subfolders become the parent tag
  only, flat tags (`Car` + `Service`) or a hierarchy (`Car/Service`); filters that file into the
  folder are offered a rewrite, and the tags can be turned back into a folder.
- **Public demo** with a made-up mailbox, resetting every hour.
- **Android app on Google Play.**

## Later

- **Invitations from CalDAV calendars**: mail invitations and updates to guests for servers that
  do not send them themselves (Radicale, Baïkal), and apply updates and cancellations that arrive
  by mail. (Google and Outlook calendars send them already.)
- **CardDAV** for contacts beyond Google, on the same plumbing as CalDAV.
- **Sender trust**: show DKIM/SPF/DMARC results and warn about look-alike or external senders.
- **Select all matching** a search or folder, not just the loaded rows.
- **Mute thread**, follow-up reminders.
- **Export** a message or thread as `.eml`/mbox; forward as attachment.
- **Offline reading** beyond the cached recent mail: a chosen folder kept on the device.
- **Large attachments as links**.

## Maybe

- Rave as a CalDAV/CardDAV server for phones (today: connect them to the same CalDAV server).
- Tracker statistics, free/busy and shared calendars, accessibility settings
  (font size), more interface languages (English and Swedish today; see
  [Translating](docs/translating.md)).
