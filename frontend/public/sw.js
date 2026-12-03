// The app's base path (BASE_PATH), from where this worker was registered.
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
// Rav service worker. It makes the app installable and lets notifications work on
// Android and in the installed app. No offline caching: every request goes to the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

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
