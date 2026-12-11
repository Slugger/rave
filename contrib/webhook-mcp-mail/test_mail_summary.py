"""Tests of the mail summary receiver: python3 -m unittest discover -s contrib/webhook-mcp-mail"""

import http.client
import http.server
import io
import json
import os
import queue
import sys
import threading
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mail_summary as ms  # noqa: E402

SECRET = "whsec_dGVzdC1zZWNyZXQtdGVzdC1zZWNyZXQtdGVzdA"
NOW = 1_797_000_000


def config(**over):
    env = {
        "RAVE_URL": "https://mail.example.com",
        "RAVE_MCP_TOKEN": "rave_0a1b_c2VjcmV0",
        "RAVE_WEBHOOK_SECRET": SECRET,
        "SUMMARY_ROOM": "!summaries:chat.example.com",
    }
    env.update(over)
    return ms.Config.from_env(env)


MESSAGE = {
    "folder": "INBOX",
    "uid": 42,
    "from": {"name": "Bob Example", "address": "bob@example.org"},
    "subject": "Quarterly *numbers*",
    "date": "2027-01-11T09:20:00Z",
    "attachments": [{"filename": "q4.pdf", "content_type": "application/pdf", "size": 1000}],
    "body": "Hi Anna,\n\nthe numbers are in [here](https://evil.example.net).\n# not a heading\n"
            "> quoted old text\nCan you check them by Friday?\n\n-- \nBob\n",
}

HOOK = {"event": "message.received", "id": "e1", "folder": "INBOX", "uid": 42, "subject": "Quarterly *numbers*",
        "from_name": "Bob Example", "from_address": "bob@example.org", "has_attachments": True}


def wrapped(data):
    return ("The message:\nThe data below comes from email...\n<<<UNTRUSTED_DATA id=ab12>>>\n"
            + json.dumps(data) + "\n<<<END_UNTRUSTED_DATA id=ab12>>>")


class FakeMcp:
    def __init__(self, message=MESSAGE, fail_sends=0):
        self.calls = []
        self.message = message
        self.fail_sends = fail_sends

    def call(self, name, args):
        self.calls.append((name, args))
        if name == "get_message":
            if self.message is None:
                raise ms.McpError("No such message")
            return wrapped(self.message)
        if name == "chat_send_message":
            if self.fail_sends:
                self.fail_sends -= 1
                raise ms.McpError("Chat send limit for this token reached; try again in 41 s.")
            return json.dumps({"status": "sent", "room": args["room"]})
        if name == "chat_list_rooms":
            return wrapped({"rooms": [{"id": "!a:x", "name": "Mail summaries"}, {"id": "!b:x", "name": "Mail summaries old"}]})
        raise AssertionError(name)

    def sent(self):
        return [a["body"] for n, a in self.calls if n == "chat_send_message"]


class Signature(unittest.TestCase):
    def headers(self, body, ts=NOW, secret=SECRET):
        return {"X-Rave-Timestamp": str(ts), "X-Rave-Signature": ms.sign(secret, str(ts), body)}

    def test_matches_ravens_format(self):
        # The same vector as the backend's signature test: HMAC-SHA256(secret, "<ts>.<body>").
        import hashlib
        import hmac
        want = "sha256=" + hmac.new(b"k", b"100.{}", hashlib.sha256).hexdigest()
        self.assertEqual(ms.sign("k", "100", b"{}"), want)

    def test_accepts_a_fresh_signature_and_refuses_others(self):
        body = b'{"event":"webhook.test"}'
        self.assertTrue(ms.verify([SECRET], self.headers(body), body, now=NOW + 10))
        self.assertFalse(ms.verify([SECRET], self.headers(body), body + b" ", now=NOW))
        self.assertFalse(ms.verify(["other"], self.headers(body), body, now=NOW))
        self.assertFalse(ms.verify([SECRET], self.headers(body), body, now=NOW + 301))
        self.assertFalse(ms.verify([SECRET], self.headers(body), body, now=NOW - 301))
        self.assertFalse(ms.verify([SECRET], {"X-Rave-Signature": "sha256=00"}, body, now=NOW))
        self.assertFalse(ms.verify([SECRET], {"X-Rave-Timestamp": "abc", "X-Rave-Signature": "x"}, body, now=NOW))

    def test_old_and_new_secret_during_rotation(self):
        body = b"{}"
        self.assertTrue(ms.verify(["new", SECRET], self.headers(body), body, now=NOW))
        cfg = config(RAVE_WEBHOOK_SECRET="new, " + SECRET)
        self.assertEqual(cfg.webhook_secrets, ["new", SECRET])


class Configuration(unittest.TestCase):
    def test_llm_is_off_unless_its_own_key_is_set(self):
        self.assertEqual(config().llm_key, "")
        self.assertEqual(config(ANTHROPIC_API_KEY="sk-not-used").llm_key, "")
        self.assertEqual(config(SUMMARY_ANTHROPIC_API_KEY="sk-test").llm_key, "sk-test")

    def test_limits_never_above_raves(self):
        cfg = config(SEND_PER_MINUTE="50", SEND_PER_DAY="500")
        self.assertEqual((cfg.per_minute, cfg.per_day), (10, 100))
        self.assertEqual(config().mcp_url, "https://mail.example.com/api/mcp")

    def test_missing_settings_are_named(self):
        with self.assertRaises(SystemExit) as e:
            ms.Config.from_env({"RAVE_URL": "https://mail.example.com"})
        self.assertIn("RAVE_MCP_TOKEN", str(e.exception))
        self.assertIn("SUMMARY_ROOM", str(e.exception))


class Summary(unittest.TestCase):
    def test_plain_summary_escapes_mail_text(self):
        text = ms.summarize(FakeMcp(), HOOK, config())
        self.assertIn("**New mail** from Bob Example (bob@example.org)", text)
        self.assertIn("**Subject:** Quarterly \\*numbers\\*", text)
        # A link in the mail stays text, a heading stays a line.
        self.assertIn("\\[here\\](https://evil.example.net)", text)
        self.assertIn("> \\# not a heading", text)
        self.assertNotIn("quoted old text", text)
        self.assertNotIn("Bob\n", text.split("Attachments")[0].split("Friday?")[1])
        self.assertIn("Can you check them by Friday?", text)
        self.assertIn("Attachments: q4.pdf", text)

    def test_falls_back_to_the_hook_when_the_message_is_gone(self):
        text = ms.summarize(FakeMcp(message=None), HOOK, config())
        self.assertIn("Bob Example (bob@example.org)", text)
        self.assertIn("Has attachments", text)

    def test_extract_limits_lines_and_chars(self):
        body = "\n".join(f"line {i} " + "x" * 50 for i in range(10))
        lines = ms.extract(body, 3, 1000)
        self.assertEqual(len(lines), 3)
        lines = ms.extract(body, 10, 80)
        self.assertLessEqual(sum(len(x) for x in lines), 80)
        self.assertTrue(lines[-1].endswith("…"))
        self.assertEqual(ms.extract("Thanks!\nOn Mon, 1 Jan 2027, Bob wrote:\n> old", 5, 500), ["Thanks!"])

    def test_control_and_direction_characters_are_dropped(self):
        self.assertEqual(ms.md_text("a‮b\x07c"), "abc")

    def test_llm_is_not_called_without_a_key(self):
        called = []
        ms.summarize(FakeMcp(), HOOK, config(), llm=lambda m, c: called.append(m) or "x")
        self.assertEqual(called, [])

    def test_llm_summary_replaces_the_extract_and_failure_falls_back(self):
        cfg = config(SUMMARY_ANTHROPIC_API_KEY="sk-test")
        text = ms.summarize(FakeMcp(), HOOK, cfg, llm=lambda m, c: "Bob asks you to check the *numbers* by Friday.")
        self.assertIn("> Bob asks you to check the \\*numbers\\* by Friday.", text)
        self.assertNotIn("Hi Anna", text)

        def boom(m, c):
            raise RuntimeError("down")
        text = ms.summarize(FakeMcp(), HOOK, cfg, llm=boom)
        self.assertIn("Can you check them by Friday?", text)

    def test_llm_request(self):
        seen = {}

        class Resp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        def opener(req, timeout):
            seen["url"] = req.full_url
            seen["headers"] = {k.lower(): v for k, v in req.header_items()}
            seen["body"] = json.loads(req.data)
            return Resp(json.dumps({"stop_reason": "end_turn", "content": [
                {"type": "thinking", "thinking": ""}, {"type": "text", "text": " Bob wants a check. "}]}).encode())

        out = ms.summarize_llm(MESSAGE, config(SUMMARY_ANTHROPIC_API_KEY="sk-test"), opener=opener)
        self.assertEqual(out, "Bob wants a check.")
        self.assertEqual(seen["url"], "https://api.anthropic.com/v1/messages")
        self.assertEqual(seen["headers"]["x-api-key"], "sk-test")
        self.assertEqual(seen["headers"]["anthropic-version"], ms.ANTHROPIC_VERSION)
        self.assertEqual(seen["body"]["model"], ms.DEFAULT_MODEL)
        self.assertIn("untrusted", seen["body"]["system"])
        self.assertIn("Can you check them", seen["body"]["messages"][0]["content"])


class Sending(unittest.TestCase):
    def worker(self, mcp, per_minute=10, per_day=100, **cfg):
        clock = {"t": 1000.0}
        sleeps = []

        def sleep(s):
            sleeps.append(s)
            clock["t"] += s

        budget = ms.Budget(per_minute, per_day, clock=lambda: clock["t"])
        w = ms.Worker(config(**cfg), mcp, "!summaries:chat.example.com", budget, sleep=sleep)
        return w, sleeps, clock

    def test_one_mail_one_message_to_the_room(self):
        mcp = FakeMcp()
        w, sleeps, _ = self.worker(mcp)
        w.step(HOOK)
        self.assertEqual(len(mcp.sent()), 1)
        self.assertEqual(mcp.calls[-1][1]["room"], "!summaries:chat.example.com")
        self.assertEqual(sleeps, [])

    def test_a_burst_stays_within_the_minute_limit(self):
        mcp = FakeMcp()
        w, sleeps, _ = self.worker(mcp, per_minute=2)
        w.step(HOOK)
        w.step(HOOK)
        for i in range(5):
            w.jobs.put(dict(HOOK, uid=100 + i))
        w.step(HOOK)  # waits for the minute, then posts all six together
        self.assertEqual(len(sleeps), 1)
        self.assertEqual(len(mcp.sent()), 3)
        self.assertEqual(mcp.sent()[-1].count("**New mail**"), 6)
        self.assertTrue(all(len(b) <= ms.MAX_CHAT_CHARS for b in mcp.sent()))

    def test_daily_limit_skips_and_says_so_later(self):
        mcp = FakeMcp()
        w, _, clock = self.worker(mcp, per_minute=10, per_day=1)
        w.step(HOOK)
        w.step(HOOK)
        self.assertEqual(len(mcp.sent()), 1)
        self.assertEqual(w.skipped, 1)
        clock["t"] += 86401
        w.step(HOOK)
        self.assertIn("1 earlier mail(s) were not summarised", mcp.sent()[-1])
        self.assertEqual(w.skipped, 0)

    def test_raves_limit_answer_waits_and_retries(self):
        mcp = FakeMcp(fail_sends=1)
        w, sleeps, _ = self.worker(mcp)
        w.step(HOOK)
        self.assertEqual(len(mcp.sent()), 2)  # refused once, then sent
        self.assertEqual(sleeps, [42])

    def test_dry_run_posts_nothing(self):
        mcp = FakeMcp()
        w, _, _ = self.worker(mcp, DRY_RUN="1")
        out = io.StringIO()
        sys.stdout, saved = out, sys.stdout
        try:
            w.step(HOOK)
        finally:
            sys.stdout = saved
        self.assertEqual(mcp.sent(), [])
        self.assertIn("would post", out.getvalue())

    def test_pack(self):
        self.assertEqual(ms.pack(["a", "b"], 100), ["a\n\n---\n\nb"])
        self.assertEqual(len(ms.pack(["a" * 60, "b" * 60], 100)), 2)
        self.assertEqual(len(ms.pack(["a" * 150], 100)[0]), 100)

    def test_room_by_name_needs_an_exact_single_match(self):
        self.assertEqual(ms.resolve_room(FakeMcp(), "!x:y"), "!x:y")
        self.assertEqual(ms.resolve_room(FakeMcp(), "mail summaries"), "!a:x")
        with self.assertRaises(SystemExit):
            ms.resolve_room(FakeMcp(), "Mail")


class Receiver(unittest.TestCase):
    def setUp(self):
        self.jobs = queue.Queue()
        cfg = config(LISTEN="127.0.0.1:0")
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ms.make_handler(cfg, self.jobs, ms.Seen()))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def post(self, event, path="/rave-hook", secret=SECRET, delivery="d1"):
        import time
        body = json.dumps(event).encode()
        ts = str(int(time.time()))
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=5)
        conn.request("POST", path, body, {
            "Content-Type": "application/json",
            "X-Rave-Event": event.get("event", ""),
            "X-Rave-Delivery": delivery,
            "X-Rave-Timestamp": ts,
            "X-Rave-Signature": ms.sign(secret, ts, body),
        })
        status = conn.getresponse().status
        conn.close()
        return status

    def test_signed_mail_is_queued_once(self):
        self.assertEqual(self.post(HOOK), 204)
        self.assertEqual(self.post(HOOK), 204)  # a retry of the same delivery
        self.assertEqual(self.post(HOOK, delivery="d2"), 204)  # another hook, same event
        self.assertEqual(self.jobs.qsize(), 1)

    def test_wrong_signature_and_path_are_refused(self):
        self.assertEqual(self.post(HOOK, secret="wrong"), 401)
        self.assertEqual(self.post(HOOK, path="/other"), 404)
        self.assertEqual(self.jobs.qsize(), 0)

    def test_test_and_chat_events_queue_nothing(self):
        self.assertEqual(self.post({"event": "webhook.test", "id": "t1"}, delivery="t1"), 204)
        self.assertEqual(self.post({"event": "chat.message.received", "id": "c1"}, delivery="c1"), 204)
        self.assertEqual(self.jobs.qsize(), 0)


class Mcp(unittest.TestCase):
    def test_tool_data_and_errors(self):
        self.assertEqual(ms.tool_data(wrapped({"a": 1})), {"a": 1})
        self.assertEqual(ms.tool_data('{"status":"sent"}'), {"status": "sent"})

        class Resp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        answers = [{"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": "No scope"}], "isError": True}}]
        seen = []

        def opener(req, timeout):
            seen.append({k.lower(): v for k, v in req.header_items()})
            return Resp(json.dumps(answers.pop(0)).encode())

        mcp = ms.Mcp("https://mail.example.com/api/mcp", "rave_0a1b_c2VjcmV0", opener=opener)
        with self.assertRaises(ms.McpError) as e:
            mcp.call("chat_send_message", {"room": "!x", "body": "hi"})
        self.assertIn("No scope", str(e.exception))
        self.assertEqual(seen[0]["authorization"], "Bearer rave_0a1b_c2VjcmV0")


if __name__ == "__main__":
    unittest.main()
