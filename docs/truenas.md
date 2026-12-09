# Rave on TrueNAS SCALE

TrueNAS SCALE 24.10 and later runs apps with Docker, and installs any Docker Compose file as a
custom app (*Install via YAML*). Rave's file ([deploy/truenas/rave.yaml](../deploy/truenas/rave.yaml))
runs the [all-in-one image](../deploy/aio/README.md), with Rave and its mailbox store (Dovecot)
inside and all data in one dataset, and Apache Tika beside it for attachment search. It answers
over plain http on your LAN, on port **3011**.

You need TrueNAS SCALE 24.10 (Electric Eel) or later with a pool for apps, and about 2 GB of free
memory (500 MB without Tika). Tested on TrueNAS 25.10.

## Installing

1. **A dataset for the data.** *Datasets* → your pool → *Add Dataset*, for example `apps/rave`
   (preset *Apps*). Its path is `/mnt/<pool>/apps/rave`.
2. Download [rave.yaml](https://raw.githubusercontent.com/henrikekblad/rave/main/deploy/truenas/rave.yaml)
   and change the one path in it, `/mnt/tank/apps/rave`, to your dataset's.
3. *Apps* → *Discover Apps* → the three dots at the top right → **Install via YAML**. *Name*:
   `rave`; paste the file into *Custom Config*; *Save*. The first start pulls two images (about
   750 MB).

There is nothing else to fill in: no user and no default password. You make the first
administrator in the browser.

## First steps

1. Open `http://<your TrueNAS address>:3011`. With no users yet Rave shows **Create the first
   administrator**.
2. The **setup code** is in Rave's log: *Apps* → *rave* → *Workloads* → the *rave* container →
   the *View Logs* icon, between the lines `Rave first-run setup`. From a shell (*System* →
   *Shell*): `sudo docker logs ix-rave-rave-1 2>&1 | grep -A4 'first-run setup'`.
   Copy it into the page, choose a login (`admin`, or an address such as `you@example.com`) and a
   password, and press *Create administrator*. Then sign in. The code changes on every start and
   works only while Rave has no users; the page is gone for good once the administrator exists.
3. Add your mail accounts: Settings → My account → Accounts → *Add account*. A Gmail
   [app password](https://myaccount.google.com/apppasswords) works straight away.
4. More people: Settings → Administration → Users. An administrator needs two-step verification
   (an authenticator app, under Settings → My account → Security) before that page opens. On a home
   network you can set `RAVE_ADMIN_REQUIRE_2FA: "false"` instead.

## Settings

All settings are environment variables in the YAML: *Apps* → *rave* → *Edit*, change the value,
*Save*. TrueNAS recreates the containers; the dataset stays. An empty value (`""`) means the
default. The file has:

| Variable | |
|---|---|
| `TIKA_URL` | `http://tika:9998`, the tika service in the same file. To run without attachment search, remove the `tika` service and its `depends_on`, and set `TIKA_URL: ""`. Adding it back later reads the mail you already have ([how it works](attachment-search.md#how-it-works)) |
| `RAVE_ADMINS` | Empty: the login made on the first-run page is the administrator |
| `TRUSTED_PROXIES` | Empty, unless an HTTPS reverse proxy is in front ([below](#https-and-use-from-outside)) |
| `RAVE_BUILTIN_IMAP`, `IMAP_HOST` | `auto` and empty: Rave keeps the mailboxes itself. See [Your own mail server](#your-own-mail-server) |
| `RAVE_ADMIN_REQUIRE_2FA` | `"true"`: administrators set up two-step verification before Administration opens |
| `MAIL_UID`, `MAIL_GID` | `568`, TrueNAS's `apps` user, owns the mail files |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_ORIGIN` | Passkeys behind HTTPS |

Any other of Rave's [settings](configuration.md) can be added the same way, for example
`GOOGLE_CLIENT_ID` for *Sign in with Google* ([other accounts](other-accounts.md)). The image's own
ones are listed in [deploy/aio/README.md](../deploy/aio/README.md#settings).

## Updating

The file uses `ghcr.io/henrikekblad/rave-aio:latest`, the newest release, rebuilt every week with
Debian's and Dovecot's security fixes. TrueNAS shows *Update available* on the app when the image
has changed; *Update* pulls it and recreates the container, and database migrations run at start.
Read the [changelog](../CHANGELOG.md) first. To stay on one release, put a version in the image
tag (`rave-aio:0.11`) under *Edit*.

## HTTPS and use from outside

Rave runs with `COOKIE_SECURE=auto`: over plain http on the LAN the sign-in cookie is a plain one,
and over https it is `Secure` ([details](configuration.md#cookies-over-http-and-https)).
Passkeys, push notifications and installing Rave as an app need HTTPS. For those, and before you
open Rave to the internet:

1. Put an HTTPS reverse proxy in front of port 3011 (Nginx Proxy Manager or Caddy from the apps
   catalog, or one elsewhere on your network; [examples](reverse-proxy.md)).
2. Set `TRUSTED_PROXIES` to the proxy's own address: the address it reaches port 3011 from (for a
   proxy app on the same TrueNAS, the Docker gateway it comes through, e.g. `172.16.0.1`; Rave's
   log shows the client address of each sign-in), or the address of another machine. Empty by
   default: the port is open to your whole LAN, and every address listed could claim to be any
   client.
3. For passkeys, set `WEBAUTHN_RP_ID: mail.example.com` and
   `WEBAUTHN_RP_ORIGIN: https://mail.example.com`. Every cookie is then `Secure`: sign in through
   the proxy's address.

## Other mail apps (IMAPS)

To read the mailboxes with Thunderbird, Apple Mail or a phone, remove the `#` in front of
`- "993:993"` under `ports`. The certificate is self-signed (made on the first start in `ssl/` in
the dataset); put your own `tls.crt` (full chain) and `tls.key` there and restart the app to
replace it. Users sign in with their Rave login and password. Plain IMAP (143) is never offered.

## Your own mail server

To use Rave as a webmail for a mail server you already run, set `IMAP_HOST` to it (and add
`IMAP_PORT`, `SMTP_HOST`, `SMTP_PORT` as it needs). With `RAVE_BUILTIN_IMAP: auto`, that turns
Dovecot off: the container is then Rave alone, users sign in with their accounts on your server,
and only `rave/` is made in the dataset. Administrators are the logins in `RAVE_ADMINS`. See
[Rave alone in front of your IMAP server](getting-started.md#rave-alone-in-front-of-your-imap-server).

`RAVE_BUILTIN_IMAP: "off"` without `IMAP_HOST`, or `"on"` with it, stops the container with a
message in its log.

## Where the data is

| Folder in the dataset | What |
|---|---|
| `rave/` | Rave's settings, caches, search indexes, and the keys that decrypt connected accounts |
| `mail/` | The mailboxes (Maildir), owned by `568:568` |
| `auth/` | The user list and the doveadm API key |
| `ssl/` | The IMAPS certificate |

Snapshots of the dataset (*Data Protection* → *Periodic Snapshot Tasks*) and replication cover
everything. Keep any copy as private as the mail.

## A shell when you need one

*Apps* → *rave* → *Workloads* → the *rave* container → the *Shell* icon:

```bash
rave-aio users                       # the logins
rave-aio adduser anna@example.com    # a new user, asks for a password
rave-aio passwd anna@example.com     # a new password, e.g. when no administrator can sign in
```

For anything else the [stack guide](../deploy/stack/README.md) applies, with this container in
place of its services.

## Without YAML

TrueNAS's *Custom App* form can run the same image: image `ghcr.io/henrikekblad/rave-aio`, tag
`latest`; port 3011 → 3001; a host path storage for `/data`; the environment variables above;
restart policy *Unless Stopped*. Tika is then a second custom app (`apache/tika`, port 9998), and
`TIKA_URL` points at `http://<TrueNAS address>:9998`.
