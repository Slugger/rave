# Calendar

Rave has a calendar next to the mail, in the same window and on the phone. It shows Rave's own
events together with the calendars of your connected Google accounts, so one view holds everything.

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
- **Import** an `.ics` file (an export from another calendar, a booking confirmation) into Rave's
  own calendar. Very large or hostile files are capped (2 MB, 5,000 events) so an import cannot
  overload the server.
- **Meeting templates** for events you create often.

## Coming next

More calendar sources are on the [roadmap](../ROADMAP.md), in this order:

1. **Calendar subscriptions** (`.ics` / `webcal://` links): holidays, sports fixtures, school
   schedules, a colleague's shared calendar. Read-only, refreshed every few hours.
2. **Outlook.com and Microsoft 365** calendars through the Microsoft account you already connect
   for mail.
3. **CalDAV** calendars: Nextcloud, iCloud, Fastmail, Radicale, Baïkal and other CalDAV servers.

Until then, a calendar that offers an `.ics` export can be imported once.
