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
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((c) => c.focused && c.visibilityState === "visible")) return;
      await self.registration.showNotification(data.title || "New email", {
        body: data.body || "",
        tag: data.tag || "rav",
        renotify: true,
        icon: "/icon-192.png",
        badge: "/icon-badge.png",
        data: { hash: data.hash || "" },
      });
    })(),
  );
});

// A notification click opens the message: in an open Rav window if there is one,
// otherwise in a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const hash = (event.notification.data && event.notification.data.hash) || "";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const rav = windows.find((c) => new URL(c.url).pathname.startsWith("/mail"));
      if (rav) {
        await rav.focus();
        rav.postMessage({ type: "rav-open", hash });
        return;
      }
      await self.clients.openWindow("/mail" + hash);
    })(),
  );
});
