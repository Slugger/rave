# Searching inside attachments

Rave's own search index (Tantivy) can hold the text of attachments: PDFs, Word/Excel/PowerPoint
(old and new formats), OpenDocument, RTF, plain text, CSV, HTML and attached e-mails. The text is
extracted by an [Apache Tika](https://tika.apache.org/) server that Rave calls itself. With it,
Rave's index covers the whole mailbox, and the mail server no longer needs its own full-text index
(Dovecot FTS) for Rave.

Without `TIKA_URL`, attachment **names** are still indexed; their contents are not, and search
keeps asking the mail server (Dovecot FTS) for what Rave's index lacks.

## Running Tika

Tika is a separate HTTP service; Rave sends it one attachment at a time. The official image is
enough (without OCR, scanned PDFs without a text layer give no text; see [OCR](#ocr)):

```bash
docker run -d --name tika --restart unless-stopped -p 127.0.0.1:9998:9998 apache/tika
```

or next to Rave in `docker-compose.yml`:

```yaml
services:
  tika:
    image: apache/tika
    restart: unless-stopped
    # No ports: only Rave talks to it, over the compose network.
  rave:
    environment:
      TIKA_URL: http://tika:9998
```

Keep Tika off the internet: it parses untrusted files and has no authentication. Check it with
`curl http://localhost:9998/version`.

## Settings

| Variable | Default | Description |
|---|---|---|
| `TIKA_URL` | none | Tika server, e.g. `http://tika:9998`. Unset: attachment contents are not indexed. |
| `TIKA_MAX_BYTES` | `20971520` (20 MB) | Largest attachment (decoded) sent to Tika; bigger ones are skipped. |
| `TIKA_TIMEOUT_SECS` | `30` | How long Tika may take for one attachment. |
| `TIKA_CONTENT_TYPES` | see below | Comma-separated content types sent to Tika; `type/prefix*` matches a prefix. |
| `TIKA_OCR` | `false` | Tika has OCR: scanned pages are read and images are sent (see [OCR](#ocr)). Makes `TIKA_TIMEOUT_SECS` default to 60. |
| `TIKA_MIN_IMAGE_BYTES` | `30720` (30 KB) | Smaller images are never sent (logos, signatures). |
| `TIKA_GENERATION` | `0` | Raise to read again every attachment that gave no text. |
| `SERVER_SEARCH` | `auto` | When search also asks the IMAP server (Dovecot FTS): `auto` until Rave's index covers the mailbox, `always`, or `off`. |

The default types are `application/pdf`, `application/msword`, `application/vnd.ms-excel`,
`application/vnd.ms-powerpoint` (and `application/vnd.ms-word*`, `-excel*`, `-powerpoint*`),
`application/vnd.openxmlformats-officedocument.*`, `application/vnd.oasis.opendocument.*`,
`application/rtf`, `text/rtf`, `text/plain`, `text/csv`, `text/html` and `message/rfc822`.
Attachments sent as `application/octet-stream` are judged by their file name (`.pdf`, `.docx`,
`.xlsx`, `.odt`, `.eml`, ...). Archives, audio and video are never sent; images only with
`TIKA_OCR` (or when listed in `TIKA_CONTENT_TYPES`), and never below `TIKA_MIN_IMAGE_BYTES`.

Rave reads attachments when it fetches message bodies for the index, which needs **Settings →
Search → Search indexing: Full text** (the deep indexer). It is on for new users; users who had
Rave before December 2026 and never turned it on still have it off.

## How it works

- **New mail.** The deep indexer fetches a message, caches its body, and sends the attachments on
  the allow-list to Tika. Their text goes into the search index (fields `attachment_text` and
  `attachment_names`), at most 1 MB of text per message. The text is not stored in the SQLite
  cache.
- **Mail indexed before.** A background backfill goes through messages whose body is already
  cached and that have attachments, newest first, about 20 seconds per sync cycle, and only once
  the deep indexer has no bodies left (so new mail always comes first). It fetches only the
  attachment parts Tika reads (`BODY.PEEK[2]`, ...), not the whole message. Its progress is kept
  per message in the database (V068), so it carries on after a restart.
- **Failures.** A file Tika cannot read (encrypted, corrupt: HTTP 422/415) is skipped for good.
  A timeout or a Tika error (500) is tried again after 15 minutes, 1 hour and 4 hours, then given
  up. When Tika is unreachable (connection refused, 503), attachment reading pauses for everyone
  (1 minute, doubling up to 30 minutes) while bodies are still indexed; nothing is counted
  against the messages, and the backfill picks them up when Tika is back.
- **Upgrading.** The index gets new fields, which Tantivy cannot add to an existing index: on
  the first start, each user's index is recreated and refilled from the cache in the background
  (Settings → Server → Status shows *Rebuilding*), then the attachment backfill reads every
  attachment again. Until the rebuild is done search may miss mail; until the backfill is done,
  attachment text is partly missing and `SERVER_SEARCH=auto` keeps asking the mail server.
- **Rebuild search index** (Settings → Server → Status) clears the index, refills it from the
  cache (attachment names included) and starts the attachment backfill over.

## OCR

A PDF from a scanner or a photographed receipt has no text layer. A Tika with Tesseract (the
`apache/tika:<version>-full` image, plus language data) can read it. The Rave stack has this as
an option, with Swedish and the other languages installed at build time: see
[deploy/stack/README.md, "OCR for scanned attachments"](../deploy/stack/README.md#ocr-for-scanned-attachments).
With your own Tika, give it a config like the stack's `tika/tika-config-ocr.xml` (PDF
`ocrStrategy=auto`, the Tesseract languages) and set `TIKA_OCR=true` for Rave.

What `TIKA_OCR` changes in Rave:

- Rave no longer sends `X-Tika-OCRskipOcr: true`, so Tika runs OCR on PDF pages without text.
- JPEG, PNG and TIFF attachments (`.jpg`, `.png`, `.tif` when sent as `application/octet-stream`)
  go to Tika from `TIKA_MIN_IMAGE_BYTES` up. Images shown inline that are large enough go too:
  phones and Apple Mail put attached photos inline. WebP is not sent (Tika has no OCR for it).
- `TIKA_TIMEOUT_SECS` defaults to 60: a scanned page takes Tesseract about 2 s.

It is one switch rather than image types in `TIKA_CONTENT_TYPES` because the OCR header has to
change with it, that list replaces the defaults (you would repeat them all), and Rave keys
"read again" on it (below).

Plan for the memory: Tesseract runs outside Tika's Java heap; the stack gives the Tika container
2.5 GB with OCR (1.5 GB was not enough on large scans).

**Reading mail again.** Each user's database notes the setup attachments were read with: OCR on
or off, the types, `TIKA_MAX_BYTES`, `TIKA_MIN_IMAGE_BYTES` and `TIKA_GENERATION` (table
`attachment_recheck`, V073). When it differs, the background backfill first goes through the
messages with attachments, 2000 per sync cycle from the database alone (no IMAP, no Tika), and
queues again each one that was given up on, or whose attachment list holds more attachments
Tika would read now than gave text (a scan that gave none, an image that was not sent). The
place is kept, so it resumes after a restart; with the setup unchanged it does nothing. The
backfill then reads those messages like any other, but attachments that already have text in the
index keep it and are not fetched or sent again. A database from before this change counts as
read without OCR, so upgrading and turning OCR on at once works too. Text PDFs whose scanned
pages gave nothing (the PDF as a whole gave text) are not found this way; *Rebuild search index*
reads everything again.

## Searching

- A plain word matches attachment text and names as well as subject, body and addresses (an
  attachment hit ranks below a hit in the message itself).
- `filename:offert` finds attachments by name only (`filename:"offert 2024"` for several words).
  It is answered from Rave's index alone.
- A result that matched in an attachment says so: *Match in attachment: offert.pdf* (Swedish:
  *Träff i bilaga: offert.pdf*), with the text around the match and the search terms marked.
  That text comes from an untrusted file and is shown as plain text: the server sends the marks
  as ranges over the text, never as HTML.

## Status

Settings → Server → Status, under Storage:

- **Attachment contents**: *Tika connected* / *Tika unreachable* / *Off*, whether OCR is on,
  how many messages with attachments have been read, how many attachments are in the index, and
  how many failed or wait for another try. After the setup changed, also how far the look for
  attachments to read again has come (*120 of 400 messages checked, 7 queued*).
- **Mail server search**: *In use* while Rave's index is still being filled, *Not needed* once it
  covers the mailbox (with `SERVER_SEARCH=auto`).

The logs show `Attachment backfill cycle` (messages per cycle), `Attachments queued to be read
again after the Tika setup changed` and `Tika unreachable; attachment indexing paused`.

## Switching off Dovecot FTS

Once Rave's index covers the mailbox, the mail server's FTS only costs CPU and disk for Rave.
Before turning it off:

1. Set `TIKA_URL` and restart Rave. Every user whose search should keep working has *Search
   indexing: Full text* on.
2. Wait for Settings → Server → Status to show **Mail server search: Not needed** for each user
   (all bodies indexed, every message with attachments read; a few may be listed as *could not
   be read*). In the logs, `Attachment backfill cycle` lines stop.
3. Search for a word that only occurs inside a PDF and check that the result says *Match in
   attachment*.

Then, in Dovecot (2.4 syntax, see [mail-server.md](mail-server.md)):

```
mail_plugins {
  # fts = yes            <- remove
  # fts_flatcurve = yes  <- remove
}
# fts_autoindex = yes            <- remove
# fts_search_add_missing = yes   <- remove
# fts flatcurve { }              <- remove
# fts_decoder_driver = tika      <- remove (and fts_decoder_tika { })
```

`doveadm reload` (or restart Dovecot), then remove the index files, which live in each mailbox's
index directory as `fts-flatcurve` folders:

```bash
doveadm fts flatcurve remove -A '*'      # while the plugin is still loaded, or:
find /var/vmail -type d -name 'fts-flatcurve' -prune -exec rm -rf {} +
```

(adjust the path to your `mail_location`/`mail_index_path`; check what the `find` matches without
`-exec` first).

With `SERVER_SEARCH=auto` Rave stops asking the server by itself; `SERVER_SEARCH=off` makes sure
it never does (useful if a user has *Headers only* indexing, where Rave would otherwise fall back
to the server's now unindexed, slow search).

**What other mail programs lose.** Dovecot then answers `SEARCH BODY`/`TEXT` by reading every
message: Thunderbird's or a phone's server-side search becomes slow on a large mailbox, and
nothing searches inside attachments any more. Programs that search their own local copy
(Thunderbird with offline folders, Apple Mail) are not affected. Keep FTS if other clients rely on
server search.
