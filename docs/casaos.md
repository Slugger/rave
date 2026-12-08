# Rave on CasaOS and ZimaOS

[CasaOS](https://casaos.zimaspace.com/) and [ZimaOS](https://www.zimaspace.com/zimaos) run apps
from a Docker Compose file with some extra metadata. Rave's app
([deploy/casaos](../deploy/casaos/docker-compose.yml)) has the same pieces as the
[Docker stack](../deploy/stack/README.md): Rave, Dovecot as the mailbox store, and Apache Tika
for attachment search. It answers over plain http on your LAN, on port **3011**.

You need an amd64 or arm64 machine with about 2 GB of free memory. Tika takes up to 1.5 GB while
it reads an attachment, and a few hundred MB when idle.

## Installing

**From the App Store**, once Rave is listed there: open the App Store, search for *Rave*, and
press *Install*.

**As a custom app**, until then or for another version:

1. Download [docker-compose.yml](https://raw.githubusercontent.com/henrikekblad/rave/main/deploy/casaos/docker-compose.yml).
2. Open the dialog for a custom app:
   - **CasaOS:** on the dashboard, the **+** next to *App* → *Install a customized app*, then
     the import icon at the top right → *Docker Compose* → paste the file or drop it in → *Submit*
     → *OK*.
   - **ZimaOS:** the **+** next to *Apps* → *Install Custom App* → *YAML* (top right) → paste the
     file.
3. In the **rave** service, set `RAVE_ADMINS` to your login (`admin`, or an address such as
   `you@example.com`) and `RAVE_ADMIN_PASSWORD` to its password, 10 characters or more.
4. Press *Install*. The first start pulls three images (about 900 MB) and takes a minute or two.

The first start creates that user, while Rave has no users yet; later changes to
`RAVE_ADMIN_PASSWORD` do nothing. If you left the defaults, the login is `admin` and the password
`change-me-now`: change it right away in Settings → My account → Security.

## First steps

1. Open Rave from the dashboard (`http://<your server's address>:3011`) and sign in.
2. Add your mail accounts: Settings → My account → Accounts → *Add account*. A Gmail
   [app password](https://myaccount.google.com/apppasswords) works straight away; see
   [other accounts](other-accounts.md) for *Sign in with Google* and *Sign in with Microsoft*.
   Under *Existing mail*, choose how much of the old mail to bring in.
3. More people: Settings → Administration → Users. Before that page opens, an administrator
   needs two-step verification (an authenticator app, under Settings → My account → Security).
   On a home network you can set `RAVE_ADMIN_REQUIRE_2FA=false` instead.

Each person's mail is fetched into their own mailbox in Dovecot, run through their filters, and
indexed for search, including the text in PDF and Office attachments.

## Where the data is

| Folder | What |
|---|---|
| `/DATA/AppData/rave/data` | Rave's settings, caches, search indexes, and the keys that decrypt connected accounts |
| `/DATA/AppData/rave/mail` | The mailboxes (Maildir, owned by UID 1000) |
| `/DATA/AppData/rave/auth` | The user list and the doveadm API key |

Back up all three together, and keep the backup as private as the mail: it holds the keys to the
connected accounts. Uninstalling keeps these folders unless you tick *Delete userdata* (CasaOS) or
*Delete app data* (ZimaOS); installing again picks them up.

## HTTPS and use from outside

Over plain http the app runs with `ENVIRONMENT=development`, so the browser keeps Rave's sign-in
cookie without HTTPS. Passkeys, push notifications and installing Rave as an app need HTTPS. For
those, and before you open Rave to the internet:

1. Put an HTTPS reverse proxy in front of port 3011, such as Nginx Proxy Manager, Caddy or Traefik
   (all available as CasaOS apps; [examples](reverse-proxy.md)).
2. In the rave service, set `ENVIRONMENT=production`. For passkeys, also set
   `WEBAUTHN_RP_ID=mail.example.com` and `WEBAUTHN_RP_ORIGIN=https://mail.example.com`.

Never use `ENVIRONMENT=development` on a port that the internet can reach.

## Updating

**From the App Store:** the app's update when a new version is listed.

**A custom install:** open the app's settings (CasaOS: the app's menu → *Settings*; ZimaOS:
*Manage*), and on the **rave** tab change the tag to the new version, for example `0.11.0`. Press
*Save*: the new image is pulled and the container recreated. Database migrations run at start;
the mail, users and settings in `/DATA/AppData/rave` stay. Read the [changelog](../CHANGELOG.md)
first.

## A shell when you need one

Everything day to day is in the web: users (Settings → Administration → Users), passwords,
accounts and filters. For the rest, the [stack guide](../deploy/stack/README.md) applies, with
`docker exec` in place of `./rave-stack`. ZimaOS has a terminal in each app's menu
(*Terminal*), and CasaOS one in the app's settings (the terminal icon at the top). For example, a
new password for a user when no administrator can sign in, from the **rave** container:

```bash
printf '{"op":"set_password","username":"anna","password":"new password here"}' |
  /app/rav-email-server user-directory passwd-file /etc/dovecot/auth/passwd
```

Or from the host's shell, with `docker exec -i rave` in front of `/app/rav-email-server`.

## What is different from the stack

- Port 3011 on every address of the host, instead of 127.0.0.1:3001.
- The Dovecot and Tika settings are inside the compose file, because CasaOS has no place for
  extra files. The storage settings are the stack's defaults (Maildir++, UID 1000).
- No Caddy, OCR, IMAPS for native mail apps, or `MAIL_PROXY_*`. For those, run the
  [Docker stack](../deploy/stack/README.md) instead.
