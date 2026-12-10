/*
 * GembaLoop service worker — deliberately small.
 *  - caches only static build assets and icons (never API responses, never photos, never HTML with data)
 *  - navigation: network first; when offline, the cached app shell opens instead of the browser's error page.
 *    The shell holds no data: with no server the app says so and shows nothing from a cache. Drafts and unsent
 *    records stay in the page's own storage and are shown / resent once the server answers again.
 *    This is NOT full offline sync.
 *  - on logout the page posts {type:'logout'} and every cache is deleted.
 */
const CACHE = 'gl-static-v1';
const SHELLS = ['/app', '/demo'];

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'logout') event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});

const isStatic = (url) => url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/pglite/');

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Authenticated data and photos always go to the network and are never stored.
  if (url.pathname.startsWith('/api/')) return;

  if (isStatic(url)) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === 'navigate') {
    const shell = SHELLS.find((s) => url.pathname === s || url.pathname.startsWith(s + '/'));
    if (!shell) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          // The shell HTML contains no user data (the app loads data through the API after start-up).
          if (res.ok && res.type === 'basic' && !res.redirected) {
            // Clone NOW: once `res` is handed to the page its body is in use and a later clone() throws,
            // which would silently leave the shell uncached.
            const copy = res.clone();
            event.waitUntil(caches.open(CACHE).then((cache) => cache.put(shell, copy)).catch(() => undefined));
          }
          return res;
        })
        .catch(async () => (await caches.match(shell)) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })),
    );
  }
});
