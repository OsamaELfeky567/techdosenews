/* Retired path. Web push used to register this file at scope '/' and PWA caching lived in
   /OneSignalSDKWorker.js at the same scope, so registering one replaced the other.
   Push and caching are both in /sw.js now; this stub only unregisters itself. Do not add logic here. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try { await self.registration.unregister(); } catch (e) {}
  })());
});
