// Caches the app shell so UpZe opens instantly (and installs as an app). Music and API data are never cached here.
const CACHE = 'upze-web2-v18';
const SHELL = ['./', 'index.html', 'app.css?v=18', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-64.png',
  'js/app.js?v=18', 'js/api.js?v=18', 'js/icons.js?v=18', 'js/nowplaying.js?v=18', 'js/player.js?v=18', 'js/store.js?v=18', 'js/ui.js?v=18', 'js/views.js?v=18', 'js/downloads.js?v=18', 'js/playerfx.js?v=18', 'js/extras.js?v=18', 'js/logic.js?v=18', 'js/home.js?v=18',
  'fonts/inter_regular.ttf', 'fonts/inter_medium.ttf', 'fonts/inter_semibold.ttf', 'fonts/inter_bold.ttf'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // Network-first, bypassing HTTP cache for code/navigation so updates never serve stale JS.
  const fresh = e.request.mode === 'navigate' || /\.(?:html|js|css)$/.test(u.pathname);
  e.respondWith(fetch(e.request, fresh ? { cache: 'no-store' } : undefined).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
