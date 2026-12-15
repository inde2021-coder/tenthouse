/*
 * DEVELOPER NOTE (हिंदी): Shared PWA service-worker implementation.
 * केवल public app-shell/static assets cache करें; /api/, authenticated, customer,
 * payment या Firebase data कभी cache न करें। तीनों deployable copies byte-identical रखें।
 * Cache policy बदलने पर offline behavior और service-worker regression tests चलाएँ।
 */
/* Safe app-shell cache. Never cache API, customer, payment, or Firebase data. */
const CACHE_NAME = 'rk-tent-erp-shell-v6';
const SHELL = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(SHELL.map(path => cache.add(path))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('rk-tent-erp-shell-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  // Never cache API or dynamic application data, including authenticated GETs.
  if (url.pathname.startsWith('/api/') || url.pathname.includes('/.')) return;

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy)).catch(() => {});
        }
        return response;
      }).catch(() => caches.match('./index.html').then(cached => cached || Response.error()))
    );
    return;
  }

  // Cache only versioned/static assets; do not store arbitrary same-origin GETs.
  const cacheable = ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination)
    || /\.(?:js|css|svg|png|jpe?g|webp|woff2?|ttf|ico|webmanifest)$/i.test(url.pathname);
  if (!cacheable) return;

  event.respondWith(
    fetch(request).then(response => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
      }
      return response;
    }).catch(() => caches.match(request).then(cached => cached || Response.error()))
  );
});
