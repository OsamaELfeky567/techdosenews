/* TD بالعربي — one service worker for the whole site (owner audit via main, 16 Dec 2026).
   Before this file the scope had two owners: /OneSignalSDKWorker.js (PWA cache + a OneSignal import
   nobody used any more) and /push-sw.js (web push), both registered at scope '/', so whichever
   registered last took the scope and the other silently stopped working.
   Now: caching of static assets only, plus web push. Articles, JSON, feeds and sitemaps always go to
   the network — this is a news site and a stale article is worse than a slow one.
   Registered by js/pwa.js and by the inline header script in scripts/build-site.mjs. */

var TD_CACHE = 'td-static-v7';
var TD_STATIC = [
  /^\/style\.css$/,
  /^\/fonts\//,
  /^\/script\.js$/,
  /^\/js\/[\w.-]+\.js$/,
  /^\/icons\//,
  /^\/favicon\.(ico|png)$/,
  /^\/img\/tb\//
];
var API = 'https://td-bot.td-arabi.workers.dev';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return k.indexOf('td-static-') === 0 && k !== TD_CACHE; })
      .map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var isStatic = TD_STATIC.some(function (re) { return re.test(url.pathname); });
  if (!isStatic) return;                      // news pages, data and feeds: always network, never cached
  event.respondWith((async function () {
    var cache = await caches.open(TD_CACHE);
    var hit = await cache.match(req);
    var net = fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(function () { return hit; });
    return hit || net;                        // stale-while-revalidate: instant paint, update next visit
  })());
});

/* ---- web push (self-hosted, no third party) --------------------------------------------------
   The worker sends a payload-less push; this wakes, asks our API for the latest article and shows it. */
self.addEventListener('push', function (event) {
  event.waitUntil((async function () {
    var data = { title: 'TD بالعربي', url: 'https://td-arabi.com/' };
    try {
      var r = await fetch(API + '/push/latest?t=' + Date.now());
      if (r.ok) { var j = await r.json(); if (j && j.title) data = j; }
    } catch (e) {}
    await self.registration.showNotification(data.title, {
      body: 'خبر تقني جديد على TD بالعربي',
      icon: 'https://td-arabi.com/icon-192.png',
      badge: 'https://td-arabi.com/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: 'td-article',
      data: { url: data.url || 'https://td-arabi.com/' }
    });
  })());
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || 'https://td-arabi.com/';
  event.waitUntil((async function () {
    var all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (var i = 0; i < all.length; i++) { if (all[i].url === url && 'focus' in all[i]) return all[i].focus(); }
    return self.clients.openWindow(url);
  })());
});
