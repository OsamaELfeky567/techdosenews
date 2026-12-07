/* TD بالعربي — PWA bootstrap + dark-mode toggle for hand-written pages.
   - installs the manifest/icons/theme-color on pages that do not declare them in the HTML
   - registers the service worker (static assets only; articles are never cached)
   - exposes tdToggleTheme / tdCopyLink for every page
   Free and dependency-free: no libraries, no external services. */
(function () {
  var d = document.documentElement;
  var stored = function () { try { return localStorage.getItem('td-theme'); } catch (e) { return null; } };
  function paintBtn(mode) {
    var b = document.getElementById('sbThemeToggle');
    if (!b) return;
    var dark = mode === 'dark';
    b.textContent = dark ? '☀️' : '🌙';
    b.setAttribute('aria-label', dark ? 'الوضع النهاري' : 'الوضع الليلي');
    b.setAttribute('title', dark ? 'الوضع النهاري' : 'الوضع الليلي');
    b.setAttribute('aria-pressed', dark ? 'true' : 'false');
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
    var label = btn ? btn.textContent : '';
    var done = function () { if (!btn) return; btn.textContent = 'تم النسخ ✓'; setTimeout(function () { btn.textContent = label; }, 1600); };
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
        b.type = 'button'; b.id = 'sbThemeToggle'; b.className = 'sb-theme-toggle';
        b.setAttribute('onclick', 'tdToggleTheme()');
        b.textContent = d.getAttribute('data-theme') === 'dark' ? '☀️' : '🌙';
        host.appendChild(b);
        paintBtn(d.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('/OneSignalSDKWorker.js', { scope: '/' }).catch(function () {});
      } catch (e) {}
    });
  }
})();
