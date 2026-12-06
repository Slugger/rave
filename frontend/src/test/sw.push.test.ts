// @vitest-environment node
/**
 * The service worker's push handler (public/sw.js), run as the worker would
 * be: its script evaluated against a fake `self`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SCOPE = "https://mail.example.com/rave/";
const source = readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");

type PushEvent = { data: { json: () => unknown } | null; waitUntil: (p: Promise<unknown>) => void };
let onPush: (e: PushEvent) => void;
let showNotification: ReturnType<typeof vi.fn>;

beforeEach(() => {
  const listeners: Record<string, (e: unknown) => void> = {};
  showNotification = vi.fn(async () => {});
  const self = {
    registration: { scope: SCOPE, showNotification },
    location: new URL(SCOPE),
    crypto: globalThis.crypto,
    navigator: {},
    clients: { matchAll: async () => [] },
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    skipWaiting: () => {},
  };
  new Function("self", "caches", source)(self, {});
  onPush = listeners.push as typeof onPush;
});

async function push(data: Record<string, unknown>) {
  let done: Promise<unknown> | undefined;
  onPush({ data: { json: () => data }, waitUntil: (p) => (done = p) });
  await done;
}

describe("the service worker's push handler", () => {
  it("shows mail silently when the server says so", async () => {
    await push({ title: "Ann – Hi", body: "Inbox", tag: "rav-INBOX", hash: "#/mail/INBOX/3", silent: true });
    expect(showNotification).toHaveBeenCalledWith("Ann – Hi", expect.objectContaining({ silent: true, tag: "rav-INBOX" }));
  });

  it("is not silent without the flag", async () => {
    await push({ title: "Ann – Hi", body: "Inbox", tag: "rav-INBOX", hash: "#/mail/INBOX/3" });
    expect(showNotification).toHaveBeenCalledWith("Ann – Hi", expect.objectContaining({ silent: false }));
  });
});
