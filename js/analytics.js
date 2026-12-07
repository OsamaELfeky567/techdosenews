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
  (function(c,l,a,r,i,t,y){
    c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
    t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
    y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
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

/* Adsterra Social Bar zone 32725627 (td-arabi.com): appended to the document once per page. */
(function () {
  if (window.__tdSocialBar) return;
  window.__tdSocialBar = true;
  function load() {
    try {
      var s = document.createElement("script");
      s.setAttribute("data-cfasync", "false");
      s.async = true;
      s.src = "https://bauval.org/14/5d124486f6475971c29e248f3a8010cf";
      (document.body || document.documentElement).appendChild(s);
    } catch (e) {}
  }
  if (document.body) load(); else document.addEventListener("DOMContentLoaded", load);
})();
