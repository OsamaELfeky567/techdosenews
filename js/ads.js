/* TD بالعربي — ad loader (owner via main, 19 Dec 2026).
   One place for every Adsterra behaviour on the site:
   1) Social Bar (zone 32725627) on every page, appended once, after the page is interactive.
   2) Empty slots collapse: a unit that never fills is hidden and gives its reserved height back,
      so a blocked or unfilled slot never leaves a hole and never shifts the layout.
   Forbidden by the owner: popunder, interstitials, adult units, anything covering the article. */
(function () {
  if (window.__tdAds) return;
  window.__tdAds = true;

  function socialBar() {
    if (window.__tdSocialBar) return;
    window.__tdSocialBar = true;
    try {
      var s = document.createElement('script');
      s.setAttribute('data-cfasync', 'false');
      s.async = true;
      s.src = 'https://bauval.org/14/5d124486f6475971c29e248f3a8010cf';
      (document.body || document.documentElement).appendChild(s);
    } catch (e) {}
  }
  if ('requestIdleCallback' in window) requestIdleCallback(socialBar, { timeout: 3000 });
  else setTimeout(socialBar, 1800);

  // A slot is "filled" when it holds an iframe with real height (banner) or the native container
  // has children. Checked twice: early (3s) and late (9s), because Adsterra fills asynchronously.
  function check() {
    var slots = document.querySelectorAll('[data-ad]');
    for (var i = 0; i < slots.length; i++) {
      var el = slots[i];
      if (el.getAttribute('data-ad-state') === 'filled') continue;
      var ifr = el.querySelector('iframe');
      var nat = el.querySelector('[id^="container-"]');
      var filled = (ifr && ifr.offsetHeight > 10) || (nat && nat.children.length > 0);
      if (filled) { el.setAttribute('data-ad-state', 'filled'); continue; }
      if (el.getAttribute('data-ad-state') === 'checked') {
        el.style.display = 'none';
        el.style.minHeight = '0';
        el.setAttribute('data-ad-state', 'empty');
        document.documentElement.classList.add('td-ad-has-empty');
      } else {
        el.setAttribute('data-ad-state', 'checked');
      }
    }
  }
  function start() { setTimeout(check, 3000); setTimeout(check, 9000); }
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();
