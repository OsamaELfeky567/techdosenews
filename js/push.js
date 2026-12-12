/* Web push opt-in (OneSignal v16). Polite: custom soft prompt after engagement, never blocks content.
   App ID (public, safe) is served from /js/onesignal-app-id.txt so it is managed in one place. */
(function () {
  var debug = location.search.indexOf('tdpush=debug') > -1;
  var ua = navigator.userAgent, iOS = /iPad|iPhone|iPod/.test(ua);
  var standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  // iOS in a browser tab cannot subscribe at all: web push there needs the site added to the Home Screen.
  // Only Safari can add a web app to the Home Screen, and an in-app browser (Facebook, Instagram, ...) cannot.
  // On those, web push is impossible, so stay quiet instead of offering a button that cannot work.
  var iosOther = /(CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|TikTok|musical_ly|Twitter)/i.test(ua);
  if (iOS && iosOther) return;
  var iosHint = iOS && !standalone;
  if (!iosHint && (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window))) return;
  if (!iosHint && Notification.permission === 'denied' && !debug) return; // the visitor blocked notifications at browser level

  var shown = false, loaded = false;
  function loadSDK(APP_ID, cb) {
    if (debug) return cb();
    if (loaded) return cb(); loaded = true;
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    OneSignalDeferred.push(function (OS) { OS.init({ appId: APP_ID, notifyButton: { enable: false }, promptOptions: { slidedown: { prompts: [] } } }).then(cb); });
    var s = document.createElement('script'); s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'; s.defer = true; document.head.appendChild(s);
  }
  function snooze(days) { try { localStorage.setItem('td_push_snooze', Date.now() + days * 864e5); } catch (e) {} }
  // Already granted (a previous visit, or granted in another tab): register silently, no UI at all.
  if (!iosHint && Notification.permission === 'granted' && !debug) {
    fetch('/js/onesignal-app-id.txt').then(function (r) { return r.text(); }).then(function (t) {
      var APP_ID = t.trim();
      if (!/^[0-9a-f-]{36}$/i.test(APP_ID)) return;
      loadSDK(APP_ID, function () {});
    }).catch(function () {});
    return;
  }
  try {
    if (localStorage.getItem('td_push_closed') && !debug) return; // legacy permanent flag from older visits
    var until = +localStorage.getItem('td_push_snooze') || 0;
    if (Date.now() < until && !debug) return;
    var views = (+localStorage.getItem('td_views') || 0) + 1; localStorage.setItem('td_views', views);
  } catch (e) { return; }
  function show() {
    if (shown) return; shown = true;
    var d = document.createElement('div');
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'تفعيل الإشعارات'); d.dir = 'rtl';
    // A fixed card covers whatever is under it. On an article page it sits just above the sticky share
    // bar, which is what it was built for; on any other page (prices, category, home) it goes into the
    // page flow at the top of the content so it never sits on top of a price row or a paragraph.
    var host = document.querySelector('.td-sharebar') ? null : (document.querySelector('main') || document.querySelector('.sb-article') || document.body);
    var box = host ? 'position:relative;z-index:5;margin:0 0 16px;' : 'position:fixed;z-index:1200;bottom:76px;';
    d.style.cssText = iosHint
      // iPhone: one line, one small button. No steps, no paragraph.
      ? box + (host ? '' : 'right:12px;left:12px;max-width:370px;margin:0 0 0 auto;') + 'display:flex;align-items:center;gap:8px;background:var(--surface,#fff);color:var(--text,#111);border:1px solid var(--border,#e2e8f0);border-radius:12px;box-shadow:0 6px 18px rgba(0,0,0,.14);padding:10px 12px;font-family:inherit;font-size:.82rem;line-height:1.45;animation:tdp .3s ease'
      : box + (host ? '' : 'right:14px;left:14px;max-width:400px;margin:0 0 0 auto;') + 'background:var(--surface,#fff);color:var(--text,#111);border:1px solid var(--border,#e2e8f0);border-top:3px solid var(--accent,#c81e1e);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:14px 16px;font-family:inherit;font-size:.92rem;line-height:1.6;animation:tdp .35s ease';
    d.innerHTML = '<style>@keyframes tdp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}</style>' + (iosHint
      ? '<span style="flex:1;min-width:0">🔔 أضف الموقع للشاشة الرئيسية للإشعارات</span><button id="tdp-no" style="flex:0 0 auto;background:var(--accent,#c81e1e);color:#fff;border:0;border-radius:999px;padding:6px 12px;font:inherit;font-size:.78rem;font-weight:700;cursor:pointer">تمام</button>'
      : '<button id="tdp-x" aria-label="إغلاق" style="position:absolute;top:6px;left:8px;background:transparent;border:0;color:var(--muted,#64748b);font-size:1.15rem;line-height:1;padding:4px 6px;cursor:pointer">×</button><b style="display:block;margin-bottom:2px">🔔 لا يفوتك أي خبر جديد</b><span style="color:var(--muted,#64748b)">فعّل الإشعارات ويوصلك كل خبر تقني أول بأول. تقدر تلغيها في أي وقت.</span><div style="display:flex;gap:8px;margin-top:10px"><button id="tdp-yes" style="flex:1;background:var(--accent,#c81e1e);color:#fff;border:0;border-radius:8px;padding:9px 12px;font:inherit;font-weight:700;cursor:pointer">تفعيل</button><button id="tdp-no" style="background:transparent;color:var(--muted,#64748b);border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:9px 14px;font:inherit;cursor:pointer">إغلاق</button></div>');
    if (host) host.insertBefore(d, host.firstChild); else document.body.appendChild(d);
    function close() { snooze(180); d.remove(); }
    d.querySelector('#tdp-no').onclick = close;
    var x = d.querySelector('#tdp-x');
    if (x) x.onclick = close;
    if (!d.querySelector('#tdp-yes')) return;
    d.querySelector('#tdp-yes').onclick = function () {
      d.remove(); snooze(3650);
      if (debug) return;
      // Ask natively inside the click gesture; then init OneSignal to register the subscription.
      var after = function () {
        if (Notification.permission !== 'granted') return;
        fetch('/js/onesignal-app-id.txt').then(function (r) { return r.text(); }).then(function (t) {
          var APP_ID = t.trim();
          if (!/^[0-9a-f-]{36}$/i.test(APP_ID)) return;
          loadSDK(APP_ID, function () {});
        }).catch(function () {});
      };
      try {
        var p = Notification.requestPermission();
        if (p && p.then) p.then(after); else after();
      } catch (e) { after(); }
    };
  }
  // Polite trigger: after 15 s AND scrolled 35%, or on the 2nd+ page view after 10 s. Never in the first seconds.
  var t0 = Date.now(), scrolled = false;
  addEventListener('scroll', function () { var h = document.documentElement; if (h.scrollTop / ((h.scrollHeight - h.clientHeight) || 1) > .35) scrolled = true; }, { passive: true });
  var iv = setInterval(function () {
    var s = (Date.now() - t0) / 1000;
    if (shown) return clearInterval(iv);
    if ((s > 15 && scrolled) || (views > 1 && s > 10) || (debug && s > 2)) { clearInterval(iv); show(); }
  }, 1000);
})();
