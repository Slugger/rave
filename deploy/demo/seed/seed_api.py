#!/usr/bin/env python3
"""Fill the demo's Rave data through its API, after Dovecot has the seed Maildir.

    python3 seed_api.py --url http://127.0.0.1:3011 --dir OUT [--timeout 900]

Signs in to the demo account (POST /api/auth/demo), keeps a WebSocket open
so Rave syncs and indexes the mailbox, creates the contacts and calendar
events from OUT/contacts.json and OUT/calendar.json (written by generate.py),
checks the identity's display name (DEMO_NAME), waits until the search index covers the
mailbox, names and colours the tags Rave made from the Maildir's keywords
(OUT/tags.json), and signs out. Python standard library only; talks to Rave over
plain HTTP on the host (Rave's published loopback port).

With --chat-hs (the demo's own homeserver), it also turns chat on for the demo
login (POST /api/chat/connect/internal), fills it with chat_seed.py while
Rave is connected (so Rave receives every event and counts the unread ones),
and waits until Rave lists the seeded rooms.
"""

import argparse
import base64
import datetime
import json
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request


class Rave:
    def __init__(self, url):
        self.url = url.rstrip("/")
        self.cookies = {}
        self.account = None

    def request(self, method, path, body=None, ok=(200, 201, 202, 204)):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.url + "/api" + path, data=data, method=method)
        req.add_header("X-Requested-With", "XMLHttpRequest")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        if self.cookies:
            req.add_header("Cookie", "; ".join(f"{k}={v}" for k, v in self.cookies.items()))
        if self.account:
            req.add_header("X-Active-Account", self.account)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                status, headers, raw = resp.status, resp.headers, resp.read()
        except urllib.error.HTTPError as e:
            status, headers, raw = e.code, e.headers, e.read()
        for c in headers.get_all("Set-Cookie") or []:
            name, _, rest = c.partition("=")
            value = rest.split(";", 1)[0]
            if value:
                self.cookies[name.strip()] = value
            else:
                self.cookies.pop(name.strip(), None)
        if status not in ok:
            raise RuntimeError(f"{method} {path}: {status} {raw[:300]!r}")
        return json.loads(raw) if raw else None

    def websocket(self, stop):
        """Hold /api/ws open (Rave syncs while a client is connected)."""
        u = urllib.parse.urlsplit(self.url)
        host, port = u.hostname, u.port or 80
        key = base64.b64encode(os.urandom(16)).decode()
        cookie = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
        while not stop.is_set():
            try:
                s = socket.create_connection((host, port), timeout=30)
                s.sendall(
                    (
                        f"GET /api/ws HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\n"
                        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
                        f"Origin: {self.url}\r\nCookie: {cookie}\r\n\r\n"
                    ).encode()
                )
                head = s.recv(4096)
                if b" 101 " not in head.split(b"\r\n", 1)[0]:
                    raise RuntimeError(head[:200])
                s.settimeout(5)
                while not stop.is_set():
                    try:
                        if not s.recv(65536):
                            break
                    except socket.timeout:
                        pass
                s.close()
            except Exception as e:  # reconnect: Rave may still be starting
                print(f"  websocket: {e}", file=sys.stderr)
                stop.wait(3)


def name_tags(rave, out_dir):
    """The Maildir carries the tags' keywords (generate.py); listing the tags
    makes Rave create a tag for each keyword in its cache, named after the
    keyword. Give them their names and colours (renaming keeps the keyword)."""
    with open(os.path.join(out_dir, "tags.json")) as f:
        wanted = json.load(f)
    tags = {t["keyword"].lower(): t for t in rave.request("GET", "/tags")["tags"]}
    done = 0
    for w in wanted:
        tag = tags.get(w["keyword"].lower())
        if tag is None:
            print(f"  tag {w['name']!r}: no messages with keyword {w['keyword']!r} synced", file=sys.stderr)
            continue
        if (tag["name"], tag["color"]) != (w["name"], w["color"]):
            rave.request("PUT", f"/tags/{urllib.parse.quote(tag['id'], safe='')}",
                         {"name": w["name"], "color": w["color"], "branch": False})
        done += 1
        print(f"  tag {w['name']}: {tag.get('message_count')} messages")
    print(f"named {done} of {len(wanted)} tags")


def seed_tasks(rave):
    """A few example tasks in Rave's own default list, due around today."""
    lists = rave.request("GET", "/tasks/lists")["lists"]
    home = lists[0]["id"]
    work = rave.request("POST", "/tasks/lists", {"name": "Work", "color": "green"})["id"]
    day = lambda n: (datetime.date.today() + datetime.timedelta(days=n)).isoformat()
    report = rave.request("POST", "/tasks", {"list_id": work, "title": "Quarterly report", "notes": "Figures from the budget mail; ask finance for Q3.", "due": day(3), "due_all_day": True, "priority": 1})
    for title in ("Collect the figures", "Draft the summary"):
        rave.request("POST", "/tasks", {"list_id": work, "title": title, "parent_id": report["id"]})
    rave.request("POST", "/tasks", {"list_id": work, "title": "Book the meeting room", "due": day(1) + "T10:00", "due_all_day": False, "due_zone": "Europe/Stockholm", "reminder_minutes": 15})
    rave.request("POST", "/tasks", {"list_id": home, "title": "Renew the library card", "due": day(-1), "due_all_day": True})
    rave.request("POST", "/tasks", {"list_id": home, "title": "Buy a birthday present", "due": day(6), "due_all_day": True, "priority": 5})
    done = rave.request("POST", "/tasks", {"list_id": home, "title": "Water the plants"})
    rave.request("PATCH", f"/tasks/{done['id']}", {"completed": True})
    print("created example tasks")


def seed_chat(rave, args):
    """Chat on for the demo login, chat_seed.py's rooms, then wait until Rave
    lists them (with their unread counts)."""
    # Next to this script (python -I leaves the script's directory off the path).
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import chat_seed

    # The homeserver may still be starting.
    for attempt in range(30):
        try:
            user_id = rave.request("POST", "/chat/connect/internal", {})["user_id"]
            break
        except RuntimeError as e:
            if attempt == 29:
                raise
            print(f"  chat: {e}; trying again", file=sys.stderr)
            time.sleep(3)
    print(f"chat on as {user_id}")
    # Rave's client signs in and makes its first sync in the background.
    for _ in range(60):
        state = rave.request("GET", "/chat/state")
        if state.get("connected"):
            break
        time.sleep(2)
    else:
        sys.exit("chat did not connect")
    argv = ["--hs", args.chat_hs, "--user", user_id, "--name", args.name, "--state", args.chat_state]
    if args.chat_admin_password_file:
        argv += ["--admin-password-file", args.chat_admin_password_file]
    if args.chat_end_date:
        argv += ["--end-date", args.chat_end_date]
    if chat_seed.main(argv) != 0:
        sys.exit("chat_seed failed")
    deadline = time.time() + args.timeout
    seen, stable = -1, 0
    while time.time() < deadline:
        rooms = rave.request("GET", "/chat/rooms").get("rooms", [])
        unread = sum(1 for r in rooms if r.get("unread"))
        print(f"  chat: {len(rooms)} rooms, {unread} unread")
        # The list has stopped growing for three looks in a row.
        stable = stable + 1 if len(rooms) == seen and rooms else 0
        seen = len(rooms)
        if stable >= 3:
            return
        time.sleep(5)
    print("chat rooms still changing at the timeout; the snapshot is taken anyway", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="http://127.0.0.1:3011")
    ap.add_argument("--dir", required=True, help="generate.py's output (contacts.json, calendar.json)")
    ap.add_argument("--name", default="Alex Morgan")
    ap.add_argument("--timeout", type=int, default=900, help="seconds to wait for the first sync")
    ap.add_argument("--settle", type=int, default=60, help="seconds to let indexing finish after it")
    ap.add_argument("--chat-hs", help="the demo homeserver's client API (e.g. http://matrix:8008): seed chat too")
    ap.add_argument("--chat-admin-password-file", help="chat-config's secrets/admin_password (registers chat_seed's appservice)")
    ap.add_argument("--chat-state", default="/tmp/chat-seed-state", help="chat_seed.py's state directory")
    ap.add_argument("--chat-end-date", help="ISO time of the newest chat messages (default: now)")
    args = ap.parse_args()

    rave = Rave(args.url)
    for _ in range(60):
        try:
            health = rave.request("GET", "/health")
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("Rave did not answer /api/health")
    if "demo" not in health.get("capabilities", []):
        sys.exit("Rave is not in DEMO_MODE; refusing to seed")

    acc = rave.request("POST", "/auth/demo", {})
    rave.account = acc["account"]["id"]
    print(f"signed in as {acc['account']['email']}")

    stop = threading.Event()
    ws = threading.Thread(target=rave.websocket, args=(stop,), daemon=True)
    ws.start()

    # The identity is named by Rave from DEMO_NAME at the first sign-in
    # (visitors, and so this script, cannot rename it).
    ident = rave.request("GET", "/identities")["identities"]
    default = next((i for i in ident if i.get("is_default")), ident[0] if ident else None)
    if default and default.get("display_name") != args.name:
        print(f"  note: the identity is named {default.get('display_name')!r}, not {args.name!r} (DEMO_NAME)", file=sys.stderr)

    with open(os.path.join(args.dir, "contacts.json")) as f:
        contacts = json.load(f)
    for c in contacts:
        rave.request("POST", "/contacts", c)
    with open(os.path.join(args.dir, "calendar.json")) as f:
        events = json.load(f)
    for e in events:
        rave.request("POST", "/calendar/events", e)
    print(f"created {len(contacts)} contacts, {len(events)} events")
    seed_tasks(rave)
    if args.chat_hs:
        seed_chat(rave, args)

    # Open every folder once (the list fills Rave's cache), then wait until
    # a sync has run and the deep index (bodies) has had time to follow.
    # Without Tika, Rave never reports the index as complete, so: the first
    # sync, then --settle seconds.
    folders = rave.request("GET", "/folders")
    folders = folders.get("folders", []) if isinstance(folders, dict) else folders
    deadline = time.time() + args.timeout
    synced_at = None
    while time.time() < deadline:
        for f in folders:
            try:
                rave.request("GET", f"/folders/{urllib.parse.quote(str(f['id']), safe='')}/messages?limit=50")
            except Exception as e:
                print(f"  {f.get('name')}: {e}", file=sys.stderr)
        status = rave.request("GET", "/status")
        last_sync = status.get("sync", {}).get("last_sync")
        complete = status.get("search", {}).get("index_complete")
        print(f"  last_sync={last_sync} index_complete={complete}")
        if complete:
            break
        if last_sync and synced_at is None:
            synced_at = time.time()
        if synced_at and time.time() - synced_at >= args.settle:
            break
        time.sleep(10)
    else:
        print("no sync before the timeout; the snapshot is taken anyway", file=sys.stderr)

    name_tags(rave, args.dir)

    stop.set()
    rave.request("POST", "/auth/logout", {})
    print("done")


if __name__ == "__main__":
    main()
