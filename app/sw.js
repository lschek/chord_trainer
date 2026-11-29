const CACHE_PREFIX = `chord-trainer-install-${self.registration.scope}-`;
const CACHE = CACHE_PREFIX + 'v4';
const shell = [
  './', '../style.css', './pwa.css', './manifest.webmanifest',
  './icons/touch.png', './icons/icon-192.png', './icons/icon-512.png',
  '../src/app.js', './pwa.js', '../src/ui.js', '../src/picker.js',
  '../src/accompaniment.js', '../src/chords.js', '../src/display.js',
  '../src/metronome.js', '../src/microphone.js', '../src/pitch.js',
  '../src/settings.js', '../src/tuner.js',
].map((path) => new URL(path, self.registration.scope).href);
const shellURLs = new Set(shell);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(shell.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const isStart = url.pathname === new URL(self.registration.scope).pathname ||
    url.pathname === new URL('index.html', self.registration.scope).pathname;
  const key = event.request.mode === 'navigate' && isStart ? shell[0] : event.request.url;
  if (!shellURLs.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(key) ?? fetch(event.request);
  })());
});
