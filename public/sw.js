/*
 * ChekueIT service worker: caches the APP SHELL only.
 *
 * Never cached: /api/* (checks, accounts, reports), any non-GET request, and
 * other origins. Verification results must always come fresh from the server.
 *
 * - Page loads: network first; offline, the last cached shell, else offline.html.
 * - /assets/* (content-hashed, immutable): cache first, capped.
 * - Icons, manifest, offline page: cached at install.
 */
const VERSION = 'v1';
const SHELL = `chekueit-shell-${VERSION}`;
const ASSETS = `chekueit-assets-${VERSION}`;
const PRECACHE = ['/offline.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/favicon.svg'];
const MAX_ASSETS = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('chekueit-') && k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache verification or account data

  if (req.mode === 'navigate') {
    // Do not cache shared-report links or the share target with their query strings.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && url.pathname === '/' && !url.search.includes('share=')) {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(async () => (await caches.match('/', { cacheName: SHELL })) || (await caches.match('/offline.html')) || Response.error())
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req, { cacheName: ASSETS }).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(ASSETS).then((c) => c.put(req, copy).then(() => trim(ASSETS, MAX_ASSETS)));
            }
            return res;
          })
      )
    );
    return;
  }

  if (PRECACHE.includes(url.pathname) || url.pathname.startsWith('/icons/')) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
  }
});
