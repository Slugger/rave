# Google calendars

Rave can show and edit the calendars of one or more Google accounts (Settings → My account → Connected accounts, the account's Calendar service). Rave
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

Google Workspace accounts may need the admin to trust the client under Security → API controls.
Refresh tokens are stored encrypted in the user's database.
