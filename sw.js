// Retire the root-scoped worker registered by the first local PWA preview.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await caches.delete('chord-trainer-pwa-v1');
    await self.registration.unregister();
  })());
});
