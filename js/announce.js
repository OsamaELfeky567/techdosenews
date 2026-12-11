/* Section announcements: one banner per new section, shown for 3 days from its announce date.
   Queue lives in /data/sections.json. No ads inside the banner, dismissible, and never blocks content. */
(function () {
  var DAY = 864e5, SHOW_DAYS = 3;
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  fetch('/data/sections.json?ts=' + Date.now(), { cache: 'no-cache' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || !Array.isArray(data.sections)) return;
      var now = Date.now(), pick = null;
      for (var i = 0; i < data.sections.length; i++) {
        var s = data.sections[i], t0 = Date.parse(s.announce_at);
        if (!t0 || isNaN(t0)) continue;
        if (now >= t0 && now < t0 + SHOW_DAYS * DAY) { pick = s; break; }
      }
      if (!pick) return;
      // no banner on the section's own pages: the CTA would only point at the page you are on
      var here = String(location.pathname || '/').replace(/\/index\.html$/, '/');
      var target = String(pick.url || '/');
      if (target.length > 1) {
        var t = target.replace(/\/$/, '') + '/';
        if (here === t || here.indexOf(t) === 0) return;
      }
      try { if (localStorage.getItem('td_ann_' + pick.id)) return; } catch (e) {}
      var css = document.createElement('style');
      css.textContent =
        '.td-ann{position:relative;display:flex;align-items:center;gap:12px;margin:14px auto;max-width:1100px;padding:12px 16px;border-radius:12px;' +
        'background:linear-gradient(135deg,#111827,#1f2937);color:#fff;font-family:inherit;box-shadow:0 6px 18px rgba(15,23,36,.22)}' +
        '.td-ann .td-ann-i{font-size:1.35rem;line-height:1;flex:0 0 auto}' +
        '.td-ann .td-ann-t{flex:1;min-width:0;font-size:.95rem;line-height:1.55}' +
        '.td-ann .td-ann-t b{display:block;font-size:1.02rem;margin-bottom:2px}' +
        '.td-ann .td-ann-t span{opacity:.92;font-size:.88rem}' +
        '.td-ann .td-ann-a{flex:0 0 auto;background:#fff;color:#111827;font-weight:800;font-size:.88rem;padding:9px 18px;border-radius:8px;text-decoration:none;white-space:nowrap}' +
        '.td-ann .td-ann-x{flex:0 0 auto;background:transparent;border:0;color:rgba(255,255,255,.85);font-size:1.25rem;line-height:1;padding:4px 8px;cursor:pointer}' +
        '@media(max-width:520px){.td-ann{flex-wrap:wrap;padding:12px;margin:10px 10px}.td-ann .td-ann-a{width:100%;text-align:center}}' +
        '[data-theme=dark] .td-ann{background:linear-gradient(135deg,#1a2332,#0f1724);border:1px solid rgba(255,255,255,.08)}';
      document.head.appendChild(css);
      var box = el('div', 'td-ann');
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', 'قسم جديد على الموقع');
      box.setAttribute('data-section', pick.id);
      var ico = el('span', 'td-ann-i', pick.icon || '✨');
      var txt = el('div', 'td-ann-t');
      txt.appendChild(el('b', null, pick.title_ar || ''));
      if (pick.desc_ar) txt.appendChild(el('span', null, pick.desc_ar));
      var a = el('a', 'td-ann-a', pick.cta_ar || 'شوف القسم');
      a.href = pick.url || '/';
      var x = el('button', 'td-ann-x', '×');
      x.setAttribute('aria-label', 'إغلاق التنبيه');
      x.onclick = function () { try { localStorage.setItem('td_ann_' + pick.id, '1'); } catch (e) {} box.remove(); };
      box.appendChild(ico); box.appendChild(txt); box.appendChild(a); box.appendChild(x);
      var main = document.querySelector('main');
      if (main) { main.insertBefore(box, main.firstChild); }
      else {
        var hdr = document.querySelector('header');
        if (hdr && hdr.parentNode) hdr.parentNode.insertBefore(box, hdr.nextSibling);
        else document.body.insertBefore(box, document.body.firstChild);
      }
    })
    .catch(function () {});
})();
