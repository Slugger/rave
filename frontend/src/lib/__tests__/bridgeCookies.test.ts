import { describe, expect, it } from "vitest";
import { fieldLabel, fieldsFromPaste, fieldValueFor, parsePastedRequest, shellWords } from "../bridgeCookies";
import type { BridgeCookieField } from "@/types/chat";

const cookie = (name: string, required = true, domain = "example.com"): BridgeCookieField => ({
  id: name,
  required,
  sources: [{ type: "cookie", name, cookie_domain: domain }],
});

// Shaped like Google Messages', Slack's and LinkedIn's cookie steps.
const GOOGLE = ["SID", "HSID", "SSID", "APISID", "SAPISID", "OSID"].map((n) => cookie(n));
const SLACK: BridgeCookieField[] = [
  {
    id: "auth_token",
    required: true,
    sources: [
      { type: "special", name: "fi.mau.slack.auth_token" },
      { type: "request_body", name: "token", request_url_regex: "^https://.+?\\.slack\\.com/api/.+$" },
    ],
    pattern: "^xoxc-.+$",
  },
  { id: "cookie_token", required: true, sources: [{ type: "cookie", name: "d", cookie_domain: "slack.com" }], pattern: "^xoxd-[a-zA-Z0-9/+=%]+$" },
];
const LINKEDIN: BridgeCookieField[] = [
  { id: "li.cookie_header", required: true, sources: [{ type: "request_header", name: "Cookie" }], pattern: "\\bJSESSIONID=[^;]+" },
  { id: "li.track", required: true, sources: [{ type: "request_header", name: "X-LI-Track" }] },
  { id: "li.ua", required: false, sources: [{ type: "request_header", name: "User-Agent" }] },
];

describe("shellWords", () => {
  it("splits like bash", () => {
    expect(shellWords(`curl 'https://a.example.com/x?y=1' \\\n  -H "Cookie: a=\\"b\\"" -b $'c=d\\'e' plain\\ word`)).toEqual([
      "curl",
      "https://a.example.com/x?y=1",
      "-H",
      'Cookie: a="b"',
      "-b",
      "c=d'e",
      "plain word",
    ]);
  });
});

describe("parsePastedRequest", () => {
  it("reads Firefox's and Chrome's Copy as cURL (bash)", () => {
    const ff = `curl 'https://messages.example.com/web/config' --compressed -H 'User-Agent: Mozilla/5.0' -H 'Cookie: SID=s1; HSID=h1; SSID=s2; APISID=a1; SAPISID=sa1; OSID=o1'`;
    expect(fieldsFromPaste(GOOGLE, ff)).toEqual({ SID: "s1", HSID: "h1", SSID: "s2", APISID: "a1", SAPISID: "sa1", OSID: "o1" });
    const chrome = `curl 'https://messages.example.com/web/config' \\\n  -H 'accept: */*' \\\n  -b 'SID=s1; HSID=h1; SSID=s2; APISID=a1; SAPISID=sa1; OSID=o1' \\\n  -H 'user-agent: Mozilla/5.0'`;
    expect(fieldsFromPaste(GOOGLE, chrome).OSID).toBe("o1");
  });

  it("reads Chrome's Copy as cURL (cmd)", () => {
    const cmd = `curl ^"https://messages.example.com/web/config^" ^\n  -b ^"SID=s1; OSID=o^%^1^" ^\n  -H ^"user-agent: Mozilla/5.0^"`;
    const r = parsePastedRequest(cmd);
    expect(r.cookies).toEqual({ SID: "s1", OSID: "o%1" });
    expect(r.headers["user-agent"]).toBe("Mozilla/5.0");
  });

  it("takes body fields from form, multipart and JSON bodies", () => {
    const form = `curl 'https://team.slack.com/api/client.boot' -H 'cookie: d=xoxd-abc%2F1; x=1' --data-raw 'token=xoxc-123&_x_reason=boot'`;
    expect(fieldsFromPaste(SLACK, form)).toEqual({ auth_token: "xoxc-123", cookie_token: "xoxd-abc%2F1" });
    const multipart = `curl 'https://team.slack.com/api/users.prefs.get' -b 'd=xoxd-abc' --data-raw $'------B\\r\\nContent-Disposition: form-data; name="token"\\r\\n\\r\\nxoxc-456\\r\\n------B--\\r\\n'`;
    expect(fieldsFromPaste(SLACK, multipart).auth_token).toBe("xoxc-456");
    const json = `curl 'https://api.example.com' -H 'content-type: application/json' --data-raw '{"token":"xoxc-789"}' -b 'd=xoxd-1'`;
    expect(fieldsFromPaste(SLACK, json).auth_token).toBe("xoxc-789");
  });

  it("takes whole headers for header fields", () => {
    const headers = "Cookie: JSESSIONID=\"ajax:1\"; li_at=abc\nX-LI-Track: {\"clientVersion\":\"1\"}\nUser-Agent: Mozilla/5.0";
    expect(fieldsFromPaste(LINKEDIN, headers)).toEqual({
      "li.cookie_header": 'JSESSIONID="ajax:1"; li_at=abc',
      "li.track": '{"clientVersion":"1"}',
      "li.ua": "Mozilla/5.0",
    });
  });

  it("reads a JSON object by field id or cookie name, and a bare cookie string", () => {
    expect(fieldsFromPaste(SLACK, '{"auth_token":"xoxc-1","d":"xoxd-2"}')).toEqual({ auth_token: "xoxc-1", cookie_token: "xoxd-2" });
    expect(fieldsFromPaste(GOOGLE, "SID=1; OSID=2")).toEqual({ SID: "1", OSID: "2" });
    expect(fieldsFromPaste(GOOGLE, "cookie: SID=1")).toEqual({ SID: "1" });
    expect(fieldsFromPaste(GOOGLE, "")).toEqual({});
    expect(fieldsFromPaste(GOOGLE, "{not json")).toEqual({});
  });

  it("names fields by their source", () => {
    expect(fieldLabel(SLACK[0])).toBe("token");
    expect(fieldLabel(SLACK[1])).toBe("d");
    expect(fieldLabel({ id: "x", sources: [{ type: "special", name: "s" }] })).toBe("x");
  });
});

describe("fieldValueFor", () => {
  const d = { id: "d", required: true, pattern: "^xoxd-[a-zA-Z0-9/+=]+$", sources: [] };
  it("URL-decodes a value only when that makes it fit the pattern", () => {
    expect(fieldValueFor(d, "xoxd-ab%2Fc%2Bd%3D")).toBe("xoxd-ab/c+d=");
    expect(fieldValueFor(d, "xoxd-ab/c")).toBe("xoxd-ab/c");
    const token = { id: "token", required: true, pattern: "^xoxc-.+$", sources: [] };
    expect(fieldValueFor(token, "Example Team: xoxc-123-abc")).toBe("xoxc-123-abc");
    expect(fieldValueFor(token, "A: xoxc-1\nB: xoxc-2")).toBe("A: xoxc-1\nB: xoxc-2");
    expect(fieldValueFor(d, "nope%2F")).toBe("nope%2F");
    expect(fieldValueFor(d, "xoxd-%E0%A4%A")).toBe("xoxd-%E0%A4%A");
    expect(fieldValueFor({ id: "x", required: true, sources: [] }, "a%2Fb")).toBe("a%2Fb");
  });
});
