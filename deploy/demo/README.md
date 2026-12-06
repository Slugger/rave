# Rave public demo

A demo where anyone can try Rave with a made-up mailbox: no sign-up, no typing, nothing
real. It runs Rave with `DEMO_MODE=true` (see [docs/configuration.md](../../docs/configuration.md#public-demo-demo_mode))
next to a Dovecot that holds one generated mailbox, puts everything back every hour, and is
built for visitors who will try to abuse it.

```
 visitor ──HTTPS──▶ Traefik ──(rave-demo-proxy, internal)──▶ rave ──(demo, internal)──▶ dovecot
 docs page                                                    DEMO_MODE    IMAP 143        Maildir (seed)
 (iframe)                                                     sink ──LMTP 24──▶ (demo domain only)
```

- **rave**: `DEMO_MODE=true`. The start page signs in to the shared account by itself
  (`POST /api/auth/demo`); `/demo` leads there too. Only a fixed list of changes is let through
  (reading, flagging, moving, deleting, drafts, sending, search, folders, tags, contacts,
  templates, filters, calendar, settings); uploads, imports, other accounts, other servers and
  account changes are refused with 403 `DEMO_MODE`.
- **dovecot**: IMAP for Rave and LMTP for the demo's "sent" mail, nothing else (no ManageSieve,
  no doveadm API, no IMAPS). The one user is written to a tmpfs at start.
- **tika** (optional, `--profile tika` and `TIKA_URL=http://tika:9998`): attachment text for
  search. Off by default: it needs ~1 GB and the seed's attachments are small.
- No Gotenberg (office previews), no SMTP server, no image proxy.

**Nothing leaves.** Rave never uses SMTP in demo mode: a message "sent" is delivered over LMTP
to recipients in the demo login's own domain (so writing to `alex@example.com` lands in the
inbox) and dropped for everyone else; Rave files the usual copy in Sent. Both networks are
`internal: true` (no gateway), so no container can reach the internet even if something tried.

## Files

| File | What |
|---|---|
| `compose.yml` | The services, with memory, CPU and process limits, read-only root filesystems and no published ports. |
| `compose.local.yml` | For a workstation: publishes Rave on `127.0.0.1:3011` (adds an ordinary bridge network; see the file). |
| `dovecot/` | The demo's Dovecot configuration and start script. |
| `seed/generate.py` | Makes the mailbox: ~2000 messages over three years (threads, newsletters, receipts with small generated PDF/DOCX/XLSX attachments, invitations, junk, drafts), 40 contacts and 40 calendar events. Python standard library only; the same `--seed` and `--end-date` give byte-identical output. Only made-up people and reserved domains (`example.com/org/net`, `*.example`). |
| `seed/seed_api.py` | Signs in through the API, adds the contacts and events, names the identity and waits until Rave has synced and indexed the mailbox. |
| `demo.sh` | `seed`, `reset`, `guard`, `up`, `down`. |
| `systemd/` | Timers: reset every hour, disk guard every 5 minutes. |
| `test/iframe.html` | A local page that frames the demo twice (phone and desktop), as the docs site will. |

## Resources

Measured locally (x86-64, seed of 2000 messages, one signed-in browser plus 23 searches at once):

| Service | Limit | Idle | Under that load |
|---|---|---|---|
| rave | 512 MB, 1 CPU, 256 pids | ~10 MB | ~20–30 MB (a search takes ~0.1 s) |
| dovecot | 256 MB, 0.5 CPU, 128 pids | ~12 MB | ~15 MB |
| tika (optional) | 1 GB, 1 CPU | ~300 MB | |

The state (Maildir, Rave's database and search index) is about 11 MB; the snapshot is a second
copy. Dovecot's quota (200 MB) and `./demo.sh guard` (state over `DEMO_MAX_STATE_MB`, default
1024, or less than `DEMO_MIN_FREE_MB`, default 2048, free on the disk) bound the growth between
resets. Seeding takes about two minutes. Rave's limits can come down to 256 MB if memory is
tight.

## Deploying behind Traefik

On the server (an ARM VM is fine; build the image there, see below):

```sh
git clone https://github.com/henrikekblad/rave.git /srv/rave && cd /srv/rave/deploy/demo
cp .env.example .env && $EDITOR .env          # DEMO_FRAME_ANCESTORS, RAVE_IMAGE, ...
docker network create --internal rave-demo-proxy
docker network connect rave-demo-proxy traefik  # your Traefik container
./demo.sh seed                                 # generate, fill, snapshot, start
```

Traefik reaches Rave on the internal `rave-demo-proxy` network (no published port, no way out
for Rave). An override file with the router, for example `compose.traefik.yml`:

```yaml
services:
  rave:
    labels:
      - traefik.enable=true
      - traefik.docker.network=rave-demo-proxy
      - traefik.http.routers.rave-demo.rule=Host(`demo.rave.example.com`)
      - traefik.http.routers.rave-demo.entrypoints=websecure
      - traefik.http.routers.rave-demo.tls.certresolver=letsencrypt
      - traefik.http.routers.rave-demo.middlewares=rave-demo-ratelimit,rave-demo-inflight
      - traefik.http.middlewares.rave-demo-ratelimit.ratelimit.average=20
      - traefik.http.middlewares.rave-demo-ratelimit.ratelimit.burst=60
      - traefik.http.middlewares.rave-demo-ratelimit.ratelimit.period=1s
      - traefik.http.middlewares.rave-demo-inflight.inflightreq.amount=20
      - traefik.http.services.rave-demo.loadbalancer.server.port=3001
```

and `DEMO_COMPOSE_EXTRA="-f compose.traefik.yml"` in `.env`. Do not add a headers middleware
with `frameDeny` or `X-Frame-Options`: framing is governed by the page's CSP
(`frame-ancestors 'self'` plus `DEMO_FRAME_ANCESTORS`). Rave believes `X-Real-IP` /
`X-Forwarded-For` only from `TRUSTED_PROXIES` (private ranges by default); its per-client limits
need the real client address, so check that Traefik sets them (it does by default) and that
nothing else on that network can.

Then the timers (as a user in the `docker` group, here `rave-demo`; adjust the paths):

```sh
sudo cp systemd/rave-demo-* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rave-demo-reset.timer rave-demo-guard.timer
```

Re-run `./demo.sh seed` now and then (monthly, say) so the newest mail stays recent: the
mailbox ends on the day it was generated.

### The image on ARM

CI builds `ghcr.io/henrikekblad/rave` for `linux/amd64` and `linux/arm64` (native runners, no
emulation). Until that image has `DEMO_MODE`, build it on the ARM host itself, which needs no
cross-compiling (about 15 minutes and 3 GB of memory for the Rust build):

```sh
cd /srv/rave && docker build -t rave:demo . && echo RAVE_IMAGE=rave:demo >> deploy/demo/.env
```

or elsewhere with `docker buildx build --platform linux/arm64 -t rave:demo --load .` (under QEMU
emulation that takes much longer). Dovecot (`dovecot/dovecot:2.4.5-root`) is published for both.

## Reset

`./demo.sh reset` stops Rave and Dovecot, replaces `state/live` with `state/snapshot` (taken by
`seed` right after the mailbox was synced and indexed) and starts them again, in a few seconds.
Everything visitors did is gone: mail, drafts, folders, settings, sessions. A browser that was
signed in gets "not signed in", lands on the start page and signs in again by itself. File work
runs in a throwaway container (`--network none`), so the script needs Docker but not root.

## Trying it locally

```sh
docker build -t rave:demo ../..                       # from this directory
docker network create --internal rave-demo-proxy
export RAVE_IMAGE=rave:demo DEMO_FRAME_ANCESTORS=http://localhost:8099
DEMO_COMPOSE_EXTRA="-f compose.local.yml" ./demo.sh seed
python3 -m http.server 8099 --bind :: --directory test &
xdg-open "http://localhost:8099/iframe.html?src=http://localhost:3011/"
```

`DEMO_COMPOSE_EXTRA="-f compose.local.yml" ./demo.sh down` stops it; `state/` holds the data.

## Threat model

Assume visitors are hostile and automated.

| Threat | What stops it |
|---|---|
| Uploading malware, illegal or large files to a public site | Every upload route is refused (draft attachments, inline images, contact and calendar imports, PGP keys, share target); bodies over 256 KB are refused (413) before a handler reads them; drafts and messages over 64 KB too. |
| Using the demo to send spam or reach other servers | No SMTP in demo mode (in-process sink, LMTP to the demo domain only); identity SMTP, other accounts, OAuth, WKD, the image and link proxies, push relays and unsubscribing are off or refused; both Docker networks are internal (no egress). |
| Taking over or locking the shared account | Password change, two-step verification, passkeys, app tokens, sign-out of other sessions, administration: refused. The Dovecot password is public but changes nothing outside the demo. |
| Seeing other visitors | The sessions and push-device lists (addresses, browsers) are refused. What visitors write into the shared mailbox (drafts, sent mail, contacts, signatures, folder names) **is** visible to others until the next reset; that is the main residual risk (abusive text). |
| Filling the disk or memory | Body caps, per-client limits (sends 20/h, new drafts 30/h, searches 30/min, other changes 120/min; IPv6 counted per /64; the counter table is bounded), Dovecot quota 200 MB, hourly reset, 5-minute disk guard, container memory/CPU/pids limits, read-only root filesystems, size-capped tmpfs. |
| Denial of service by many clients | Rate and in-flight limits in Traefik; Rave's own limits are per address, so a botnet is the proxy's job. WebSockets count against the proxy's in-flight limit only. |
| New routes added to Rave later | `DEMO_MODE` is closed by default: a non-GET route that is not on the list in `backend/src/demo.rs` is refused until it is added there. |
| Clickjacking of other sites | Only `DEMO_FRAME_ANCESTORS` may frame the pages. |
| Cross-site requests | Cookies stay `SameSite=Strict` by default (the docs on the same registrable domain still work); `X-Requested-With` is required for every change. With `DEMO_COOKIE_SAMESITE=none` the cookies are `Partitioned` and only the CSRF header remains; acceptable only because the account is public. |

Open points for the review: per-visitor mailboxes (instead of one shared one) would remove the
"visitors see each other" risk at the cost of provisioning; the hourly reset drops everyone's
session at once; Tika, when enabled, parses only the seed's own attachments (uploads are
refused), but it is still a large Java service on the same network.
