# Calendar

Rave has a calendar next to the mail, in the same window and on the phone. It shows Rave's own
events together with the calendars of your connected Google accounts and the calendars you
subscribe to, so one view holds everything.

<p align="center">
  <img src="screenshots/desktop-calendar-week.webp" alt="The calendar's week view on the desktop" width="73%">
  <img src="screenshots/phone-calendar.webp" alt="The calendar on a phone: three days at a time" width="22%">
</p>

## What it does

- **Month, week and day views**, with week numbers if you want them and stickers on days
  (birthdays, holidays).
- **Rave's own calendar**: events stored on your Rave server, with recurrence (daily, weekly,
  monthly, yearly and the usual rules), all-day events, location, a meeting link and a description.
- **Google calendars** from one or more Google accounts, shown side by side with their own colours.
  Events can be created, changed and deleted from Rave and are written back to Google. Turning a
  calendar off hides it without touching it in Google. Setting up the Google connection:
  [Google calendars](google-calendar.md).
- **Invitations in mail**: an invitation shows as a card with *Accept*, *Maybe* and *Decline*; the
  answer goes back to the organizer and the event lands in your calendar.
- **Reminders** arrive as notifications in the browser, the installed app and the Android app, for
  Rave's own events and for Google events alike (see [Browser, PWA and Android app](apps.md)).
- **Calendar subscriptions**: a calendar at a web address (`.ics` or `webcal://`) shown read-only
  next to the others: holidays, sports fixtures, school schedules, another calendar's "secret
  address in iCal format" (Google, Outlook, Proton). Rave fetches it on a schedule (every 6 hours
  unless you choose otherwise, from hourly to weekly) and asks the server only for what changed.
  See [Subscribing to a calendar](#subscribing-to-a-calendar).
- **Import** an `.ics` file (an export from another calendar, a booking confirmation) into Rave's
  own calendar. Very large or hostile files are capped (2 MB, 5,000 events) so an import cannot
  overload the server.
- **Meeting templates** for events you create often.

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

## Coming next

More calendar sources are on the [roadmap](../ROADMAP.md), in this order:

1. **Outlook.com and Microsoft 365** calendars through the Microsoft account you already connect
   for mail.
2. **CalDAV** calendars: Nextcloud, iCloud, Fastmail, Radicale, Baïkal and other CalDAV servers.
