/* Retired path. The site used to register this file at scope '/' (it carried the PWA cache and an
   OneSignal importScripts nobody needed any more), while /push-sw.js registered the same scope for
   web push - so one silently replaced the other. Everything now lives in /sw.js.
   This stub exists only so an install still holding the old worker drops it: it unregisters itself
   and clears the old caches, then never comes back. Do not add logic here. */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.filter(function (k) { return k.indexOf('td-static-') === 0; }).map(function (k) { return caches.delete(k); }));
    } catch (e) {}
    try { await self.registration.unregister(); } catch (e) {}
  })());
});
