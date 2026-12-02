// Rav service worker. It makes the app installable and lets notifications work on
// Android and in the installed app. No offline caching: every request goes to the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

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
