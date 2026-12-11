#!/usr/bin/env python3
"""Make the running demo feel alive: one new chat message (now and then a
short exchange, a reaction or a thread reply) or one new mail per run.
Before each text message its sender is shown typing for a few seconds.

    python3 drip.py --mode chat|mail [options] < state.json > state.json

`demo.sh drip` runs it every few minutes between the hourly resets, in a
throwaway container on one of the demo's internal networks: `chat` reaches
the homeserver (and Rave, for its health), `mail` reaches Dovecot's LMTP
(and Rave). Everything posted is made up: the seeded rooms and people of
chat_seed.py, the mail demo's senders of generate.py, example domains only,
nothing that names a date.

Chat goes through an appservice of its own (`demodrip`, the same kind as
chat_seed.py's `demoseed`), which posts as the ghosts without `?ts=`, so the
messages arrive "now" and Rave counts them unread. Its tokens live in the
state; when the homeserver does not know them (the first run, and after
every reset, since the snapshot predates them) the script registers them
through the admin room with chat-config's `admin_password`.

The state (JSON on stdin, the new one on stdout, kept by demo.sh) holds the
appservice's tokens, the times of the last hour's posts (the hourly cap),
when the drip last posted in each room (never again within a minute) and
the recently used lines (so they do not repeat). On any error the script
writes one line to stderr and still prints the state, with whatever it did
counted, so demo.sh can keep it; it never prints a token or password.
Python standard library only.
"""

import argparse
import datetime as dt
import email.utils
import json
import os
import random
import secrets
import smtplib
import sys
import time
import urllib.error
import urllib.request
from email.message import EmailMessage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chat_seed  # noqa: E402
from chat_seed import MARKER, Matrix, q, register_appservice  # noqa: E402

AS_ID = "demodrip"
HOUR = 3600
# Never twice in the same room within this many seconds.
ROOM_GAP = 60
# How many used lines (chat and mail) are kept out of the next picks.
RECENT = 40

# --- Chat lines ---------------------------------------------------------------
#
# Rooms by key: the seed's names for channels and groups, the other person
# for DMs. A snippet is a list of (who, text): one line is a single message,
# two or three a short exchange posted a few seconds apart. Only the room's
# own members speak, never the demo user (whose messages would not be unread).

ROOMS = {
    # key: (how to find it, weight)
    "dev": (("name", "#dev"), 3),
    "general": (("name", "#general"), 3),
    "family": (("name", "Morgan family"), 3),
    "priya": (("dm", "priya"), 1),
    "nora": (("dm", "nora"), 1),
    "rosa": (("dm", "rosa"), 1),
    "leo": (("dm", "leo"), 1),
    "elin": (("dm", "elin"), 1),
    "mateo": (("dm", "mateo"), 1),
    "hugo": (("dm", "hugo"), 1),
}

LINES = {
    "dev": [
        [("jonas", "Staging build is green again after the dependency bump.")],
        [("maya", "Pushed the updated icon set to the brand kit repo. The 16 px versions are much crisper now.")],
        [("jonas", "Lighthouse on the new navigation: 98 performance, 100 accessibility 🎉")],
        [("jonas", "Heads-up: I'm rotating the staging CMS token, so you may need to sign in again.")],
        [("maya", "The new hero crops look great on the iPad, nice work.")],
        [("noah", "PR for the footer spacing is up, it's a small one."),
         ("jonas", "Looks good, approved 👍")],
        [("noah", "Is anyone else seeing a font flash on the case-study pages, or is it just my cache?"),
         ("jonas", "Probably your cache. Try a hard reload, the preload tag went out with the last deploy.")],
        [("theo", "Can we keep an eye on the contact form after the deploy? Eleanor said one message never arrived."),
         ("jonas", "On it. I'll add logging and send a test through.")],
        [("noah", "Do we lint the CSS in CI or only locally?"),
         ("jonas", "Both now, the CI step came with the last release."),
         ("noah", "Perfect, thanks!")],
        [("maya", "Small thing: the focus ring on the menu button is a bit faint on the dark header."),
         ("jonas", "Good catch, I'll bump the contrast.")],
    ],
    "dev-thread": [
        [("jonas", "Checked again with a clean cache: still fine on Safari ✅")],
        [("maya", "Also fine on Firefox here.")],
        [("noah", "And on my Android phone, the menu folds away nicely now.")],
        [("jonas", "One more small fix went out: the logo no longer shifts while the fonts load.")],
    ],
    "general": [
        [("sam", "There's fresh coffee in the kitchen. The new beans from Copperleaf are excellent ☕")],
        [("ingrid", "Draft copy for the Quillmark catalogue is in the shared folder, comments welcome.")],
        [("theo", "Lovely feedback from Harbor & Finch on the staging site. Well done, everyone!")],
        [("noah", "Lunch walk in ten minutes if anyone wants to join 🚶")],
        [("ingrid", "The printer is out of A3 paper, I've put in an order.")],
        [("sam", "Friendly reminder to log your hours before you leave today 🙏")],
        [("priya", "Has anyone seen the big cutting mat? It's not in the workshop."),
         ("maya", "Behind the plotter, I borrowed it for the mock-ups. Sorry!")],
        [("theo", "The client call moves to the small meeting room, the big one is booked."),
         ("sam", "Noted, I'll move the screen over.")],
        [("jonas", "Someone left a phone charger in the meeting room, it's on my desk now."),
         ("noah", "Mine! Thanks 😅")],
    ],
    "family": [
        [("ruth", "Snow at the cabin again ❄️ Dad has been out to the bird feeder twice already.")],
        [("chris", "Bird count from the kitchen window: two bullfinches and a woodpecker 🐦")],
        [("jamie", "Package arrived, all good 📦 No further comments 🤐")],
        [("ruth", "Has everyone confirmed for the dinner? The restaurant wants the final number."),
         ("jamie", "Confirmed! Two of us.")],
        [("chris", "Why has everyone gone so quiet all of a sudden? 🤔"),
         ("ruth", "No reason at all 😇")],
        [("jamie", "Is anyone driving from the station, or should I book a taxi?"),
         ("ruth", "Dad will pick you up, he insists 🚗"),
         ("chris", "I do insist.")],
    ],
    "priya": [
        [("priya", "Two brick options for Bramble are in the folder. I like B best.")],
        [("priya", "Could you look at the type pairing on the Bramble poster when you have a minute?")],
        [("priya", "Sent the moodboard to Felix, he loves the forest green 🌲")],
    ],
    "nora": [
        [("nora", "Thermos packed, cinnamon buns ordered ☕")],
        [("nora", "Did you see the ice on the lake? Frozen all the way to the jetty now ❄️")],
        [("nora", "Bringing spikes for both of us, the path by the lake is slippery.")],
    ],
    "rosa": [
        [("rosa", "The new boards are up in the shop and customers love them! Thank you 🥐")],
        [("rosa", "Could we add the gingerbread latte to the board? A small sticker would do.")],
    ],
    "leo": [
        [("leo", "Sent the revised posters. I switched the titles to the condensed sans as you suggested.")],
        [("leo", "The gallery loved the new layout 🙌 Thank you for the notes!")],
    ],
    "elin": [
        [("elin", "Jazz evening 🎷 shall we grab dinner before?")],
        [("elin", "I found my old record of that quartet, you have to hear it.")],
    ],
    "mateo": [
        [("mateo", "They've opened registrations for the open studio days. Shall I sign us up?")],
        [("mateo", "Found a cheap train that gets in before lunch 🚆")],
    ],
    "hugo": [
        [("hugo", "Plates for the menu boards are done, the proofs look sharp.")],
        [("hugo", "Heads-up: new paper supplier, same stock. Shouldn't change a thing.")],
    ],
}

EMOJI = ["👍", "❤️", "😂", "🙌", "🎉", "👀", "🔥", "😍"]

# --- Mail ---------------------------------------------------------------------
#
# (key, account, from name, from address, subject, text, list id or None).
# account: "login" (DEMO_USER), "work" (the studio address, as fetched by
# Rave) or "personal" (the Gmail-style address, as forwarded), as
# generate.py routes the same senders.

MAILS = [
    ("grid", "login", "The Grid", "editor@thegrid.example",
     "The Grid: Kerning pairs to check before print",
     "This week in The Grid\n\n"
     "Kerning pairs to check before print\n"
     "AV, To, Ty and the ampersand: a short checklist for the last proof.\n\n"
     "Icons at 16 pixels\n"
     "Why a beautiful icon set turns to mush in a browser tab, and how to fix it.\n\n"
     "Read online: https://thegrid.example/latest\n", "weekly.thegrid.example"),
    ("greenbox", "login", "Greenbox", "box@greenbox.example",
     "This week's box: leeks, mushrooms and the last apples",
     "Hello from the farm!\n\n"
     "This week's box has leeks, chestnut mushrooms, carrots and the last of the apples.\n\n"
     "Recipe idea: a creamy leek and mushroom pie that freezes well.\n\n"
     "Change or pause your box: https://greenbox.example/account\n", "weekly-box.greenbox.example"),
    ("parcel", "login", "Parcelway", "tracking@parcelway.example",
     "Your parcel is on its way",
     "Good news! Your parcel from Pagebound Books is on its way.\n\n"
     "Tracking number: PW{tracking}\n"
     "Delivery to: parcel locker, corner shop\n\n"
     "Track it: https://parcelway.example/track/PW{tracking}\n", None),
    ("parcel-ready", "login", "Parcelway", "tracking@parcelway.example",
     "Your parcel is ready for pick-up",
     "Your parcel has arrived at the parcel locker at the corner shop.\n\n"
     "Tracking number: PW{tracking}\n"
     "Pick-up code: {code}\n\n"
     "It stays in the locker for seven days.\n", None),
    ("commons", "login", "Studio Commons", "community@studiocommons.example",
     "Studio Commons: open studio night",
     "Hi everyone,\n\nAll studios open their doors at the next open studio night, with drinks in the "
     "courtyard. Sign up on the noticeboard by the lift if you want a table for your work.\n\n"
     "Paula, building manager\n", "members.studiocommons.example"),
    ("theo", "work", "Theo Lindqvist", "theo@lumenpine.example",
     "Quick look before the Harbor & Finch call?",
     "Hi Alex,\n\nCould you have a quick look at the staging site before the call with Eleanor? "
     "Mostly the new navigation and the case-study pages. Fifteen minutes is plenty.\n\n"
     "Thanks!\nTheo\n", None),
    ("sam", "work", "Sam Rivera", "sam@lumenpine.example",
     "Receipts for the studio card",
     "Hi Alex,\n\nI'm closing the month on the studio card. Could you send me the receipts for the "
     "train tickets and the print samples when you have a moment?\n\nThanks,\nSam\n", None),
    ("pixelhaus", "work", "Pixelhaus", "updates@pixelhaus.example",
     "What's new in Pixelhaus: shared colour libraries",
     "Keep a palette in one place and use it in every file.\n\n"
     "Shared colour libraries are now available on every team plan. Open the Libraries panel to "
     "get started.\n\nhttps://pixelhaus.example/whats-new\n", "product-updates.pixelhaus.example"),
    ("nora", "personal", "Nora Sandberg", "nora.sandberg@example.org",
     "Photos from the lake",
     "Hi!\n\nI finally sorted the photos from our last walk by the lake. The ones by the jetty came "
     "out really well. Shared album: https://photos.example.org/album/lake\n\nSee you soon,\nNora\n", None),
]


def log(msg):
    print("drip: " + msg, file=sys.stderr, flush=True)


def check_health(url):
    """Rave answers and is in DEMO_MODE."""
    with urllib.request.urlopen(url.rstrip("/") + "/api/health", timeout=5) as resp:
        h = json.load(resp)
    if "demo" not in h.get("capabilities", []):
        raise RuntimeError("Rave does not report DEMO_MODE")


def pick_snippet(rng, options, recent, prefix):
    """A snippet not used lately (any, if all were)."""
    fresh = [(i, s) for i, s in enumerate(options) if f"{prefix}:{i}" not in recent]
    i, s = rng.choice(fresh or list(enumerate(options)))
    return f"{prefix}:{i}", s


class Chat:
    def __init__(self, args, state):
        self.args = args
        self.state = state
        self.user = "@%s:%s" % (args.user.split("@")[0].lower(), args.server_name)
        a = state.get("appservice")
        if not a:
            a = state["appservice"] = {"as_token": secrets.token_hex(24), "hs_token": secrets.token_hex(24)}
        self.a = a
        self.m = Matrix(args.hs, args.server_name, a["as_token"])
        self.P = chat_seed.people()
        self.bots = {self.m.mxid(n + "bot") for n in chat_seed.NETWORKS}

    def mxid(self, who):
        return self.m.mxid(self.P[who].local)

    def ensure_appservice(self):
        """The homeserver knows our tokens; else register them (the first
        run, and after each reset: the snapshot predates them)."""
        try:
            self.m.call("GET", "/_matrix/client/v3/account/whoami", query={"user_id": self.user})
            return
        except RuntimeError as e:
            if " 401 " not in str(e) and " 403 " not in str(e):
                raise
        if not self.args.admin_password_file:
            raise RuntimeError("the appservice is not registered and there is no admin password")
        with open(self.args.admin_password_file) as f:
            register_appservice(self.m, self.a, f.read().strip(), as_id=AS_ID)
        log("appservice registered")
        self.m.call("GET", "/_matrix/client/v3/account/whoami", query={"user_id": self.user})

    def rooms(self):
        """key → (room id, joined members) for the seeded rooms we know."""
        found = {}
        wanted_dm = {self.mxid(v): k for k, ((how, v), _) in ROOMS.items() if how == "dm"}
        wanted_name = {v: k for k, ((how, v), _) in ROOMS.items() if how == "name"}
        joined = self.m.call("GET", "/_matrix/client/v3/joined_rooms", query={"user_id": self.user})["joined_rooms"]
        for rid in joined:
            state = self.m.call("GET", f"/_matrix/client/v3/rooms/{q(rid)}/state", query={"user_id": self.user})
            if not any(ev.get("type") == MARKER for ev in state):
                continue
            name = next((ev["content"].get("name") for ev in state
                         if ev.get("type") == "m.room.name" and ev.get("state_key") == ""), None)
            members = {ev["state_key"] for ev in state if ev.get("type") == "m.room.member"
                       and ev.get("content", {}).get("membership") == "join"}
            if name and name in wanted_name:
                found[wanted_name[name]] = (rid, members)
            elif not name:
                # A DM: the demo user, one person and, if bridged, the bridge bot.
                people = {u for u in members - {self.user} if u not in self.bots}
                if len(people) == 1 and next(iter(people)) in wanted_dm:
                    found[wanted_dm[next(iter(people))]] = (rid, members)
        return found

    def recent_events(self, rid, limit=40):
        return self.m.call("GET", f"/_matrix/client/v3/rooms/{q(rid)}/messages",
                           query={"user_id": self.user, "dir": "b", "limit": str(limit)})["chunk"]

    def send(self, rid, who_id, content, etype="m.room.message"):
        txn = "drip" + secrets.token_hex(8)
        return self.m.call("PUT", f"/_matrix/client/v3/rooms/{q(rid)}/send/{etype}/{txn}", content,
                           query={"user_id": who_id})["event_id"]

    def typing(self, rid, who_id, on, seconds=0.0):
        """Show (or stop) "… is typing" for a person; only a hint, so a
        homeserver that refuses it changes nothing."""
        body = {"typing": True, "timeout": int(seconds * 1000) + 3000} if on else {"typing": False}
        try:
            self.m.call("PUT", f"/_matrix/client/v3/rooms/{q(rid)}/typing/{q(who_id)}", body, query={"user_id": who_id})
        except RuntimeError as e:
            log(f"typing not shown ({str(e)[:80]})")

    def type_and_send(self, rng, rid, who_id, content):
        """A text message as people send them: typing first, for a few seconds."""
        seconds = rng.uniform(*self.args.typing)
        if seconds > 0:
            self.typing(rid, who_id, True, seconds)
            time.sleep(seconds)
        event_id = self.send(rid, who_id, content)
        if seconds > 0:
            self.typing(rid, who_id, False)
        return event_id

    def run(self, budget, rng, posted):
        self.ensure_appservice()
        rooms = self.rooms()
        now = time.time()
        last = self.state.setdefault("rooms", {})
        candidates = [(k, ROOMS[k][1]) for k, (rid, members) in rooms.items()
                      if now - last.get(rid, 0) >= ROOM_GAP]
        if not candidates:
            log("no room to post in (none found, or all posted in under a minute ago)")
            return
        key = rng.choices([k for k, _ in candidates], [w for _, w in candidates])[0]
        rid, members = rooms[key]
        recent = self.state.setdefault("recent", [])
        roll = rng.random()

        def done(what, n=1):
            for _ in range(n):
                posted.append(what)
            last[rid] = time.time()

        if roll < 0.15:
            # A reaction to the newest message from someone else.
            evs = [e for e in self.recent_events(rid, 10) if e.get("type") == "m.room.message"]
            others = [w for w in self.P if self.mxid(w) in members]
            for ev in evs:
                who = [w for w in others if self.mxid(w) != ev["sender"]]
                if who:
                    w = rng.choice(who)
                    self.send(rid, self.mxid(w), {"m.relates_to": {"rel_type": "m.annotation",
                              "event_id": ev["event_id"], "key": rng.choice(EMOJI)}}, "m.reaction")
                    done("reaction")
                    log(f"reaction in {key} from {self.P[w].name}")
                    return
        if key == "dev" and roll < 0.35:
            # A reply in the newest thread.
            evs = self.recent_events(rid)
            roots, newest = [], {}
            for ev in evs:  # newest first
                rel = ev.get("content", {}).get("m.relates_to") or {}
                if rel.get("rel_type") == "m.thread":
                    root = rel["event_id"]
                    if root not in newest:
                        newest[root] = ev["event_id"]
                        roots.append(root)
            if roots:
                root = roots[0]
                lid, snippet = pick_snippet(rng, LINES["dev-thread"], recent, "dev-thread")
                who, text = snippet[0]
                self.type_and_send(rng, rid, self.mxid(who), {"msgtype": "m.text", "body": text, "m.relates_to": {
                    "rel_type": "m.thread", "event_id": root, "is_falling_back": True,
                    "m.in_reply_to": {"event_id": newest[root]}}})
                recent.append(lid)
                done("message")
                log(f"thread reply in {key} from {self.P[who].name}")
                return
        options = LINES[key]
        singles = [s for s in options if len(s) == 1]
        bursts = [s for s in options if len(s) > 1 and len(s) <= budget]
        pool = bursts if bursts and (roll > 0.7 or not singles) else singles
        idx = {id(s): i for i, s in enumerate(options)}
        fresh = [s for s in pool if f"{key}:{idx[id(s)]}" not in recent] or pool
        snippet = rng.choice(fresh)
        recent.append(f"{key}:{idx[id(snippet)]}")
        names = []
        for n, (who, text) in enumerate(snippet):
            if n:
                time.sleep(rng.uniform(*self.args.pause))
            self.type_and_send(rng, rid, self.mxid(who), {"msgtype": "m.text", "body": text})
            done("message")
            names.append(self.P[who].name.split()[0])
        log(f"{len(snippet)} message{'s' if len(snippet) > 1 else ''} in {key} ({', '.join(names)})")


def personal_address(name):
    """generate.py's Gmail-style address for the demo name."""
    parts = name.split()
    surname = parts[-1] if len(parts) > 1 else "Morgan"
    slug = "".join(c for c in surname.lower() if c.isalnum()) or "morgan"
    first = "".join(c for c in (parts[0] if parts else "alex").lower() if c.isalnum())
    return ".".join(x for x in (first, slug) if x) + "@gmail.example"


def mail(args, state, rng, posted):
    recent = state.setdefault("recent", [])
    fresh = [m for m in MAILS if "mail:" + m[0] not in recent] or MAILS
    key, account, from_name, from_addr, subject, text, list_id = rng.choice(fresh)
    login = args.user.lower()
    to = {"login": login, "work": login.split("@")[0] + "@lumenpine.example",
          "personal": personal_address(args.name)}[account]
    msg = EmailMessage()
    if account == "personal":
        msg["Delivered-To"] = to
    elif account == "work":
        msg["X-Rave-Fetched-From"] = "Lumen & Pine"
    msg["From"] = email.utils.formataddr((from_name, from_addr))
    msg["To"] = email.utils.formataddr((args.name, to))
    msg["Subject"] = subject
    msg["Date"] = email.utils.format_datetime(dt.datetime.now(chat_seed.TZ).replace(microsecond=0))
    msg["Message-ID"] = email.utils.make_msgid(domain=from_addr.split("@")[1])
    if list_id:
        msg["List-Id"] = f"<{list_id}>"
        msg["List-Unsubscribe"] = f"<https://{from_addr.split('@')[1]}/unsubscribe>"
    msg.set_content(text.format(tracking="%010d" % rng.randrange(10**10), code="%06d" % rng.randrange(10**6)))
    host, _, port = args.lmtp.partition(":")
    with smtplib.LMTP(host, int(port or 24), timeout=20) as lmtp:
        lmtp.sendmail(from_addr, [login], msg.as_bytes())
    recent.append("mail:" + key)
    posted.append("mail")
    log(f"mail from {from_name}: {subject}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--mode", choices=("chat", "mail"), required=True)
    ap.add_argument("--user", default="alex@example.com", help="DEMO_USER")
    ap.add_argument("--name", default="Alex Morgan", help="DEMO_NAME")
    ap.add_argument("--server-name", default="chat.internal", help="DEMO_CHAT_SERVER_NAME")
    ap.add_argument("--hs", default="http://matrix:8008")
    ap.add_argument("--rave", default="http://rave:3001")
    ap.add_argument("--lmtp", default="dovecot:24")
    ap.add_argument("--admin-password-file", help="chat-config's secrets/admin_password")
    ap.add_argument("--max-per-hour", type=int, default=20, help="posts (messages, reactions, mail) per hour")
    ap.add_argument("--pause", type=float, nargs=2, default=(4.0, 12.0), help="seconds between a burst's messages")
    ap.add_argument("--typing", type=float, nargs=2, default=(2.0, 5.0),
                    help="seconds someone is shown typing before a message (0 0: never)")
    args = ap.parse_args(argv)

    raw = sys.stdin.read().strip()
    try:
        state = json.loads(raw) if raw else {}
        if not isinstance(state, dict):
            state = {}
    except ValueError:
        state = {}
    now = time.time()
    state["posts"] = [t for t in state.get("posts", []) if now - t < HOUR]
    state["rooms"] = {k: v for k, v in state.get("rooms", {}).items() if now - v < HOUR}
    budget = args.max_per_hour - len(state["posts"])
    posted = []
    rng = random.SystemRandom()
    try:
        if budget <= 0:
            log(f"hourly cap reached ({args.max_per_hour}); skipping")
        else:
            check_health(args.rave)
            if args.mode == "chat":
                Chat(args, state).run(min(budget, 3), rng, posted)
            else:
                mail(args, state, rng, posted)
    except Exception as e:  # noqa: BLE001 - one line, keep the state
        msg = str(e).replace("\n", " ")[:200]
        log(f"skipped ({type(e).__name__}: {msg})")
    state["posts"] += [time.time()] * len(posted)
    state["recent"] = state.get("recent", [])[-RECENT:]
    json.dump(state, sys.stdout)
    sys.stdout.write("\n")
    if posted:
        log(f"{len(state['posts'])}/{args.max_per_hour} posts in the last hour")
    return 0


if __name__ == "__main__":
    sys.exit(main())
