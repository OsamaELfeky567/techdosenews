/* TD بالعربي — ad loader (owner via main, 19 Dec 2026).
   One place for every Adsterra behaviour on the site: empty slots collapse, so a unit that never
   fills is hidden and gives its reserved height back (no hole, no layout shift).
   Forbidden by the owner: popunder, interstitials, adult units, anything covering the article. */
(function () {
  if (window.__tdAds) return;
  window.__tdAds = true;

  // Social Bar zone 32725627 is NOT loaded (18 Dec 2026). In a real browser that zone serves an
  // interstitial overlay (bauval.org/20 -> full-page canvas with a close button) that covers the
  // article, and the owner forbids interstitials and anything that covers the content. It comes back
  // only with a zone that does not serve that format.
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
