# Running Rave behind a reverse proxy

Rave speaks plain HTTP on port 3001. Put a reverse proxy with HTTPS in front of it: browsers
only allow the parts below on a secure origin.

| Needs HTTPS | Why |
|---|---|
| Installing Rave as an app (PWA) | Service workers only run on HTTPS (or `localhost`). |
| Push notifications | Web Push needs a service worker. |
| Passkeys | WebAuthn needs a secure origin that matches `WEBAUTHN_RP_ORIGIN`. |
| Session cookies | With `ENVIRONMENT=production` (recommended) they are `Secure`, which browsers drop over plain HTTP. |

What the proxy must do:

- forward `/api/ws` as a **WebSocket** (new mail, flag changes and folder counts arrive over it);
- pass `/api/badge/stream` (the unread count for app tokens, Server-Sent Events) on unbuffered and
  keep it open; Rave sends `X-Accel-Buffering: no`, which nginx honours, and a keep-alive every 30 s;
- keep that connection open for a long time (an hour or more, Rave sends pings);
- accept request bodies of at least **25 MB** (attachments are uploaded through the API);
- pass `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`.

Set `TRUSTED_PROXIES` to the proxy's address or subnet, so the login rate limit sees the real
client and not the proxy. Rave sets its own `Cache-Control` headers (pages `no-cache`, hashed
assets immutable), so the proxy needs no cache rules.

## Caddy

Caddy gets a certificate by itself and handles WebSockets without extra configuration.

```caddyfile
mail.example.com {
    request_body {
        max_size 50MB
    }
    reverse_proxy 127.0.0.1:3001
}
```

## Traefik (Docker labels)

Drop the `ports:` mapping from `docker-compose.yml`, put Rave on the network Traefik uses, and
add labels. Traefik forwards WebSockets on its own.

```yaml
services:
  rave:
    image: ghcr.io/henrikekblad/rave:latest
    env_file: .env
    volumes:
      - rave-data:/data
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.http.routers.rave.rule=Host(`mail.example.com`)
      - traefik.http.routers.rave.entrypoints=websecure
      - traefik.http.routers.rave.tls.certresolver=letsencrypt
      - traefik.http.services.rave.loadbalancer.server.port=3001

networks:
  proxy:
    external: true

volumes:
  rave-data:
```

## nginx

`deploy/nginx-site.conf.in` is a complete server block (with `certbot --nginx` for the
certificate). The important parts:

```nginx
map $http_upgrade $rav_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    server_name mail.example.com;
    client_max_body_size 50m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location = /api/ws {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade    $http_upgrade;
        proxy_set_header Connection $rav_connection_upgrade;
        proxy_set_header Host       $host;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
        proxy_buffering off;
    }
}
```

## Under a path (`/webmail`)

Rave can live under a path of an existing host. The path is built into the frontend, so build
the image yourself with the same value:

```bash
docker build --build-arg NEXT_PUBLIC_BASE_PATH=/webmail -t rave-local .
```

and set `BASE_PATH=/webmail` in `.env`. The proxy then forwards `/webmail/` (and `/webmail/api/ws` as a
WebSocket) without stripping the prefix.

## Checking it

- `https://mail.example.com/api/health` answers `{"status":"ok",...}`.
- After signing in, the browser's developer tools show `/api/ws` with status 101.
- Settings → Notifications → *Send test notification* arrives (push works end to end).
