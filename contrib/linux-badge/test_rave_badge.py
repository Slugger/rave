"""Tests of rave-badge's Rave mode: python3 -m unittest discover -s contrib/linux-badge"""

import http.server
import importlib.machinery
import importlib.util
import os
import sys
import threading
import types
import unittest

sys.dont_write_bytecode = True
_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rave-badge")
_loader = importlib.machinery.SourceFileLoader("rave_badge", _path)
rb = importlib.util.module_from_spec(importlib.util.spec_from_loader("rave_badge", _loader))
_loader.exec_module(rb)

TOKEN = "rave_0a1b_c2VjcmV0"


class ParseSse(unittest.TestCase):
    def test_events_comments_and_multiline_data(self):
        lines = [
            ": keep-alive\n",
            "event: unread\n",
            'data: {"unread":4}\n',
            "\n",
            "retry: 5000\n",
            "data:a\n",
            "data: b\r\n",
            "\r\n",
            ": keep-alive\n",
            "\n",
            "event: unread\n",  # cut off: no blank line, not an event
            'data: {"unread":5}\n',
        ]
        self.assertEqual(list(rb.parse_sse(lines)), [("unread", '{"unread":4}'), ("message", "a\nb")])

    def test_count_from(self):
        self.assertEqual(rb.count_from('{"unread": 7}'), 7)
        for bad in ["", "[]", '{"unread": -1}', '{"unread": "7"}', "{}", "nope"]:
            self.assertIsNone(rb.count_from(bad), bad)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self.send_response(401)
            self.end_headers()
            return
        if self.path == "/api/badge":
            body = b'{"unread": 3}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/api/badge/stream":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(b'event: unread\ndata: {"unread":4}\n\n: keep-alive\n\nevent: unread\ndata: {"unread":6}\n\n')
        else:
            self.send_response(404)
            self.end_headers()


class AgainstAServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.args = types.SimpleNamespace(rave=f"http://127.0.0.1:{cls.server.server_port}", cafile=None)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def test_poll_and_stream(self):
        self.assertEqual(rb.rave_poll(self.args, TOKEN), 3)
        shown = []
        badge = types.SimpleNamespace(show=shown.append, refresh=lambda: None)
        rb.rave_stream(self.args, TOKEN, badge)
        self.assertEqual(shown, [4, 6])

    def test_a_rejected_token(self):
        with self.assertRaises(rb.TokenRejected):
            rb.rave_poll(self.args, "rave_ff_wrong")


if __name__ == "__main__":
    unittest.main()
