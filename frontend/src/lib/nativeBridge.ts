/**
 * The bridge to the Android app (a WebView shell around this page).
 *
 * The app injects `window.RaveNative` (androidx.webkit addWebMessageListener,
 * only for this origin and the main frame): `postMessage(string)` sends to the
 * app, `onmessage` receives from it. Every message is a JSON string with a
 * `type`:
 *
 * Page → app
 * - `ready`: the app shell is up (signed in or not).
 * - `push-enable` / `push-disable`: the user turned app notifications on/off.
 * - `push-registered` `{ok, error?}`: answer to `push-registration`.
 * - `back-result` `{handled}`: answer to `back`.
 * - `can-go-back` `{value}`: whenever that changes (for predictive back).
 * - `unread` `{count}`: the unread count (as in the tab title) whenever it
 *   changes while the page is open; the app sets its icon badge from it.
 * - `print` `{title, html}`: print a message (the app's WebView has no
 *   window.print). `html` is the sandboxed print document from
 *   buildPrintFrameDocument (strict CSP, no script); the JSON is at most
 *   NATIVE_PRINT_MAX_CHARS. The app renders it in a WebView of its own without
 *   JavaScript and hands it to Android's print service.
 * - `bridge-login` `{id, network, name, url, user_agent, fields, extract_js}`:
 *   a chat bridge's cookies step; the app opens `url` (https only) in a
 *   WebView of its own, picks the fields (the step's spec) out of cookies,
 *   localStorage, request headers and `extract_js`, and answers
 *   `bridge-login-result`. One at a time; only if `capabilities` said so.
 *
 * App → page
 * - `push-registration` `{device_id, push_ref, p256dh, auth, name}`: the page
 *   registers it with the server (`POST /api/push/native`) with its session.
 * - `compose` `{to, cc, bcc, subject, body, attachments: [{name, type, data}]}`:
 *   open a new message (kept through a sign-in, like a mailto: link).
 * - `open` `{hash}`: go to an in-app view (`#/…`, checked).
 * - `back`: close the top-most thing (a dialog, compose, the reading pane on
 *   phones) and answer whether there was one.
 * - `resume`: the app came back after a while in the background (the page may
 *   not have seen visibilitychange); it reconnects and refetches mail as on
 *   coming back visible (see lib/mailResume).
 * - `capabilities` `{bridge_login}`: after each `ready` (older apps send
 *   nothing): what this app can do.
 * - `bridge-login-result` `{id, status, fields?}`: `status` ok (with
 *   `fields`, id → value as stored), cancelled, busy, unsupported or error.
 */

import { hashToView } from "@/lib/urlState";

type Bridge = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

export type ComposeAttachment = { name: string; type: string; data: string };

export type ComposeRequest = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  attachments: ComposeAttachment[];
  /** From Android's share sheet (not a mailto: link): may go to a chat instead. */
  share?: boolean;
};

export type PushRegistration = {
  device_id: string;
  push_ref: string;
  p256dh: string;
  auth: string;
  name: string;
};

export type AppMessage =
  | ({ type: "push-registration" } & PushRegistration)
  | ({ type: "compose" } & ComposeRequest)
  | { type: "open"; hash: string }
  | { type: "back" }
  | { type: "resume" }
  | { type: "capabilities"; bridge_login: boolean }
  | { type: "bridge-login-result"; id: string; status: BridgeLoginStatus; fields: Record<string, string> };

export type BridgeLoginStatus = "ok" | "cancelled" | "busy" | "unsupported" | "error";
const LOGIN_STATUSES: BridgeLoginStatus[] = ["ok", "cancelled", "busy", "unsupported", "error"];

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { RaveNative?: Bridge }).RaveNative;
  return typeof b === "undefined" || b === null ? null : b;
}

/** Whether this page runs inside the Android app. */
export function isNativeApp(): boolean {
  return bridge() !== null;
}

/** Send a message to the app (nothing outside it). */
export function postToApp(message: { type: string } & Record<string, unknown>): void {
  try {
    bridge()?.postMessage(JSON.stringify(message));
  } catch {
    // The app went away (page unloading).
  }
}

let lastUnread: number | null = null;

/**
 * Tell the app the unread count (for its icon badge): only inside the app,
 * and only when it changed since the last report.
 */
export function reportUnreadToApp(count: number): void {
  if (!isNativeApp()) return;
  const n = Math.max(0, Math.floor(count));
  if (n === lastUnread) return;
  lastUnread = n;
  postToApp({ type: "unread", count: n });
}

/** For tests: forget the last reported count. */
export function resetUnreadReport(): void {
  lastUnread = null;
}

const str = (v: unknown, max = 100_000): string => (typeof v === "string" ? v.slice(0, max) : "");

/** A message from the app, checked; null when it is not one we know. */
export function parseAppMessage(raw: unknown): AppMessage | null {
  let m: Record<string, unknown>;
  try {
    m = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>);
  } catch {
    return null;
  }
  if (!m || typeof m !== "object") return null;
  switch (m.type) {
    case "push-registration": {
      const r = {
        device_id: str(m.device_id, 64),
        push_ref: str(m.push_ref, 1024),
        p256dh: str(m.p256dh, 200),
        auth: str(m.auth, 100),
        name: str(m.name, 100),
      };
      if (!r.device_id || !r.push_ref || !r.p256dh || !r.auth) return null;
      return { type: "push-registration", ...r };
    }
    case "compose": {
      const list = Array.isArray(m.attachments) ? m.attachments : [];
      const attachments = list
        .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
        .map((a) => ({ name: str(a.name, 255) || "attachment", type: str(a.type, 200) || "application/octet-stream", data: str(a.data, 50_000_000) }))
        .filter((a) => a.data !== "");
      return {
        type: "compose",
        to: str(m.to, 10_000),
        cc: str(m.cc, 10_000),
        bcc: str(m.bcc, 10_000),
        subject: str(m.subject, 1000),
        body: str(m.body),
        attachments,
        ...(m.share === true ? { share: true } : {}),
      };
    }
    case "open":
      return typeof m.hash === "string" ? { type: "open", hash: m.hash } : null;
    case "back":
      return { type: "back" };
    case "resume":
      return { type: "resume" };
    case "capabilities":
      return { type: "capabilities", bridge_login: m.bridge_login === true };
    case "bridge-login-result": {
      const status = LOGIN_STATUSES.find((x) => x === m.status);
      if (typeof m.id !== "string" || !status) return null;
      const fields: Record<string, string> = {};
      if (m.fields && typeof m.fields === "object") {
        for (const [k, v] of Object.entries(m.fields as Record<string, unknown>)) if (typeof v === "string" && v.length <= 65_536) fields[k] = v;
      }
      return { type: "bridge-login-result", id: m.id, status, fields };
    }
    default:
      return null;
  }
}

/** Only a view of this app (`#/mail/INBOX/12`, `#/calendar`, ...): never another page or a script. */
export function isAppHash(hash: string): boolean {
  if (hash.length > 2048 || !/^#\/[^\s<>"'`\\]*$/.test(hash)) return false;
  return hashToView(hash) !== null;
}

type Handler = (message: AppMessage) => void;
const handlers = new Set<Handler>();

/**
 * Receive the app's messages (one listener on the bridge, fanned out).
 * Returns the unsubscribe function; a no-op outside the app.
 */
export function onAppMessage(handler: Handler): () => void {
  const b = bridge();
  if (!b) return () => {};
  handlers.add(handler);
  b.onmessage = (event) => {
    const message = parseAppMessage(event?.data);
    if (!message) return;
    if (message.type === "capabilities") setCapabilities({ bridgeLogin: message.bridge_login });
    for (const h of [...handlers]) h(message);
  };
  return () => {
    handlers.delete(handler);
  };
}

// --- the app device, for sign-out (X-Native-Device) and Settings ----------

const DEVICE_KEY = "rave-native-device";

export function nativeDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}

export function setNativeDeviceId(id: string | null): void {
  try {
    if (id) localStorage.setItem(DEVICE_KEY, id);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    // Not kept: sign-out then cannot name this device; the server drops it with the last session.
  }
}

// --- a compose request waiting for the sign-in ------------------------------

const PENDING_KEY = "rave-pending-native-compose";
const PENDING_MAX_AGE_MS = 30 * 60_000;
// Attachments may be too big for session storage: also kept in memory (the
// sign-in does not reload the page).
let pendingInMemory: { request: ComposeRequest; at: number } | null = null;

export function savePendingCompose(request: ComposeRequest): void {
  pendingInMemory = { request, at: Date.now() };
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pendingInMemory));
  } catch {
    try {
      // Without the attachments, at least the text survives a reload.
      sessionStorage.setItem(PENDING_KEY, JSON.stringify({ request: { ...request, attachments: [] }, at: Date.now() }));
    } catch {
      // only in memory
    }
  }
}

export function pendingCompose(): ComposeRequest | null {
  let found = pendingInMemory;
  if (!found) {
    try {
      const raw = sessionStorage.getItem(PENDING_KEY);
      found = raw ? (JSON.parse(raw) as { request: ComposeRequest; at: number }) : null;
    } catch {
      found = null;
    }
  }
  if (!found || typeof found.at !== "number" || Date.now() - found.at > PENDING_MAX_AGE_MS) {
    clearPendingCompose();
    return null;
  }
  return found.request;
}

export function clearPendingCompose(): void {
  pendingInMemory = null;
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // nothing kept
  }
}

/** An attachment from the app (base64, also base64url) as a file. */
export function attachmentToFile(a: ComposeAttachment): File | null {
  try {
    const b64 = a.data.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
    const raw = atob(b64 + "===".slice((b64.length + 3) % 4));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], a.name, { type: a.type });
  } catch {
    return null;
  }
}

// --- what the app can do (its `capabilities` message) ----------------------

export type AppCapabilities = { bridgeLogin: boolean };
const NO_CAPABILITIES: AppCapabilities = { bridgeLogin: false };
let capabilities = NO_CAPABILITIES;
const capabilityListeners = new Set<() => void>();

function setCapabilities(c: AppCapabilities): void {
  if (c.bridgeLogin === capabilities.bridgeLogin) return;
  capabilities = c;
  for (const l of [...capabilityListeners]) l();
}

/** The app's capabilities (none outside the app, or from an older app). */
export function appCapabilities(): AppCapabilities {
  return capabilities;
}

/** For useSyncExternalStore. */
export function subscribeAppCapabilities(listener: () => void): () => void {
  capabilityListeners.add(listener);
  return () => {
    capabilityListeners.delete(listener);
  };
}

/** For tests: forget what the app said. */
export function resetAppCapabilities(): void {
  capabilities = NO_CAPABILITIES;
}

// --- signing in to a chat network in the app (a bridge's cookies step) ------

export type BridgeLoginField = {
  id: string;
  required?: boolean;
  pattern?: string;
  sources?: { type: string; name: string; cookie_domain?: string; request_url_regex?: string }[];
};

export type BridgeLoginRequest = {
  network: string;
  /** Shown in the app's top bar. */
  name: string;
  url: string;
  userAgent?: string;
  fields: BridgeLoginField[];
  extractJs?: string;
};

export type BridgeLoginResult = { status: BridgeLoginStatus; fields: Record<string, string> };

let loginSeq = 0;

/**
 * Open the network's sign-in page in the app and wait for the fields it
 * found. The values only come back here; the caller submits them to the
 * bridge as the step's answer.
 */
export function startBridgeLogin(req: BridgeLoginRequest): Promise<BridgeLoginResult> {
  const id = `login-${Date.now().toString(36)}-${++loginSeq}`;
  return new Promise((resolve) => {
    if (!isNativeApp()) {
      resolve({ status: "unsupported", fields: {} });
      return;
    }
    const off = onAppMessage((m) => {
      if (m.type !== "bridge-login-result" || m.id !== id) return;
      off();
      resolve({ status: m.status, fields: m.fields });
    });
    postToApp({
      type: "bridge-login",
      id,
      network: req.network,
      name: req.name,
      url: req.url,
      user_agent: req.userAgent ?? null,
      fields: req.fields,
      extract_js: req.extractJs ?? null,
    });
  });
}
