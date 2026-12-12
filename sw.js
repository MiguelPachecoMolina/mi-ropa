// Guarda la app en el celular para que abra rápido. Los datos siempre vienen de Supabase.
const CACHE = 'mi-ropa-v6';
const PESADOS = 'mi-ropa-modelos-v1'; // quitafondos: se baja una vez y se queda
const ARCHIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'vendor/supabase.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== PESADOS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Primero intenta la red (para tener siempre la versión nueva); si no hay internet, usa la copia.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Archivos grandes que casi nunca cambian: primero la copia guardada.
  if (/\/(models|vendor\/ort|vendor\/webp)\//.test(url.pathname)) {
    e.respondWith(caches.open(PESADOS).then((c) => c.match(e.request).then((r) => r || fetch(e.request).then((n) => {
      if (n.ok) c.put(e.request, n.clone());
      return n;
    }))));
    return;
  }
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
      return r;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
