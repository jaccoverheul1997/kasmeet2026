// Houdt de app beschikbaar zonder internet. Meetgegevens staan in de database, niet hier.
const CACHE = 'kasmeet-1';
const BESTANDEN = ['./', 'index.html', 'stijl.css', 'app.js', 'kern.js', 'xlsx.js', 'opslag.js', 'stem.js', 'manifest.webmanifest', 'icoon.svg'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BESTANDEN)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((n) => Promise.all(n.filter((x) => x.startsWith('kasmeet-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const kopie = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, kopie))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});
