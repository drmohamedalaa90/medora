// Keeps the app itself on the phone so it opens without internet. Trip data never passes through here.
const V = 'medora-1';
const FILES = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/ui.js', 'js/db.js', 'js/plan.js', 'js/airports.js', 'icons.svg', 'manifest.webmanifest', 'fonts/overpass-latin.woff2', 'fonts/overpass-latin-ext.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('medora-') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => e.data === 'update' && self.skipWaiting());
self.addEventListener('fetch', e => { if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(caches.open(V).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request).then(n => { if (n.ok) { const k = n.clone(); caches.open(V).then(c => c.put(e.request, k)); } return n; }))); });
