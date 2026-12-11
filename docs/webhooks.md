# Webhooks

A webhook lets Rave tell a service of yours (Home Assistant, n8n, Node-RED, your own script, an
agent runner) that something happened: new mail in your inbox, or a new chat message. Rave sends
an HTTP `POST` with a small JSON body to an address you choose, signed with a secret only you and
Rave know.

The body says **who, where and when, never the content**: no message text, no attachments, no
chat text. A receiver that should read the message fetches it through the [MCP server](mcp.md)
with its own agent token, which you give only the scopes it needs. The example in
[`contrib/webhook-mcp-mail`](../contrib/webhook-mcp-mail/) does exactly that: it receives the
hook, reads the message over MCP and posts a short summary to a chat room.

Webhooks are per user. Each user sets up their own (up to five) under **Settings → Webhooks**;
there are no server-wide hooks.

## Setting one up

1. Open **Settings → Webhooks** and click **New webhook**.
2. Give it a name and the address to send to (`https://…`). Rave does not follow redirects, so
   give the final address.
3. Tick the events (see [Events](#events)). For chat, choose which messages: those that would
   notify you (your notification settings), direct messages and mentions, or all; and from which
   chat account.
4. Rave asks for your password (and second factor, if you have one), then shows the **secret**
   once. Copy it into the receiver. Rave keeps it encrypted and never shows it again; if it is
   lost, make a new one (**New secret**).
5. Click **Test**: Rave sends a `webhook.test` event at once and shows the answer.

Adding a hook, changing its address, adding events or chat accounts, widening the chat filter,
turning a hook back on and making a new secret all ask for the password again. Renaming,
narrowing, turning off and deleting do not.

**Deliveries** shows the last attempts (status, time taken, error) and recent events, with
**Send again** for one that failed or was dropped.

## Events

| Event | When |
|-------|------|
| `message.received` | New mail arrives in your inbox (including mail Rave fetched from another account into it). Mail that a Sieve filter files into another folder, and mail you move yourself, give no event. |
| `chat.message.received` | A new chat message from someone else (chat must be on). Filtered by the hook's chat setting: `notify` (what would notify you), `direct_or_mention` or `all`; and by account: `main` (this server's chat account and its bridges) and/or `external` (your own Matrix account). |
| `webhook.test` | Only from the **Test** button. |

A hook only announces mail that arrives after it was made. Rave notes the newest message in your
inbox when you add the hook, when you turn it back on and when you add `message.received` to it;
mail at or below that mark never gives an event, even if Rave first sees it later. The first time
Rave loads your inbox, and when the server rebuilds it (a new UIDVALIDITY), Rave sets a new mark
and sends nothing.

When more than 100 new messages arrive at once (an import, a first sync), Rave sends no events for
them and writes one line in the delivery log instead.

New mail is seen while Rave watches your inbox in the background, which it does while it keeps
your mail login (see `BACKGROUND_WATCH` in [configuration](configuration.md)). A user with a mail
webhook stays watched. If the page warns that Rave is not watching your inbox, sign in again.

## The request

```http
POST /your/path HTTP/1.1
Content-Type: application/json
User-Agent: Rave-Webhook/0.13.0
X-Rave-Event: message.received
X-Rave-Delivery: 9b1d4c7e2f0a48d6b3e5a1c8f7d2e604
X-Rave-Attempt: 1
X-Rave-Timestamp: 1797000000
X-Rave-Signature: sha256=5c0f…
```

| Header | Meaning |
|--------|---------|
| `X-Rave-Event` | The event type, as in the body. |
| `X-Rave-Delivery` | This delivery's id: the same on every retry of the event to this hook, so use it to drop duplicates. (`id` in the body is the event's id, the same for all your hooks that get it.) |
| `X-Rave-Attempt` | 1 for the first try, then 2, 3, … |
| `X-Rave-Timestamp` | Unix seconds when this attempt was signed. |
| `X-Rave-Signature` | `sha256=` and the hex HMAC-SHA256 of `<timestamp>.<body>` with the secret. |
| `X-Rave-Signature-Previous` | For 24 hours after **New secret**: the same, signed with the old secret, so you can switch the receiver without missing events. |

### `message.received`

```json
{
  "event": "message.received",
  "id": "3f6a9c1e8b2d4f70a5c3e9b1d7f2a684",
  "sent_at": "2027-01-11T09:20:00Z",
  "login": "anna@example.com",
  "folder": "INBOX",
  "uid": 4711,
  "uid_validity": 1700000000,
  "message_id": "<abc123@mail.example.org>",
  "subject": "Quarterly numbers",
  "from_name": "Bob Example",
  "from_address": "bob@example.org",
  "date_epoch": 1797000000,
  "size": 48213,
  "has_attachments": true,
  "account": null,
  "hook": "wh_8f2c1aQx7z"
}
```

`folder` and `uid` are what the MCP tools `get_message`, `get_thread`, `add_tags` and the like
take. `uid_validity` changes only if the mail server renumbers the folder; check it if you store
UIDs. `subject` is cut at 300 characters. `account` is the address of the other account the mail
was fetched from, or `null` for your own mailbox. `hook` is the hook's id.

### `chat.message.received`

```json
{
  "event": "chat.message.received",
  "id": "c2e8a4f6b0d1937e5a8c2f4b6d0e1a39",
  "sent_at": "2027-01-11T09:21:04Z",
  "login": "anna@example.com",
  "account": "main",
  "room": "!AbCdEfGh:chat.example.com",
  "room_name": "Book club",
  "network": "signal",
  "direct": false,
  "encrypted": true,
  "event_id": "$Qw3rTy…",
  "sender": "@signal_1234:chat.example.com",
  "sender_name": "Bob Example",
  "msgtype": "m.text",
  "has_attachment": false,
  "mention": true,
  "reply_to_own": false,
  "thread": null,
  "reply_to": null,
  "notify": true,
  "ts": 1797000064000,
  "hook": "wh_8f2c1aQx7z"
}
```

Never the text, formatted body or file name. Read the message with `chat_read_messages` (scope
`chat.read`). `ts` is the message's time in milliseconds.

### `webhook.test`

```json
{ "event": "webhook.test", "id": "…", "sent_at": "…", "login": "anna@example.com", "hook": "wh_8f2c1aQx7z" }
```

## Checking the signature

Always check it, on the **raw body** as received (before any JSON parsing), and refuse a timestamp
more than **300 seconds** from your clock: that stops someone who saw one request from sending it
again later. Compare in constant time.

**Python**

```python
import hashlib, hmac, time

def verify(secret: str, headers, body: bytes, window: int = 300) -> bool:
    ts = headers.get("X-Rave-Timestamp", "")
    if not ts.isdigit() or abs(time.time() - int(ts)) > window:
        return False
    mac = hmac.new(secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    expected = "sha256=" + mac
    return any(
        hmac.compare_digest(expected, headers.get(h, ""))
        for h in ("X-Rave-Signature", "X-Rave-Signature-Previous")
    )
```

(Checking `X-Rave-Signature-Previous` as well is only needed while you switch to a new secret
with the old one still configured; most receivers check `X-Rave-Signature` alone.)

**Node.js**

```js
const crypto = require("crypto");

function verify(secret, headers, rawBody, windowSecs = 300) {
  const ts = headers["x-rave-timestamp"];
  if (!/^\d+$/.test(ts || "") || Math.abs(Date.now() / 1000 - Number(ts)) > windowSecs) return false;
  const mac = crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex");
  const a = Buffer.from(`sha256=${mac}`);
  const b = Buffer.from(headers["x-rave-signature"] || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

With Express, take the body with `express.raw({ type: "application/json" })` so `rawBody` is the
bytes Rave signed.

**Go**

```go
func verify(secret string, r *http.Request, body []byte) bool {
	ts := r.Header.Get("X-Rave-Timestamp")
	n, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || math.Abs(float64(time.Now().Unix()-n)) > 300 {
		return false
	}
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(ts + "."))
	m.Write(body)
	want := "sha256=" + hex.EncodeToString(m.Sum(nil))
	return hmac.Equal([]byte(want), []byte(r.Header.Get("X-Rave-Signature")))
}
```

**Home Assistant**: its webhook trigger cannot check a signature. Use a long random webhook id,
keep `local_only: true` when Rave is on the same network, and treat the event only as a nudge
(e.g. turn on a light), or put a small receiver like the contrib example in front of it.

## Answering, retries and turning off

Answer with any `2xx` within 15 seconds; Rave reads at most 4 KiB of the answer and ignores it.
Do the real work after answering, or in the background.

| Answer | What Rave does |
|--------|----------------|
| `2xx` | Delivered. |
| `408`, `425`, `429`, `5xx`, timeout, connection or TLS error | Tries again after 30 s, 2 min, 10 min, 30 min, 1 h, 3 h, 6 h and 12 h (±20 %). A `Retry-After` on `429` and `503` is followed, up to an hour. |
| `410 Gone` | Turns the hook off at once. |
| Other `4xx`, any `3xx` (redirects are not followed) | Gives up on that event after 3 attempts. |

- Events for one hook go out **one at a time, in order**; a hook that is failing holds back only
  its own events. An event not delivered within 24 hours is dropped.
- At most 1000 events wait per hook; beyond that the oldest waiting ones are dropped.
- After **10 failures in a row with no success for 24 hours** Rave turns the hook off and sends you
  a notice (Web Push, if you have it on). Turn it back on from Settings once the receiver works.
- Changing your password pauses all your hooks (`password_changed`): turn on again those you still
  want. An administrator resetting your account pauses them too.
- A hook linked to an agent token is turned off when that token is revoked or loses a scope the
  hook's events need.
- The log keeps 30 days (at most 500 attempts per hook).

## Security

- **Content never leaves in the hook.** Only headers of the mail (sender, subject, size) and the
  chat room and sender. Treat even that as personal data: send chat events only to a service you
  trust, since it learns who writes to you and when.
- **The address must be public and https.** Rave refuses addresses that resolve to private,
  loopback, link-local or cloud metadata ranges, checks again at every connection (so DNS cannot
  be switched afterwards), and does not follow redirects. An administrator can allow some private
  hosts, e.g. Home Assistant on the LAN, with `WEBHOOK_ALLOWED_PRIVATE_HOSTS` (same format as
  `CALENDAR_ALLOWED_PRIVATE_HOSTS`); listed hosts may also use plain http. Link-local and metadata
  addresses stay refused even when listed.
- **Secrets and addresses are encrypted at rest**, with a key of their own (`webhook.key` in the
  data directory). The full address is never shown again after saving (only `scheme://host`), as
  it may hold a token.
- **Re-authentication** guards everything that sends more of your data somewhere new (see
  [Setting one up](#setting-one-up)). Changes are written to the activity log under
  Settings → AI agents → Activity.
- **Limits**: 5 hooks per user, 8 deliveries in flight on the server, one in flight per hook,
  15 s per attempt, one test every 5 seconds per hook.
- The hook is a nudge, not an authorization: a receiver that acts on mail should read it through
  MCP with a token limited to what it does, and treat the mail as untrusted input (it was written
  by someone else).

## For administrators

| Setting | Default | |
|---------|---------|---|
| `WEBHOOKS_ENABLED` | `true` | `false` turns webhooks off for everyone (the tab disappears, nothing is sent). Always off with `DEMO_MODE`. |
| `WEBHOOK_ALLOWED_PRIVATE_HOSTS` | empty | Private hosts hooks may reach, e.g. `homeassistant.internal:8123, 192.168.1.0/24`. |

See [configuration](configuration.md).
