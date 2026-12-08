importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");

/* TD بالعربي — PWA service worker.
   The site is a news site: articles must never be served from an old cache.
   So this worker caches ONLY static assets (stylesheet, scripts, icons, fonts).
   HTML, JSON, feeds, sitemaps and everything else go straight to the network, untouched.
   There is no offline page and no full-site offline cache on purpose. */
var TD_CACHE = 'td-static-v6';
var TD_STATIC = [
  /^\/style\.css$/,
  /^\/script\.js$/,
  /^\/js\/[\w.-]+\.js$/,
  /^\/icons\//,
  /^\/favicon\.(ico|png)$/,
  /^\/img\/tb\//
];

self.addEventListener('install', function () {
  self.skipWaiting();
});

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
    return hit || net;                        // stale-while-revalidate: instant paint, update for the next visit
  })());
});
