/* twenty no longer uses a service worker.
 *
 * Older installs still check this URL for updates. This file replaces the old
 * push worker, clears its caches, and unregisters itself so no background
 * worker keeps running on the device.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {
      /* Cache Storage may be unavailable; nothing else to clean. */
    }
    try {
      await self.registration.unregister();
    } catch {
      /* Already unregistered. */
    }
  })());
});
