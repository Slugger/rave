# Calendar

Rave has a calendar next to the mail, in the same window and on the phone. It shows Rave's own
events together with the calendars of your connected Google accounts, your CalDAV accounts
(Nextcloud, iCloud, Fastmail, Radicale, Baïkal...) and the calendars you subscribe to, so one view
holds everything.

<p align="center">
  <img src="screenshots/desktop-calendar-week.webp" alt="The calendar's week view on the desktop" width="73%">
  <img src="screenshots/phone-calendar.webp" alt="The calendar on a phone: three days at a time" width="22%">
</p>

## What it does

- **Month, week and day views**, with week numbers if you want them and stickers on days
  (birthdays, holidays).
- **Rave's own calendar**: events stored on your Rave server, with recurrence (daily, weekly,
  monthly, yearly and the usual rules), all-day events, location, a meeting link and a description.
  Repeating events can be created and changed one occurrence at a time, from one occurrence on, or
  all at once, in Rave's own calendar and in Google calendars alike. See
  [Repeating events](#repeating-events).
- **Google calendars** from one or more Google accounts, shown side by side with their own colours.
  Events can be created, changed and deleted from Rave and are written back to Google. Turning a
  calendar off hides it without touching it in Google. Setting up the Google connection:
  [Google calendars](google-calendar.md).
- **Invitations in mail**: an invitation shows as a card with *Accept*, *Maybe* and *Decline*; the
  answer goes back to the organizer and the event lands in your calendar.
- **Reminders** arrive as notifications in the browser, the installed app and the Android app, for
  Rave's own events and for Google events alike (see [Browser, PWA and Android app](apps.md)).
- **CalDAV accounts** (Nextcloud, iCloud, Fastmail, Radicale, Baïkal and other CalDAV servers):
  the account's calendars shown next to the others and kept in sync every 15 minutes unless you
  choose otherwise. Events in calendars the server lets you change are created, edited and
  deleted from Rave too (two-way). See [CalDAV accounts](#caldav-accounts-nextcloud-icloud-fastmail-radicale).
- **Calendar subscriptions**: a calendar at a web address (`.ics` or `webcal://`) shown read-only
  next to the others: holidays, sports fixtures, school schedules, another calendar's "secret
  address in iCal format" (Google, Outlook, Proton). Rave fetches it on a schedule (every 6 hours
  unless you choose otherwise, from hourly to weekly) and asks the server only for what changed.
  See [Subscribing to a calendar](#subscribing-to-a-calendar).
- **Import** an `.ics` file (an export from another calendar, a booking confirmation) into Rave's
  own calendar. Very large or hostile files are capped (2 MB, 5,000 events) so an import cannot
  overload the server.
- **Meeting templates** for events you create often.

## Repeating events

**Creating one.** In the event form, click **+ Repeat** (*+ Upprepa*) and pick one of the quick
choices, which follow the start date: *Daily*, *Every weekday (Monday to Friday)*, *Weekly on
Wednesday*, *Monthly on day 16*, *Monthly on the third Wednesday*, *Annually on December 16*. Or
choose **Custom…**: every N days, weeks, months or years; for weekly, which days; for monthly, on
the day or on the nth weekday; and when it ends: never, on a date, or after a number of times (at
most 1,000). The line below says the rule in words ("Every 2 weeks on Monday and Wednesday, until
Mar 31, 2027"). This works for Rave's own calendar and for a Google calendar chosen in the form; a
Google series gets your time zone, so its times stay put when daylight saving time changes.

**Changing one.** Open an occurrence, click **Edit**, make the change and save. Rave asks what it
applies to:

- **This event**: only this occurrence. It keeps its place in the series, and the others are as
  before. (Not offered when you changed the repetition itself.)
- **This and following events**: this occurrence and the ones after it. The series is split in
  two: the old one ends before this occurrence, a new one starts here with your changes. An end
  "after N times" is shared out, so the two together still have N.
- **All events**: the whole series. Moving the time of one occurrence moves all of them by as
  much, on the clock (09:00 stays 09:00 across daylight saving time). Occurrences you changed one
  by one keep their own changes; the fields you did not change in them follow the series.

**Deleting** asks the same: *This event* removes one occurrence, *This and following events* ends
the series before it, *All events* removes the whole series with any occurrences changed on their
own. Reminders follow all of this: a moved occurrence reminds at its new time, a removed one not
at all.

Good to know:

- In a **Google calendar** the same three choices use Google's own model, so other Google
  calendar apps show the result the same way. *All events* sends Google only what you changed, so a
  Meet link, guests' answers and anything Rave does not show are kept. Guests get Google's update
  when the event has any.
- A Google meeting that **someone else organizes** cannot be changed unless the organizer lets
  guests change it: Rave shows *Someone else organizes this event* and no Edit. You can still
  answer the invitation or remove it from your calendar.
- Events of **subscribed calendars** stay read-only, and so do CalDAV calendars the server does
  not let you change (shared to you read-only, for example).

## Subscribing to a calendar

1. Settings → My account → **Accounts** → *Calendar subscriptions* → **Add subscription**, or
   click a `webcal://` link in a mail (the installed app also opens `webcal:` links from other
   apps).
2. Paste the address (`https://…` or `webcal://…`), and choose a name (empty: the calendar's own),
   a colour, how often to refresh and, if you want, a reminder before each timed event. The
   calendar's own alarms are not used.
3. The events appear in the month, week and day views within a few seconds. They are read-only:
   the event shows *From subscription …* and has no Edit or Delete. Change them at the source.

The list shows when each subscription was last updated, how many events it has, and in words what
went wrong if a refresh failed (the address is gone, it gives a sign-in page instead of a calendar,
it is larger than 10 MB, …); the last good copy stays shown meanwhile. *Refresh now* fetches at
once (at most once a minute). The switch hides a subscription without removing it; removing it
changes nothing at the source.

Good to know:

- The address is stored encrypted and never shown again (only its host), since many such
  addresses are secret.
- Published Google and Outlook calendars are themselves refreshed by Google and Microsoft only
  every few hours, so changes there reach Rave late. An Outlook or Microsoft 365 calendar can be
  shown this way today: in Outlook on the web, *Settings → Calendar → Shared calendars → Publish a
  calendar*, then subscribe to its ICS link.
- Only `https://` addresses on public hosts. A calendar on your own network (Radicale, Nextcloud
  at home) needs the administrator to allow its host in `CALENDAR_ALLOWED_PRIVATE_HOSTS` (see
  [Configuration](configuration.md)).
- Limits: 50 subscriptions per user, 10 MB and 20 000 events per calendar, 100 000 events over all
  subscriptions; events from a year back to two years ahead are kept. Times in a time zone Rave
  does not know are shown in UTC, with a note in the list.
- Not available in the public demo (it would fetch from other servers).

## CalDAV accounts (Nextcloud, iCloud, Fastmail, Radicale)

1. Settings → My account → **Accounts** → *Connected accounts* → **Add calendar account (CalDAV)**.
2. Choose the provider, enter your user name and an **app password** (see below), and *Connect*.
   Rave looks up the account's calendars first; nothing is saved if that fails, and the dialog
   says why in words (wrong password, no CalDAV calendars at the address, a certificate the
   server does not trust, ...).
3. The account appears as a card among your connected accounts. Its calendars are listed with a
   checkbox to show or hide each one and a colour; task lists and other calendars without events
   are left out; a calendar the server does not let you change is marked *read-only*. The events
   appear in the calendar within a few seconds, marked *From ‹account› · ‹calendar›*.
4. **New events** can go into any shown calendar you may change: pick it under *Calendar* in the
   event form (next to Rave's own and your Google calendars). **Edit** and **Delete** work as for
   Rave's own events, including *this occurrence*, *this and following* and *all occurrences* of a
   repeating event. The change is on the server at once; the provider's apps show it at their next
   sync.

Per provider:

- **iCloud**: the user name is your Apple Account email. Create an **app-specific password** at
  [account.apple.com](https://account.apple.com) → *Sign-In and Security* → *App-Specific
  Passwords* (two-factor authentication must be on; your normal Apple password does not work).
  The server is preset (`https://caldav.icloud.com`). iCloud keeps your calendars on another host
  of its own (`pNN-caldav.icloud.com`); Rave follows it there because it is under the same
  domain and over https. Reminders lists are not calendars and are left out.
- **Fastmail**: the user name is your Fastmail address. Create an **app password** with calendar
  (CalDAV) access in *Settings → Privacy & Security → Manage app passwords and access*. The
  server is preset (`https://caldav.fastmail.com/dav/`).
- **Nextcloud**: enter your Nextcloud's address (`cloud.example.com`); Rave uses
  `https://cloud.example.com/remote.php/dav`. Create an **app password** in *Personal settings →
  Security → Devices & sessions → Create new app password* (the dialog links there). Nextcloud
  slows down logins after failed attempts from one address, which is your Rave server for all its
  users, so Rave stops trying after the first refusal (see below).
- **Radicale and Baïkal** (and other servers): enter the server's address, e.g.
  `https://dav.example.com/` or a calendar's own URL. Both Basic and Digest sign-in work (Baïkal
  has long defaulted to Digest). A server on your own network must be allowed by the administrator
  in `CALENDAR_ALLOWED_PRIVATE_HOSTS` (see [Configuration](configuration.md)); such a listed host
  may also use plain http.
- **Other**: enter the server's CalDAV address. If you only know your email address, *Find server*
  looks for it without sending your password anywhere (a known provider, the domain's
  `_caldavs._tcp` DNS record, or where `https://‹domain›/.well-known/caldav` points) and fills in
  what it found for you to check before you connect.

How it works and what to know:

- **Your password only goes to your server.** The account remembers the address you entered (and,
  for iCloud, its calendar host); every request goes there or is not made. A redirect or a
  calendar listed on another host is not followed, so a server cannot send your password
  elsewhere. Over https Rave signs in with Basic at once; over plain http (allowed private hosts
  only) it waits for the server to ask, and uses Digest when the server offers it.
- The address and the app password are stored encrypted and never shown again; the card shows the
  user name and the host.
- **Syncing** asks the server only for what changed (WebDAV sync, or the calendar's change tag and
  each event's tag where the server has no sync), every 15 minutes by default (15 minutes to once a
  day). *Sync now* runs at once, at most once a minute. A failed sync keeps the last copy and tries
  again after a minute, then less often; the card says what went wrong.
- **A refused password stops the account** (the card turns red and asks for a new app password):
  iCloud locks accounts and Nextcloud throttles the server's address after repeated failures, so
  Rave does not keep trying. Enter a new app password on the card to start again.
- Repeating events, moved and removed occurrences and time zones are read like subscriptions;
  events from a year back to two years ahead are kept and the window moves weekly. The calendars'
  own alarms are not used for Rave's notifications; set a reminder per calendar on the card. A
  reminder chosen in the event form of a new event is saved as an alarm in the event, for your
  other devices.

Changing events (two-way):

- **Only what you change is written.** Rave edits the event as the server has it, line by line:
  the title, times, place, description, meeting link, repetition or guests you changed, plus the
  revision number and modification time. Everything else (other apps' private properties, guests'
  answers, alarms, attachments) stays exactly as it was.
- **Repeating events**: *this occurrence* is stored in the same event as an exception (deleting
  one occurrence excludes it; it never deletes the series); *this and following* ends the series
  before the occurrence and starts a new one from it; *all occurrences* changes the series, and a
  moved occurrence moves the whole series by as much on its own clock, so a 09:00 meeting stays at
  09:00 across daylight saving. Excluded and changed occurrences move with it.
- **Changed elsewhere meanwhile** (in the provider's app, on your phone): Rave notices before
  writing, fetches the event again and makes your change on the new version. If it changes once
  more, Rave shows the new version and asks you to check it and try again; nothing is overwritten.
- New events are written in your browser's time zone with a description of the zone (some
  servers, iCloud among them, require it).
- **Meetings someone else organizes** cannot be changed (*Only the organizer can change this
  event*); you can remove them from your calendar. **Answering an invitation** that your server
  put into a calendar of yours (from the invitation mail's card) sets your answer in that event;
  a server that handles invitations itself (Nextcloud, iCloud, Fastmail) tells the organizer, and
  for others (Radicale, Baïkal) Rave also mails the reply. Guests you add to an event are written
  into it; a server that handles invitations sends them, Rave does not mail them.
- Writes go only to the account's server, like everything else: a server that answers a change
  with a redirect is refused, not followed.
- Removing the account removes its calendars from Rave; nothing is deleted on the server.
- Limits: 100 calendars per account, 20 000 events per calendar, 50 MB of calendar data per
  account, events larger than 1 MB (big inline attachments) are skipped with a note, and 100 000
  events over all of a user's subscriptions and accounts. Accounts and subscriptions together:
  50 per user.
- Not available in the public demo (it would sign in to other servers).

## Coming next

More calendar work is on the [roadmap](../ROADMAP.md), in this order:

1. **Outlook.com and Microsoft 365** calendars through the Microsoft account you already connect
   for mail.
2. **Invitations from CalDAV calendars**: Rave mailing invitations and updates to guests for
   servers that do not send them themselves, and applying updates that arrive by mail.
