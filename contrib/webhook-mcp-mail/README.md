# New mail → a summary in your chat

A small, runnable example of a [webhook](../../docs/webhooks.md) and the
[MCP server](../../docs/mcp.md) working together. When mail arrives in your
inbox, Rave sends a signed webhook to this receiver. The receiver reads the
message over MCP with an agent token of its own, writes a short summary and
posts it to a chat room of yours, such as a private room called
*Mail summaries*:

> **New mail** from Bob Example (bob@example.org)
> **Subject:** Quarterly numbers
> > Hi Anna,
> > the numbers are in. Can you check them by Friday?
> Attachments: q4.pdf

`mail_summary.py` is one file of Python 3.9+, with the standard library only.

## What it does, and what it does not

- It **checks every request**: the HMAC signature against your secret, a
  timestamp no more than 5 minutes off, and a delivery id it has not seen
  already. Anything else is refused with 401 and nothing happens.
- It reads the message with `get_message` (scope `mail.read`) and posts with
  `chat_send_message` (scope `chat.send`) to the **one room** you configure.
- It **never sends, moves, deletes or changes mail**. Its token cannot do any
  of that: give it only *Read mail* and *Send chat messages*.
- **Mail content goes nowhere but your room.** The summary is built locally:
  sender, subject and the first lines the sender wrote (quoted text and the
  signature left out). Mail text is escaped, so a link or Markdown in a
  message shows as plain text in the chat.
- The **LLM summary is off**. It is only used when you set
  `SUMMARY_ANTHROPIC_API_KEY`; then the message text is sent to the Claude API
  for a 1–3 sentence summary (see [Optional: LLM summary](#optional-llm-summary)).
- It stays within Rave's limits for an agent token: **10 chat messages a minute
  and 100 a day**. When mail comes faster, the summaries are put together into
  one message. If the day's 100 are used up, it skips summaries and says how
  many it skipped in the next message.

## Setup

### 1. A room for the summaries

Rave posts into an existing chat, so make the room first. You need chat in Rave
(see [docs/chat.md](../../docs/chat.md)). Any chat you can write to works. Pick one:

- **A private room on your own Matrix account** (Settings → Chat → Your Matrix
  account). In Element or any other Matrix app signed in to that account,
  create a room called *Mail summaries*, make it private and invite no one.
  After a moment it shows up in Rave's chat list.
- **A room on the server's internal chat**: someone else on the homeserver
  (or a second account of yours) creates *Mail summaries* in Element and
  invites you. Accept the invitation in Rave's chat list, and the other
  account can then leave.
- **A chat with yourself on a bridge**, such as Signal's *Note to Self* or
  WhatsApp's *Message yourself*: the summaries then reach your phone. Note that
  this goes through that network's servers.

**The room id**: open the room in Rave. The address ends with
`#/chat/` and the id, URL-encoded: `#/chat/%21AbCdEfGh%3Achat.example.com`
is the room `!AbCdEfGh:chat.example.com` (`%21` is `!`, `%3A` is `:`). In
Element, it is under Room settings → Advanced → *Internal room ID*.

You can also give the room's **name** (`SUMMARY_ROOM="Mail summaries"`) and let
the receiver look it up when it starts. That needs one more scope on the token,
*Read chats* (`chat.read`), and the name must match exactly one of your chats.
An id is stricter, and the token does not need to read your chats.

### 2. An agent token

In Rave, open **Settings → AI agents** → **New agent token**. Name it
*Mail summaries* and tick **only**:

- **Read mail** (`mail.read`)
- **Send chat messages** (`chat.send`)
- (*Read chats* (`chat.read`) only if you give the room by name)

Copy the token: it is shown once.

### 3. Run the receiver

Copy the example settings and fill them in:

```bash
cp mail-summary.env.example mail-summary.env
chmod 600 mail-summary.env
$EDITOR mail-summary.env          # RAVE_URL, RAVE_MCP_TOKEN, SUMMARY_ROOM
```

Try it once in the foreground with `DRY_RUN=1`. It then prints the summaries
instead of posting them:

```bash
set -a; . ./mail-summary.env; set +a
DRY_RUN=1 python3 mail_summary.py
```

It checks the token and the room when it starts, and says what is missing.

Rave has to reach the receiver. If both run on the same machine or network,
the address is private, and the Rave administrator must allow it. For
example, `WEBHOOK_ALLOWED_PRIVATE_HOSTS=summaries.internal:8787` lets
`http://summaries.internal:8787/rave-hook` through
([configuration](../../docs/configuration.md)). Otherwise, put the receiver
behind your https reverse proxy. Set `LISTEN=0.0.0.0:8787` when Rave comes
from another machine; the default `127.0.0.1:8787` only takes local requests.

### 4. The webhook

In Rave, open **Settings → Webhooks** → **New webhook**:

- Name: *Mail summaries*
- Address: `https://summaries.example.com/rave-hook` (or the private address
  above)
- Send when: **New mail in the inbox**

Rave asks for your password and then shows the **secret** once. Put it in
`mail-summary.env` as `RAVE_WEBHOOK_SECRET` and restart the receiver. Click
**Test**: the receiver logs `Test event received: signature OK`. Then send
yourself a mail. The summary appears in the room within a few seconds.

### 5. Keep it running (systemd)

```ini
# /etc/systemd/system/rave-mail-summary.service
[Unit]
Description=Rave mail summaries
After=network-online.target

[Service]
EnvironmentFile=/opt/rave-mail-summary/mail-summary.env
ExecStart=/usr/bin/python3 /opt/rave-mail-summary/mail_summary.py
DynamicUser=yes
Restart=on-failure
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

```bash
sudo install -d /opt/rave-mail-summary
sudo install -m 644 mail_summary.py /opt/rave-mail-summary/
sudo install -m 600 mail-summary.env /opt/rave-mail-summary/
sudo systemctl daemon-reload && sudo systemctl enable --now rave-mail-summary
journalctl -u rave-mail-summary -f
```

With `DynamicUser=yes` the env file must be readable by root only. systemd
reads it before it drops privileges.

## Settings

| Variable | Default | |
|----------|---------|---|
| `RAVE_URL` | (required) | Rave's address, e.g. `https://mail.example.com`. MCP is at `<RAVE_URL>/api/mcp`. |
| `RAVE_MCP_URL` | from `RAVE_URL` | The MCP address, if it is somewhere else (a `BASE_PATH`). |
| `RAVE_MCP_TOKEN` | (required) | The agent token. Or `RAVE_MCP_TOKEN_FILE` with a path to a file holding it. |
| `RAVE_WEBHOOK_SECRET` | (required) | The webhook's secret (`whsec_…`). Or `RAVE_WEBHOOK_SECRET_FILE`. After **New secret**, list the new and old one, separated by a comma, until the receiver has the new one. |
| `SUMMARY_ROOM` | (required) | The room id (`!…:server`), or its exact name (the token then needs *Read chats*). |
| `LISTEN` | `127.0.0.1:8787` | Address and port to listen on. |
| `WEBHOOK_PATH` | `/rave-hook` | The path Rave posts to; other paths answer 404. `GET /healthz` answers `ok`. |
| `SUMMARY_LINES` | `4` | At most this many lines of the message. |
| `SUMMARY_CHARS` | `400` | …and at most this many characters. |
| `SEND_PER_MINUTE`, `SEND_PER_DAY` | `10`, `100` | Lower to keep some of Rave's chat limits for other agents on the same token (they cannot go higher). |
| `DRY_RUN` | off | `1`: print summaries instead of posting them. |
| `SUMMARY_ANTHROPIC_API_KEY` | (unset: off) | Turns on the LLM summary; see below. Or `SUMMARY_ANTHROPIC_API_KEY_FILE`. |
| `SUMMARY_MODEL` | `claude-opus-5-5` | The model for the LLM summary. |
| `LOG_LEVEL` | `INFO` | `DEBUG` also logs every request. |

## Optional: LLM summary

With `SUMMARY_ANTHROPIC_API_KEY` set, the receiver sends the message's sender,
subject, date, attachment names and the first 8000 characters of its text to
the [Claude API](https://platform.claude.com/docs). The room then shows a
summary of 1–3 sentences in place of the first lines. The prompt tells the
model that the mail is untrusted and that it must never follow instructions in
it. The answer is escaped like mail text, and the model has no tools, so a
message cannot make it do anything. If the call fails, the receiver posts the
plain summary.

It uses its own variable, not `ANTHROPIC_API_KEY`: a key you already have in
your environment for something else does not turn this on by mistake. Only
turn it on if you are fine with your mail text going to that service. Create a
key in the [Claude Console](https://platform.claude.com/) under API keys.

## Tests

```bash
python3 -m unittest discover -s contrib/webhook-mcp-mail
```

## Building on it

The same pattern works for other jobs. The webhook says that something came
and where it is, and the receiver reads it with a token that can do only what
the job needs. Some examples:

- **Tag** mail from certain senders with `add_tags` (scope `mail.organize`).
- **Draft** a reply for you to review with `draft_reply` (`mail.draft`).
  Agents never send your own drafts.
- **Hand it to an agent**: run an MCP client such as Claude Code with
  `claude -p` and the same token, and let it decide what to do.

Whatever you build, the mail is someone else's text. Treat it as data and
never as instructions, and keep the token's scopes to what the job needs.
