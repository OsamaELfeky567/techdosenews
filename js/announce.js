/* Section announcements: one banner per new section, shown for 3 days from its announce date.
   Queue lives in /data/sections.json. No ads inside the banner, dismissible, and never blocks content. */
(function () {
  var DAY = 864e5, SHOW_DAYS = 3;

  var ICONS = {
    prices: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/><circle cx="7" cy="7" r="1.4"/>',
    'free-tools': '<rect x="3" y="8" width="18" height="12" rx="2.4"/><path d="M8.6 8V6.2a2 2 0 0 1 2-2h2.8a2 2 0 0 1 2 2V8"/><path d="M3 13.2h18"/>',
    guides: '<path d="M4.2 5.6A2.6 2.6 0 0 1 6.8 3H19v18H6.8a2.6 2.6 0 0 1-2.6-2.6z"/><path d="M8.2 3v18"/>',
    compare: '<path d="M12 4.2v15.6"/><path d="M6.2 7.8h11.6"/><path d="M6.2 7.8l-2.9 5.6h5.8z"/><path d="M17.8 7.8l-2.9 5.6h5.8z"/>',
    phones: '<rect x="5" y="2" width="14" height="20" rx="2.6"/><path d="M12 18.4h.01"/>',
    videos: '<circle cx="12" cy="12" r="8.6"/><path d="M10.2 8.5l5.6 3.5-5.6 3.5z"/>'
  };
  function iconSvg(id) {
    var body = ICONS[id] || '<path d="M12 3.4l1.8 4.5 4.5 1.8-4.5 1.8L12 16l-1.8-4.5L5.7 9.7l4.5-1.8z"/>';
    return '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block">' + body + '</svg>';
  }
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
        '.td-ann .td-ann-i{flex:0 0 auto;display:flex;align-items:center;color:#fff;opacity:.95}' +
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
      var ico = el('span', 'td-ann-i');
      ico.innerHTML = iconSvg(pick.id);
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
