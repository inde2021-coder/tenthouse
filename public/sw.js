/* Cache only the public app shell. Never cache ERP/API responses or private business data. */
const CACHE_NAME = 'rk-tent-erp-shell-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Admin/customer APIs can contain PII, bookings and payment information.
  // Keep them network-only, including offline failures; never use app-shell fallback.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request).catch(() => new Response(
      JSON.stringify({ error: 'नेटवर्क उपलब्ध नहीं है; निजी ERP डेटा अभी प्राप्त नहीं किया जा सकता।' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
    )));
    return;
  }

  event.respondWith(
    fetch(request).then(response => {
      const cacheControl = response.headers.get('Cache-Control') || '';
      if (response.ok && !/no-store/i.test(cacheControl) && !request.headers.has('Authorization')) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const shell = await caches.match('./index.html');
        if (shell) return shell;
      }
      return Response.error();
    })
  );
});
