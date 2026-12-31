// Shows the flight alerts sent by lib/alerts.ts, and opens the flight when one is tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  const { title, body, url, tag } = e.data.json();
  // One notification per flight: the latest news replaces the one before, and still makes a sound.
  e.waitUntil(self.registration.showNotification(title, { body, icon: "/icon-192.png", tag, renotify: Boolean(tag), data: { url } }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
      const there = open.find((c) => c.url === url);
      return there ? there.focus() : self.clients.openWindow(url);
    }),
  );
});
