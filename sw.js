/* Service worker: la app funciona 100% sin internet.
   Responde desde caché y actualiza en segundo plano.
   Al publicar una versión nueva, sube el número de CACHE. */
const CACHE = 'ruleta-v4';
const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'js/app.js',
  'manifest.json',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png'
];
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const red = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copia = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copia));
          }
          return res;
        })
        .catch(() => null);
      const esCodigo = req.mode === 'navigate' || /\.(?:html|js|css)(?:\?|$)/.test(url.pathname + url.search);
      if (cached && !esCodigo) {
        event.waitUntil(red);
        return cached;
      }
      if (cached && esCodigo) {
        return red.then((res) => res || cached);
      }
      return red.then((res) => {
        if (res) return res;
        if (req.mode === 'navigate') return caches.match('./');
        return Response.error();
      });
    })
  );
});
