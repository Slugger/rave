import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  attachmentToFile,
  clearPendingCompose,
  isAppHash,
  isNativeApp,
  parseAppMessage,
  pendingCompose,
  postToApp,
  reportUnreadToApp,
  resetUnreadReport,
  savePendingCompose,
  setNativeDeviceId,
} from "../nativeBridge";
import { pushEndpointHeader } from "../pushSignOut";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

let bridge: FakeBridge | null = null;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  clearPendingCompose();
});

afterEach(() => {
  bridge?.remove();
  bridge = null;
});

describe("the Android app bridge", () => {
  it("is detected by window.RaveNative", () => {
    expect(isNativeApp()).toBe(false);
    postToApp({ type: "ready" }); // nothing happens outside the app
    bridge = installFakeBridge();
    expect(isNativeApp()).toBe(true);
    postToApp({ type: "ready" });
    expect(bridge.sent).toEqual([{ type: "ready" }]);
  });

  it("reports the unread count to the app only when it changes", () => {
    resetUnreadReport();
    reportUnreadToApp(3); // outside the app: nothing, and not remembered
    bridge = installFakeBridge();
    reportUnreadToApp(3);
    reportUnreadToApp(3);
    reportUnreadToApp(0);
    reportUnreadToApp(-1);
    reportUnreadToApp(12);
    expect(bridge.sent).toEqual([
      { type: "unread", count: 3 },
      { type: "unread", count: 0 },
      { type: "unread", count: 12 },
    ]);
  });

  it("takes only messages it knows, with the fields it needs", () => {
    expect(parseAppMessage("not json")).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "eval", code: "x" }))).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "push-registration", device_id: "d" }))).toBeNull();
    expect(
      parseAppMessage(JSON.stringify({ type: "push-registration", device_id: "d1", push_ref: "r", p256dh: "k", auth: "a", name: "Pixel 8" })),
    ).toEqual({ type: "push-registration", device_id: "d1", push_ref: "r", p256dh: "k", auth: "a", name: "Pixel 8" });
    expect(parseAppMessage(JSON.stringify({ type: "compose", to: "a@example.com", attachments: [{ name: "x" }, "junk", { data: "QQ" }] }))).toEqual({
      type: "compose",
      to: "a@example.com",
      cc: "",
      bcc: "",
      subject: "",
      body: "",
      attachments: [{ name: "attachment", type: "application/octet-stream", data: "QQ" }],
    });
    expect(parseAppMessage(JSON.stringify({ type: "back" }))).toEqual({ type: "back" });
    expect(parseAppMessage(JSON.stringify({ type: "resume" }))).toEqual({ type: "resume" });
  });

  it("opens only views of this app", () => {
    expect(isAppHash("#/mail/INBOX/12")).toBe(true);
    expect(isAppHash("#/calendar")).toBe(true);
    expect(isAppHash("#/settings/notifications")).toBe(true);
    expect(isAppHash("https://example.com/#/mail")).toBe(false);
    expect(isAppHash("javascript:alert(1)")).toBe(false);
    expect(isAppHash("#/mail/<img src=x>")).toBe(false);
    expect(isAppHash("#mail")).toBe(false);
    expect(isAppHash("#/nowhere")).toBe(false);
    expect(isAppHash(`#/mail/${"a".repeat(3000)}`)).toBe(false);
  });

  it("keeps a new message through the sign-in, for a while", () => {
    const req = { to: "a@example.com", cc: "", bcc: "", subject: "Hi", body: "", attachments: [] };
    savePendingCompose(req);
    expect(pendingCompose()).toEqual(req);
    clearPendingCompose();
    expect(pendingCompose()).toBeNull();
    sessionStorage.setItem("rave-pending-native-compose", JSON.stringify({ request: req, at: Date.now() - 31 * 60_000 }));
    expect(pendingCompose()).toBeNull();
  });

  it("turns attachments into files (base64 and base64url)", async () => {
    const f = attachmentToFile({ name: "a.txt", type: "text/plain", data: "aGVsbG8-Pz8_" })!;
    expect(f.name).toBe("a.txt");
    expect(f.type).toBe("text/plain");
    expect(new Uint8Array(await f.arrayBuffer())).toEqual(new Uint8Array([104, 101, 108, 108, 111, 62, 63, 63, 63]));
    expect(attachmentToFile({ name: "b", type: "x/y", data: "%%%" })).toBeNull();
  });

  it("names the app device on sign-out", async () => {
    bridge = installFakeBridge();
    expect(await pushEndpointHeader()).toEqual({});
    setNativeDeviceId("3f2b8c1e-0000-4000-8000-000000000001");
    expect(await pushEndpointHeader()).toEqual({ "X-Native-Device": "3f2b8c1e-0000-4000-8000-000000000001" });
  });
});

describe("in-app chat sign-in messages", () => {
  it("parses capabilities and bridge-login results, keeping only string fields", () => {
    expect(parseAppMessage(JSON.stringify({ type: "capabilities", bridge_login: true }))).toEqual({ type: "capabilities", bridge_login: true });
    expect(parseAppMessage(JSON.stringify({ type: "capabilities" }))).toEqual({ type: "capabilities", bridge_login: false });
    expect(
      parseAppMessage(JSON.stringify({ type: "bridge-login-result", id: "a", status: "ok", fields: { d: "xoxd-1", n: 5 } })),
    ).toEqual({ type: "bridge-login-result", id: "a", status: "ok", fields: { d: "xoxd-1" } });
    expect(parseAppMessage(JSON.stringify({ type: "bridge-login-result", id: "a", status: "weird" }))).toBeNull();
    expect(parseAppMessage(JSON.stringify({ type: "bridge-login-result", status: "ok" }))).toBeNull();
  });
});
