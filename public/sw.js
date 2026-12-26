// Himal Jet service worker: kept only so the app stays installable and older versions clean up.
// It deliberately has no fetch handler: the build output (/_next/static) and the versioned terrain
// file are already cached by the browser for a year (immutable headers), so a second copy in Cache
// Storage only cost disk space, double downloads on the first visit and risked stale pages.
// Earlier versions (himaljet-v1..v3) cached the game for offline play; this removes those caches.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("himaljet-")).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
