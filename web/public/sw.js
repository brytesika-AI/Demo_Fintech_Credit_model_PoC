// Offline-capable shell: app + model data cached; /api/* always goes to the network
// (the UI already falls back to deterministic answers when offline).
const CACHE = "workbench-v10";
const CORE = ["/", "/data/dashboard_data.json", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // network-first for HTML & data (fresh after redeploy), cache-first for hashed assets
  const hashed = url.pathname.startsWith("/assets/");
  e.respondWith(
    hashed
      ? caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); return r; }))
      : fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); return r; })
          .catch(() => caches.match(e.request).then((hit) => hit || caches.match("/")))
  );
});
