# Google calendars

Rave can show and edit the calendars of one or more Google accounts (Settings → My account → Accounts, the account's Calendar service). Rave
only calls Google; it needs no public address.

Google requires each installation to have its own OAuth client:

1. In Google Cloud Console, create a project and enable the **Google Calendar API**.
2. Configure the OAuth consent screen: *External*, scope `.../auth/calendar`, and **publish** it.
   Unpublished apps lose access after 7 days; an unverified app shows a warning on consent, which
   is fine for your own server.
3. Create an OAuth client of type **Web application** with the redirect URI
   `https://<your host>/api/calendar/google/callback`.
4. Set in `.env`:

   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REDIRECT_URI=https://<your host>/api/calendar/google/callback
   ```

**Google Tasks** (the [Tasks](tasks.md) view) uses the same client: enable the **Google Tasks
API** in the project too and add the scope `.../auth/tasks` to the consent screen. Rave asks
for it only when a user turns on *Sync tasks* for a Google account (an incremental grant: the
calendar access stays as it is, and accounts connected before keep working without it).

**Google Contacts** uses the same client too: enable the **People API** in the project and add
the scope `.../auth/contacts` to the consent screen. Rave asks for it only when a user turns on
*Sync contacts* for a Google account (an incremental grant, as for Tasks). Until the People API
is enabled, the account's card says so and links to the console page that enables it.

What Google Contacts does:

- The account's **My Contacts** become an address book named *My Contacts*, both ways (Other
  contacts are not synced). Names, email addresses, phone numbers and postal addresses with their
  kinds, company, notes, birthdays and photos (fetched from Google's photo hosts only, never
  Google's placeholder) are read; changes made in Rave go back with only the changed fields,
  new contacts can be saved into it, and deleting a contact deletes it at Google.
- A contact of Rave's own with any of a Google contact's email addresses is **linked** to it
  instead of doubled: it shows the Google contact's details while linked (keeping its favourite
  mark and counts) and gets its own back if the link ends. When one Google contact matches
  several of your contacts, the one with its earliest address in Google's order is linked; the
  others stay as they are. The first sync's result ("1,840 linked to your contacts, 312 added")
  is shown on the account's card until dismissed.
- If Google changed a contact meanwhile, Rave applies your change on top of Google's copy; when
  you both changed the same field, Google's version is kept and Rave says so.
- Switching *Sync contacts* off, or removing the account, asks whether its contacts stay in
  Rave as Rave's own (the default, with their photos) or leave Rave. Nothing is ever deleted at
  Google by that.
- Synced with the calendars (and when the Contacts view opens, at most once a minute), with
  Google's sync tokens; at most 20,000 contacts and 50 MB per account, stored in batches.

Google Workspace accounts may need the admin to trust the client under Security → API controls.
Refresh tokens are stored encrypted in the user's database.
