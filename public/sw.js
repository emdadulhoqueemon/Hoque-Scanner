/* Hoque Scanner service worker — offline app shell.
 * Strategy: cache-first for same-origin static assets, network-first for the
 * HTML shell so new deployments are picked up. PDF.js runtime assets under
 * /pdfjs/ are cached on first use. Documents live in IndexedDB, not here. */
const CACHE = 'hoque-scanner-v4';
const PRECACHE = ['./', './index.html', './favicon.svg', './icon-192.png', './icon-512.png', './manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // HTML navigations: network first, fall back to cached shell (offline)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./'))),
    );
    return;
  }

  // Static assets: cache first, then network (and store)
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && (url.pathname.includes('/assets/') || url.pathname.includes('/pdfjs/') || url.pathname.includes('/opencv/') || url.pathname.includes('/cv/') || /\.(woff2?|svg|png|jpg|css|js|mjs|wasm)$/.test(url.pathname))) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => hit);
    }),
  );
});
