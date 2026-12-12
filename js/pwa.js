/* TD بالعربي — PWA bootstrap + dark-mode toggle for hand-written pages.
   - installs the manifest/icons/theme-color on pages that do not declare them in the HTML
   - registers the service worker (static assets only; articles are never cached)
   - exposes tdToggleTheme / tdCopyLink for every page
   Free and dependency-free: no libraries, no external services. */
(function () {
  var MOON_ICON = '<svg class="ic-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 13.6A8.6 8.6 0 0 1 10.4 3.4a8.6 8.6 0 1 0 10.2 10.2z"/></svg>';
  var SUN_ICON = '<svg class="ic-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M18.7 5.3l-1.5 1.5M6.8 17.2l-1.5 1.5"/></svg>';
  var d = document.documentElement;
  var stored = function () { try { return localStorage.getItem('td-theme'); } catch (e) { return null; } };
  function paintBtn(mode) {
    var b = document.getElementById('sbThemeToggle');
    if (!b) return;
    var dark = mode === 'dark';
    b.setAttribute('aria-label', dark ? 'الوضع النهاري' : 'الوضع الليلي');
    b.setAttribute('title', dark ? 'الوضع النهاري' : 'الوضع الليلي');
    b.setAttribute('aria-checked', dark ? 'true' : 'false');
  }
  function setTheme(mode) {
    if (mode === 'dark') d.setAttribute('data-theme', 'dark'); else d.removeAttribute('data-theme');
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', mode === 'dark' ? '#0a0e17' : '#ffffff');
    paintBtn(mode);
  }
  window.tdSetTheme = setTheme;
  window.tdToggleTheme = function () {
    var dark = d.getAttribute('data-theme') === 'dark';
    var next = dark ? 'light' : 'dark';
    try { localStorage.setItem('td-theme', next); } catch (e) {}
    setTheme(next);
  };
  window.tdCopyLink = function (btn) {
    var text = (btn && btn.getAttribute('data-url')) || location.href;
    var span = btn && btn.querySelector('span');
    var label = span ? span.textContent : (btn ? btn.textContent : '');
    var setLabel = function (t) { if (!btn) return; if (span) span.textContent = t; else btn.textContent = t; };
    var done = function () { if (!btn) return; setLabel('تم النسخ ✓'); setTimeout(function () { setLabel(label); }, 1600); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) {}
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };

  // follow the device setting while the visitor has not chosen a side
  try {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onScheme = function (e) { if (!stored()) setTheme(e.matches ? 'dark' : 'light'); };
    if (mq.addEventListener) mq.addEventListener('change', onScheme);
    else if (mq.addListener) mq.addListener(onScheme);
  } catch (e) {}

  function boot() {
    paintBtn(d.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    var head = document.head;
    if (!document.querySelector('link[rel="manifest"]')) {
      var l = document.createElement('link'); l.rel = 'manifest'; l.href = '/manifest.webmanifest'; head.appendChild(l);
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      var tc = document.createElement('meta'); tc.name = 'theme-color';
      tc.content = d.getAttribute('data-theme') === 'dark' ? '#0a0e17' : '#ffffff'; head.appendChild(tc);
    }
    if (!document.querySelector('link[rel="apple-touch-icon"][sizes="180x180"]')) {
      var ai = document.createElement('link'); ai.rel = 'apple-touch-icon'; ai.sizes = '180x180'; ai.href = '/icons/apple-touch-icon.png'; head.appendChild(ai);
    }
    // a toggle button for pages whose header has no slot for it yet
    if (!document.getElementById('sbThemeToggle')) {
      var host = document.querySelector('.sb-header-actions') || document.querySelector('.sb-header .sb-container');
      if (host) {
        var b = document.createElement('button');
        b.type = 'button'; b.id = 'sbThemeToggle'; b.className = 'sb-theme-switch';
        b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', 'false');
        b.setAttribute('onclick', 'tdToggleTheme()');
        b.innerHTML = '<span class="sb-sw-knob">' + SUN_ICON + MOON_ICON + '</span>';
        host.appendChild(b);
        paintBtn(d.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* Empty ad slots: when an ad script never fills its slot, the reserved box stays as blank
     space labelled "إعلان". Hide it instead (and reveal it again if it fills late).
     Only the wrapper is hidden; nothing else on the page moves. */
  (function () {
    var SEL = '.td-ad,.ad-container';
    // Presence, not height: a slot we already hid measures 0, so measuring would keep it
    // hidden forever if the ad arrives late.
    function filled(el) {
      if (el.querySelector('iframe,ins')) return true;
      var box = el.querySelector('.td-ad-box');
      if (box) {
        var kids = box.children;
        for (var i = 0; i < kids.length; i++) if (kids[i].tagName !== 'SCRIPT') return true;
      }
      var c = el.querySelector('[id^="container-"]');
      return !!(c && c.children.length);
    }
    function pass() {
      var els = document.querySelectorAll(SEL);
      for (var i = 0; i < els.length; i++) {
        var el = els[i], ok = filled(el);
        if (ok) {
          if (el.getAttribute('data-ad-empty') === '1') { el.removeAttribute('data-ad-empty'); el.style.display = ''; }
        } else if (el.getAttribute('data-ad-empty') !== '1') {
          el.setAttribute('data-ad-empty', '1');
          el.style.display = 'none';
        }
      }
    }
    function start() {
      if (!document.querySelector(SEL)) return;
      pass();
      [700, 2000, 5000, 9000].forEach(function (ms) { setTimeout(pass, ms); });
      if (!window.MutationObserver) return;
      var t = null;
      var mo = new MutationObserver(function () {
        if (t) return;
        t = setTimeout(function () { t = null; pass(); }, 400);
      });
      try { mo.observe(document.body, { childList: true, subtree: true }); } catch (e) { return; }
      setTimeout(function () { mo.disconnect(); }, 20000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  })();

  /* Fresh page check: an open tab (or a back/forward snapshot) keeps showing the HTML it loaded,
     which can be hours old after a deploy. GitHub Pages sends Last-Modified for every page, so on
     return to the tab we ask the server for it and reload once if the live copy is newer. */
  var LOADED_KEY = 'td-page-loaded:';
  function freshCheck() {
    var loaded = 0;
    try { loaded = Number(sessionStorage.getItem(LOADED_KEY + location.pathname) || 0); } catch (e) { return; }
    if (!loaded || loaded > Date.now()) return;
    fetch(location.pathname, { method: 'HEAD', cache: 'no-store' })
      .then(function (r) {
        var lm = r.headers.get('last-modified');
        var t = lm ? Date.parse(lm) : 0;
        if (!t || t <= loaded + 300000) return;          // server copy is not newer than this tab
        try {
          if (sessionStorage.getItem('td-fresh-tried') === lm) return;   // already reloaded for this build
          sessionStorage.setItem('td-fresh-tried', lm);
        } catch (e) { return; }
        location.reload();
      })
      .catch(function () {});
  }
  try { sessionStorage.setItem(LOADED_KEY + location.pathname, String(Date.now())); } catch (e) {}
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') freshCheck(); });
  window.addEventListener('pageshow', function (e) { if (e.persisted) freshCheck(); });
  window.addEventListener('focus', freshCheck);

  // share bar: Instagram has no web share intent, so the button opens the native share sheet
  // where the browser has one, and is hidden where it does not (never a dead button).
  window.tdNativeShare = function (btn) {
    var url = (btn && btn.getAttribute('data-url')) || location.href;
    var title = (btn && btn.getAttribute('data-title')) || document.title;
    if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () {}); }
  };
  if (!navigator.share) {
    var hideNative = function () {
      var b = document.querySelectorAll('.td-sharebar .ig');
      for (var i = 0; i < b.length; i++) b[i].style.display = 'none';
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideNative); else hideNative();
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('/OneSignalSDKWorker.js', { scope: '/' }).catch(function () {});
      } catch (e) {}
    });
  }
})();
