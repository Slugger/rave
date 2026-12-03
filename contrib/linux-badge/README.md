# Unread count on the app icon (Linux)

On Windows, macOS and ChromeOS the installed Rave app shows the number of unread
messages on its icon. Chrome does not do this on Linux: it ignores the web app's
badge there. `rave-badge` fills the gap. It counts unread mail over IMAP and
sends the count to the desktop with the Unity LauncherEntry D-Bus API, which
**Dash to Panel**, **Dash to Dock**, **Plank**, **KDE Plasma**'s task manager and
other docks show on the icon.

It counts like Rave's tab title: unseen mail in subscribed folders, except junk
and trash. With Python 3.12 or newer it listens with IMAP IDLE on the inbox, so
the count changes as mail arrives; other folders are recounted every minute.

## Install

Needs Python 3, `gdbus` (GLib) and `secret-tool` (libsecret), which GNOME and
KDE desktops have. Install Rave as an app first (Chrome: *Install Rave Mail* in
the address bar), so there is an icon to put the count on.

```bash
install -m 755 rave-badge ~/.local/bin/
# The IMAP password goes into the desktop keyring:
secret-tool store --label="Rave badge" service rave-badge account you@example.com
rave-badge --host mail.example.com --user you@example.com --once   # prints the count

cp rave-badge.service ~/.config/systemd/user/
# edit --host and --user in ~/.config/systemd/user/rave-badge.service
systemctl --user enable --now rave-badge
```

Options: `--security tls|starttls|none` (default `tls`, port 993), `--port`, `--cafile`
(PEM of your own CA, for a server with a private certificate),
`--interval` (seconds between full counts, default 60), `--app-name` (the
installed app's name, default `Rave Mail`). Instead of the keyring, the password
can come from `RAVE_BADGE_PASSWORD`.

The app is found by its desktop file (`~/.local/share/applications/chrome-*-Default.desktop`
with `Name=Rave Mail`); after reinstalling the app the new file is picked up by
itself.
