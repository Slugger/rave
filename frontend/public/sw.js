// The app's base path (BASE_PATH), from where this worker was registered.
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
// Rave service worker. It makes the app installable, lets notifications work on
// Android and in the installed app, and keeps the app shell so it starts without
// waiting for the network:
// - build files (/_next/static/, hashed and never changed) and icons: from the
//   cache, fetched once;
// - pages: from the network, the cached copy only when the network fails or is
//   slow (so a new deploy is picked up at once);
// - the API is never touched (mail data is kept by the app in IndexedDB).
const STATIC_CACHE = "rave-static-v1";
const PAGE_CACHE = "rave-pages-v1";
const MAX_STATIC = 300;
const PAGE_TIMEOUT_MS = 3000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      for (const name of await caches.keys()) {
        if (name.startsWith("rave-") && !keep.has(name)) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  ),
);

function isStatic(path) {
  return (
    path.startsWith(BASE + "/_next/static/") ||
    /^\/(icon|apple-touch-icon|favicon)[^/]*\.(png|svg|ico)$/.test(path.slice(BASE.length)) ||
    path.endsWith(".woff2")
  );
}

function isPage(request, path) {
  if (request.mode === "navigate") return true;
  const rest = path.slice(BASE.length);
  // Next's static export: page HTML and the .txt payloads client navigation loads.
  return !rest.startsWith("/api/") && !rest.startsWith("/_next/") && (/\.(html|txt)$/.test(rest) || rest === "/manifest.webmanifest");
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    await cache.put(request, res.clone());
    void trim(cache);
  }
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(PAGE_CACHE);
  const network = fetch(request).then(async (res) => {
    if (res.ok && res.type === "basic") await cache.put(request, res.clone());
    return res;
  });
  // A slow network (a phone waking up) falls back to the cached page after a
  // moment; the fresh copy is still stored for next time.
  const timeout = new Promise((resolve) => setTimeout(resolve, PAGE_TIMEOUT_MS));
  try {
    const res = await Promise.race([network, timeout.then(() => undefined)]);
    if (res) return res;
    const cached = await cache.match(request);
    return cached || (await network);
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw new Error("offline and not cached");
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isStatic(url.pathname)) {
    event.respondWith(cacheFirst(request));
  } else if (isPage(request, url.pathname)) {
    event.respondWith(networkFirst(request));
  }
});

// Web Push from the server: new mail while Rav is closed or in the background.
// Not shown when a Rav window is in front: that window shows its own toast.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    (async () => {
      const reminder = data.kind === "reminder";
      const test = data.kind === "test";
      // Mail: the open Rav window shows its own toast. Calendar reminders are
      // always shown, also while Rav is open.
      if (!reminder && !test) {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (windows.some((c) => c.focused && c.visibilityState === "visible")) return;
      }
      await self.registration.showNotification(data.title || "New email", {
        body: reminder ? reminderBody(data) : data.body || "",
        tag: data.tag || "rav",
        renotify: true,
        requireInteraction: reminder,
        icon: BASE + (data.icon || "/icon-192.png"),
        badge: BASE + (data.badge || "/icon-badge.png"),
        data: { hash: data.hash || "" },
      });
    })(),
  );
});

// "In 10 min · 09:30 · Room 3", in the device's own time zone and language.
function reminderBody(data) {
  const start = data.start ? new Date(data.start) : null;
  if (!start || isNaN(start.getTime())) return data.body || "";
  const mins = Math.round((start.getTime() - Date.now()) / 60000);
  const when = mins <= 0 ? "Now" : mins < 60 ? `In ${mins} min` : `In ${Math.round(mins / 6) / 10} h`;
  const time = start.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return [when, time, data.location].filter(Boolean).join(" · ");
}

// A notification click opens the message: in an open Rav window if there is one,
// otherwise in a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const hash = (event.notification.data && event.notification.data.hash) || "";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const rav = windows.find((c) => new URL(c.url).pathname.startsWith(BASE + "/mail"));
      if (rav) {
        await rav.focus();
        rav.postMessage({ type: "rav-open", hash });
        return;
      }
      await self.clients.openWindow(BASE + "/mail" + hash);
    })(),
  );
});
