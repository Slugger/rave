/**
 * Web Share Target: Android's share sheet sends a title, text, link and files
 * to the installed app (manifest share_target). The service worker (public/sw.js)
 * receives the POST, keeps the files in Cache Storage and opens the app at
 * `mail?share=<id>`; a GET share, or one the worker could not keep, arrives as
 * `mail?share=inline&title=…&text=…&url=…` or `mail?share=failed`. Like a
 * mailto: link, the share waits in session storage through a login, and the
 * stored files are deleted once they are attached (or given up).
 */

/** Must match SHARE_CACHE in public/sw.js. */
export const SHARE_CACHE = "rave-share-v1";
const PENDING_KEY = "rave-pending-share";
/** Must match SHARE_MAX_AGE_MS in public/sw.js. */
const PENDING_MAX_AGE_MS = 30 * 60_000;
const MAX_TEXT = 100_000;

export type PendingShare =
  | { kind: "stored"; id: string }
  | { kind: "inline"; title: string; text: string; url: string }
  | { kind: "failed" };

export type ShareRejected = { name: string; reason: "count" | "type" | "size" };

export type SharedContent = {
  title: string;
  text: string;
  url: string;
  files: File[];
  rejected: ShareRejected[];
};

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clip = (s: string | null) => (s ?? "").slice(0, MAX_TEXT);

/** The share the app was opened with (see above), or null. */
export function shareFromSearch(search: string): PendingShare | null {
  const q = new URLSearchParams(search);
  const share = q.get("share");
  if (share === null) return null;
  if (share === "failed") return { kind: "failed" };
  if (share === "inline") return { kind: "inline", title: clip(q.get("title")), text: clip(q.get("text")), url: clip(q.get("url")) };
  if (ID_RE.test(share)) return { kind: "stored", id: share.toLowerCase() };
  return null;
}

/**
 * Move a share from the address into this tab's session storage, so it
 * survives a detour through the login page. Returns whether one was found.
 */
export function stashShareFromLocation(): boolean {
  const share = shareFromSearch(window.location.search);
  if (share === null) return false;
  savePendingShare(share);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.hash);
  return true;
}

/** Keep a share until it can be opened (one at a time: a newer one replaces it). */
export function savePendingShare(share: PendingShare): void {
  const old = readPending();
  if (old && old.share.kind === "stored" && !(share.kind === "stored" && share.id === old.share.id)) {
    void discardShare(old.share.id);
  }
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ share, at: Date.now() }));
  } catch {
    // Not kept: it is opened right away if signed in, else lost.
  }
}

function readPending(): { share: PendingShare; at: number } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { share: PendingShare; at: number };
    if (!parsed || typeof parsed.at !== "number" || !parsed.share || typeof parsed.share.kind !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** The stashed share (not removed; see clearPendingShare), or null. An old one is dropped with its files. */
export function pendingShare(): PendingShare | null {
  const pending = readPending();
  if (!pending) return null;
  if (Date.now() - pending.at > PENDING_MAX_AGE_MS) {
    clearPendingShare();
    if (pending.share.kind === "stored") void discardShare(pending.share.id);
    return null;
  }
  return pending.share;
}

export function clearPendingShare(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // nothing kept
  }
}

/** Where the service worker keeps a share's parts (its scope + `__share/<id>/`). */
function sharePrefix(id: string): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
  return `${window.location.origin}${base}/__share/${id}/`;
}

/** The shared title, text, link and files, or null when nothing is stored (any more). */
export async function loadSharedContent(share: PendingShare): Promise<SharedContent | null> {
  if (share.kind === "failed") return null;
  if (share.kind === "inline") return { title: share.title, text: share.text, url: share.url, files: [], rejected: [] };
  if (typeof caches === "undefined") return null;
  const cache = await caches.open(SHARE_CACHE);
  const prefix = sharePrefix(share.id);
  const metaRes = await cache.match(prefix + "meta");
  if (!metaRes) return null;
  const meta = (await metaRes.json()) as {
    title?: string;
    text?: string;
    url?: string;
    files?: { name: string; type: string }[];
    rejected?: ShareRejected[];
  };
  const files: File[] = [];
  for (const [i, f] of (meta.files ?? []).entries()) {
    const res = await cache.match(`${prefix}file/${i}`);
    if (!res) continue;
    files.push(new File([await res.blob()], f.name, { type: f.type }));
  }
  return {
    title: clip(meta.title ?? null),
    text: clip(meta.text ?? null),
    url: clip(meta.url ?? null),
    files,
    rejected: Array.isArray(meta.rejected) ? meta.rejected : [],
  };
}

/** Delete a stored share's text and files. */
export async function discardShare(id: string): Promise<void> {
  try {
    if (typeof caches === "undefined") return;
    const cache = await caches.open(SHARE_CACHE);
    const prefix = sharePrefix(id);
    for (const req of await cache.keys()) {
      if (req.url.startsWith(prefix)) await cache.delete(req);
    }
  } catch {
    // No Cache Storage: nothing was kept.
  }
}

/**
 * The message text for a share: the text, then the link unless the text
 * already holds it (many apps put the link in both).
 */
export function shareBody(content: Pick<SharedContent, "text" | "url">): string {
  const text = content.text.trim();
  const url = content.url.trim();
  if (!url || text.includes(url)) return text;
  return text ? `${text}\n\n${url}` : url;
}

/** Fired when the launch queue hands an open window a share (see useMailtoLaunch). */
export const SHARE_PENDING_EVENT = "rave-share-pending";

// The same share can come twice: as the page's address and from the launch
// queue (which also reports the launch that loaded the page).
let lastShare: { key: string; at: number } | null = null;

/** False when this share was just seen (a repeat of the same launch). */
export function isFreshShare(share: PendingShare): boolean {
  const key = JSON.stringify(share);
  const now = Date.now();
  if (lastShare && lastShare.key === key && now - lastShare.at < 5000) return false;
  lastShare = { key, at: now };
  return true;
}
