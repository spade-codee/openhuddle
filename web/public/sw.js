// OpenHuddle service worker: makes the app installable and lets it open without a connection.
// - Pages: network first (so a new deploy is picked up right away), cached shell when offline.
// - Build assets (/assets/*, hashed and immutable) and other static files: cache first.
// - Never touches /api, media, or other origins: meetings always talk to the live server.
const VERSION = 'v1';
const SHELL = `openhuddle-shell-${VERSION}`;
const STATIC = `openhuddle-static-${VERSION}`;
const PRECACHE = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png'];
const MAX_STATIC = 120;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('openhuddle-') && ![SHELL, STATIC].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isStatic = (url) =>
  url.pathname.startsWith('/assets/') || url.pathname.startsWith('/backgrounds/') || url.pathname.startsWith('/excalidraw-assets/') || /\.(png|svg|woff2?)$/.test(url.pathname);

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_STATIC))) await cache.delete(k);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put('/', res.clone()));
          return res;
        })
        .catch(() => caches.match('/', { cacheName: SHELL }).then((r) => r || Response.error())),
    );
    return;
  }

  if (isStatic(url) && !req.headers.has('range')) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        // Big files (the speech runtime) are left to the HTTP cache.
        const size = Number(res.headers.get('content-length') || 0);
        if (res.ok && res.type === 'basic' && size < 8 * 1024 * 1024) {
          cache.put(req, res.clone()).then(() => trim(cache));
        }
        return res;
      }),
    );
  }
});
