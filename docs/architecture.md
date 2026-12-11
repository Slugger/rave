# Rave architecture

Rave is a self-hosted application for mail, calendars, contacts, tasks and chat.
One Rust server serves the static Next.js web app, the HTTP API and the WebSocket
endpoint. The browser, installed PWA and Android app use that same server.

```mermaid
flowchart LR
    Clients["Browser / PWA / Android shell"]
    Proxy["HTTPS reverse proxy"]
    Rave["Rave · Axum<br/>Static web app, API, WebSocket, workers"]
    Mail["Primary IMAP mailbox<br/>Bundled Dovecot or existing server"]
    Providers["Connected mail accounts"]
    SMTP["SMTP submission server<br/>Default, connected account or custom"]
    Data["Rave data directory<br/>SQLite and Tantivy"]
    subgraph Optional["Optional integrations"]
        Tika["Apache Tika"]
        Office["Gotenberg"]
        Matrix["Matrix homeserver"]
        Bridges["Chat bridges"]
        Matrix --- Bridges
    end
    Clients <-->|HTTPS / WSS| Proxy
    Proxy <--> Rave
    Rave <-->|IMAP| Mail
    Rave <-->|IMAP fetch| Providers
    Rave -->|SMTP submission| SMTP
    Rave --- Data
    Rave -->|Extract attachment text| Tika
    Rave -->|Render Office previews| Office
    Rave <-->|Matrix client API| Matrix
```

A reverse proxy such as Caddy can terminate HTTPS and forward web traffic to
Rave. The Android app loads the same web app in a native shell and can receive
notifications through a push relay. Rave handles mailbox operations over IMAP
and sends through the configured SMTP route. With bundled Dovecot, the mailbox
lives in Maildir. With an existing mail server, that server owns the mailbox.

Rave keeps application settings and message metadata in SQLite, caches selected
message bodies, and uses Tantivy for search. Tika supplies attachment text when
configured, and Gotenberg renders Office previews. For chat, Rave connects to
a Matrix homeserver. An internal homeserver can use bridges to bring in rooms
from other networks.

- [Application and data flows](architecture-data-flows.md)
- [Deployment and storage](architecture-deployment.md)
- [Docker stack guide and service-level diagram](../deploy/stack/README.md)
