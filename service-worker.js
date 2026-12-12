/* Quick Notes — service-worker.js
 * Makes the app open offline. Strategy: answer from the cache instantly,
 * then quietly fetch a fresh copy in the background for next time.
 * If you ever want to force everyone onto a new version, bump CACHE_VERSION.
 */
const CACHE_VERSION = 'quick-notes-v2';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function refresh(request, cacheKey) {
  return fetch(request).then((res) => {
    if (res && res.ok && res.type === 'basic' && !res.redirected) {
      const copy = res.clone();
      return caches.open(CACHE_VERSION).then((c) => c.put(cacheKey, copy)).then(() => res);
    }
    return res;
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Opening the app (any page inside our folder) → the cached index.html.
  const cacheKey = req.mode === 'navigate' ? './index.html' : req;
  const network = refresh(req, cacheKey);
  event.waitUntil(network.then(() => {}, () => {}));
  event.respondWith(
    caches.match(cacheKey, { ignoreSearch: true }).then((cached) => cached || network)
  );
});
