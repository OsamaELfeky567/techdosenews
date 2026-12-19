/* Third-party gate (18 Dec 2026). GTM, Clarity, StatCounter, the Meta pixel and the AdSense loader all
   used to run before the page was interactive: 1.0-1.4s of main-thread blocking on a mid-range phone.
   Nothing here is needed to read the site, so it all starts on the first real interaction, or 4s after
   load, or 8s at the latest. The gtag stub stays immediate so any inline call still queues. */
window.dataLayer = window.dataLayer || [];
window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
window.adsbygoogle = window.adsbygoogle || [];
function __tdBoot() {
(function() {
  'use strict';
  var id = 'G-XJD3ENNWK9';
  if (window.tdnGaLoaded) return;
  window.tdnGaLoaded = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function(){dataLayer.push(arguments);};
  gtag('js', new Date());
  gtag('config', id, { send_page_view: true });
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
  document.head.appendChild(s);
  var lastUrl = location.href;
  function handleNav() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      gtag('config', id, { page_path: location.pathname + location.search, send_page_view: false });
      gtag('event', 'page_view', { page_title: document.title, page_location: location.href });
    }
  }
  window.addEventListener('popstate', handleNav);
  var origPushState = history.pushState;
  history.pushState = function() {
    origPushState.apply(this, arguments);
    setTimeout(handleNav, 100);
  };
  // 19 Dec 2026 (owner via main): Clarity is session recording, not a conversion or a performance
  // measurement, so it waits for the page to go idle instead of competing with the article for the
  // main thread. The queue stub is installed immediately so any early event is kept.
  (function(c,l,a,r,i,t,y){
    c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
    var load=function(){ if (c[a].loaded) return; c[a].loaded=1;
      t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
      y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y); };
    if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 4000 }); else setTimeout(load, 3000);
  })(window, document, "clarity", "script", "x9m25ltvs0");
})();
window.sc_project=13370055;window.sc_invisible=1;window.sc_security="c8318a65";window.sc_remove_link=1;
var tdnSc=document.createElement("script");tdnSc.async=true;tdnSc.src="https://www.statcounter.com/counter/counter.js";document.head.appendChild(tdnSc);

/* Meta Pixel - dataset "TD Arabi Site" (1168579639366653). Loaded async; PageView also fires on SPA navigation. */
(function () {
  'use strict';
  var PIXEL_ID = '1168579639366653';
  if (window.tdnPixelLoaded) return;
  window.tdnPixelLoaded = true;
  !function (f, b, e, v, n, t, s) {
    if (f.fbq) return;
    n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!f._fbq) f._fbq = n;
    n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
    t = b.createElement(e); t.async = !0; t.src = v;
    s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
  }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  window.fbq('init', PIXEL_ID);
  window.fbq('track', 'PageView');
  var lastPixelUrl = location.href;
  function pixelNav() {
    if (location.href !== lastPixelUrl) { lastPixelUrl = location.href; window.fbq('track', 'PageView'); }
  }
  window.addEventListener('popstate', pixelNav);
  var pixelPush = history.pushState;
  history.pushState = function () { pixelPush.apply(this, arguments); setTimeout(pixelNav, 100); };
})();

/* Meta Pixel ViewContent on article pages (added 10 Dec 2026, owner request). Fires once per page
   load, after PageView, and only when the page is an article (og:type=article). PageView above is
   untouched. content_ids uses the article slug from the canonical path. */
(function () {
  'use strict';
  if (window.tdnViewContentDone) return;
  var metaOf = function (k) {
    var m = document.querySelector('meta[property="' + k + '"],meta[name="' + k + '"]');
    return m ? (m.getAttribute('content') || '') : '';
  };
  if (metaOf('og:type') !== 'article') return;
  window.tdnViewContentDone = true;
  var parts = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  var slug = parts.length ? parts[parts.length - 1] : '';
  var name = metaOf('td:social_title') || metaOf('og:title') || document.title.replace(/\s*\|\s*TD بالعربي\s*$/, '');
  var category = metaOf('article:section') || '';
  var params = { content_type: 'article', content_name: name };
  if (slug) params.content_ids = [slug];
  if (category) params.content_category = category;
  var fired = false;
  var fire = function () {
    if (fired || !window.fbq) return;
    fired = true;
    window.fbq('track', 'ViewContent', params);
  };
  if (window.fbq) { fire(); return; }
  var t = setInterval(function () { if (window.fbq) { clearInterval(t); fire(); } }, 250);
  setTimeout(function () { clearInterval(t); fire(); }, 10000);
})();

/* Adsterra Social Bar (zone 32725627) removed 8 Dec 2026: overlay ads are off for the AdSense
   review. The zone is still listed in the Adsterra panel; no page loads it. */

/* TD بالعربي — PWA + dark-mode bootstrap for every page template (including ones generated by
   scripts that do not include /js/pwa.js directly). /js/pwa.js itself is idempotent. */
(function () {
  try {
    if (document.querySelector('script[src="/js/pwa.js"]')) return;
    var s = document.createElement('script');
    s.src = '/js/pwa.js'; s.defer = true;
    document.head.appendChild(s);
  } catch (e) {}
})();

/* Referrer host counter (owner request, 16 Dec 2026): the referring hostname only.
   No path, no query string, no IP and no extra cookie; one text/plain beacon per page view. */
(function () {
  'use strict';
  try {
    var ref = document.referrer || '';
    if (!ref) return;
    var h = '';
    try { h = new URL(ref).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return; }
    var own = location.hostname.toLowerCase().replace(/^www\./, '');
    if (!h || h === own) return;
    var url = 'https://td-bot.td-arabi.workers.dev/ref';
    var body = JSON.stringify({ h: h });
    if (navigator.sendBeacon) {
      try { if (navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return; } catch (e) {}
    }
    fetch(url, { method: 'POST', body: body, headers: { 'content-type': 'text/plain' }, keepalive: true }).catch(function () {});
  } catch (e) {}
})();

}
(function () {
  var started = false;
  // Consent gate for the EEA and the UK (18 Dec 2026). Nothing non-essential runs there until the
  // visitor says yes: no Analytics, no pixel, no Clarity, no StatCounter and no AdSense loader.
  // Which countries need the banner: the EEA, the UK and Switzerland.
  var EEA = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','GB','IS','LI','NO','CH'];
  // The country comes from the worker, which reads Cloudflare's own geo of the request (18 Dec 2026).
  // The old version guessed from the device timezone and browser language, so a visitor in Cairo on an
  // en-GB browser saw a banner they did not need. The guess stays only as a fallback if /geo fails.
  var EU = (function () {
    try {
      var c = localStorage.getItem('td_geo');
      if (c) return EEA.indexOf(c) >= 0;
    } catch (e) {}
    try {
      var tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
      if (/^Europe\//.test(tz)) return true;
      var region = String(navigator.language || '').toUpperCase().split('-')[1] || '';
      return EEA.indexOf(region) >= 0;
    } catch (e) { return false; }
  })();
  var geoDone = false;
  var choice = null;
  try { choice = localStorage.getItem('td_consent'); } catch (e) {}
  function banner() {
    if (document.getElementById('tdConsent')) return;
    var d = document.createElement('div');
    d.id = 'tdConsent';
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', 'موافقة الكوكيز');
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483001;background:#0f1724;color:#fff;border-radius:14px;padding:16px 18px;box-shadow:0 12px 30px rgba(0,0,0,.35);font-family:Cairo,system-ui,sans-serif;direction:rtl;max-width:680px;margin:0 auto';
    d.innerHTML = '<div style="font-size:.95rem;line-height:1.7;margin-bottom:10px">نستخدم أدوات قياس وإعلانات (Google Analytics وAdSense وMeta وClarity وStatCounter) لتطوير الموقع. لا تعمل قبل موافقتك، وتقدر ترفض وتقرأ الموقع عادي. <a href="/privacy.html" style="color:#93c5fd">سياسة الخصوصية</a></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button id="tdConsentYes" style="flex:1;min-width:120px;background:#2563eb;color:#fff;border:0;border-radius:9px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer">موافق</button>' +
      '<button id="tdConsentNo" style="flex:1;min-width:120px;background:transparent;color:#fff;border:1px solid #475569;border-radius:9px;padding:10px 16px;font:inherit;cursor:pointer">رفض</button></div>';
    document.body.appendChild(d);
    document.getElementById('tdConsentYes').onclick = function () { save('granted'); go(); };
    document.getElementById('tdConsentNo').onclick = function () { save('denied'); };
  }
  function save(v) {
    choice = v;
    try { localStorage.setItem('td_consent', v); } catch (e) {}
    var d = document.getElementById('tdConsent');
    if (d) d.parentNode.removeChild(d);
  }
  window.__tdConsentReset = function () { try { localStorage.removeItem('td_consent'); } catch (e) {} location.reload(); };
  function go() {
    if (EU && choice !== 'granted') return;
    if (started) return; started = true;
    try { __tdBoot(); } catch (e) {}
    // No AdSense code before the account accepts the site (owner via main, 19 Dec 2026), and never two
    // ad networks on one page: Adsterra is the network that runs now, so the AdSense loader is gone.
    // Restore it the day AdSense approves and Adsterra comes off.
  }
  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'].forEach(function (ev) {
    window.addEventListener(ev, go, { once: true, passive: true });
  });
  // Resolve the country first, then decide: the banner shows only for an EEA/UK visitor who has not
  // answered yet, and tracking waits for that answer there.
  function decide() {
    if (geoDone) return;
    geoDone = true;
    if (EU && !choice) { banner(); return; }
    if (document.readyState === 'complete') setTimeout(go, 4000);
    else window.addEventListener('load', function () { setTimeout(go, 4000); });
    setTimeout(go, 8000);
  }
  var done = false;
  function finish() { if (done) return; done = true; decide(); }
  var ctrl = window.AbortController ? new AbortController() : null;
  var timer = setTimeout(finish, 1200);
  try {
    fetch('https://td-bot.td-arabi.workers.dev/geo', ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var c = String((j && j.country) || '').toUpperCase();
        if (/^[A-Z]{2}$/.test(c)) {
          EU = EEA.indexOf(c) >= 0;
          try { localStorage.setItem('td_geo', c); } catch (e) {}
        }
      })
      .catch(function () {})
      .then(function () { clearTimeout(timer); finish(); });
  } catch (e) { clearTimeout(timer); finish(); }
})();
