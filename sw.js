// Service worker: aplikace funguje i bez internetu. Soubory jedné verze se stáhnou najednou
// a mění se jen s novou verzí, aby se nesmíchala stará a nová. CACHE proto obsahuje verzi aplikace.
const CACHE = 'svycar-1.6.8';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/icon.svg',
  'css/style.css',
  'js/app.js',
  'js/about.js',
  'js/model.js',
  'js/dutch.js',
  'js/matching.js',
  'js/roundrobin.js',
  'js/team.js',
  'js/teamui.js',
  'js/sync.js',
  'js/syncui.js',
  'js/vendor/qrcode.js',
  'js/tiebreaks.js',
  'js/trf.js',
  'js/store.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      // jen vlastní mezipaměti: na stejné adrese (github.io) běží i jiné aplikace
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('svycar-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(req, { ignoreSearch: true }))
      .then((hit) => hit || fetch(req)),
  );
});
