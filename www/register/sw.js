// IslandTill POS register: keeps the app shell available offline.
// Sales already queue offline inside the app; this lets the page itself open with no signal.
const CACHE = 'islandtill-register-v3';
const SHELL = ['./', './manifest.webmanifest', '/img/mark-192.png', '/img/mark-512.png', '/img/mark-64.png', '/img/apple-touch-180.png', '/img/icon-maskable-192.png', '/img/icon-maskable-512.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, u.startsWith('http') ? { mode: 'no-cors' } : {})).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const own = url.origin === location.origin, cdn = url.hostname === 'cdn.jsdelivr.net';
  if (!own && !cdn) return; // Supabase data calls always go straight to the network
  if (cdn) { e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res }))); return }
  // Own pages and images: fresh copy when online, saved copy when offline
  e.respondWith(fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) } return res })
    .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
