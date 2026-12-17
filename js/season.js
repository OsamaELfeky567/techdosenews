/*!
 * season.js - ambient seasonal layer for td-arabi.com
 * One file, four presets, default off. No dependencies, no network requests.
 * Master switch: set ENABLED = false below, or add ?season=none to the URL.
 */
(function () {
  'use strict';

  /* ---- master switch (one place to turn everything off) ---- */
  var ENABLED = true;
  /* ---------------------------------------------------------- */

  var PRESETS = {
    winter: { count: 150, shape: 'dot',   colors: ['#cfe2f6', '#b9d4ef', '#e3eefa'],               size: [1.4, 3.4], fall: [14, 34], sway: 16, spin: 0,   alpha: [0.45, 0.95] },
    spring: { count: 70,  shape: 'petal', colors: ['#ffd0e0', '#ffbcd3', '#fff1f6'],               size: [3.0, 6.0], fall: [10, 22], sway: 26, spin: 0.6, alpha: [0.45, 0.90] },
    summer: { count: 60,  shape: 'mote',  colors: ['#f0c860', '#e8b94a', '#f7d98a'],               size: [1.5, 3.0], fall: [-12, -4], sway: 12, spin: 0,  alpha: [0.30, 0.70] },
    autumn: { count: 60,  shape: 'leaf',  colors: ['#d9662e', '#b5501f', '#d99a2b', '#8a5a2b'],   size: [3.5, 7.0], fall: [16, 34], sway: 30, spin: 0.8, alpha: [0.55, 0.90] }
  };
  var MOBILE = (window.innerWidth || 999) < 768;
  var FPS_CAP = MOBILE ? 20 : 30;

  // The season follows the visitor's calendar date (owner via main, 17 Dec 2026):
  //   winter 1 Dec - 20 Mar, spring 21 Mar - 20 Jun, summer 21 Jun - 20 Sep, autumn 21 Sep - 30 Nov.
  function seasonByDate(d) {
    var k = (d.getMonth() + 1) * 100 + d.getDate();
    if (k >= 1201 || k <= 320) return 'winter';
    if (k <= 620) return 'spring';
    if (k <= 920) return 'summer';
    if (k <= 1130) return 'autumn';
    return 'winter';
  }

  function wanted() {
    // ?season= is a testing override only (?season=none switches it off for one page view).
    try {
      var q = new URLSearchParams(location.search).get('season');
      if (q && PRESETS[q]) return q;
      if (q === 'none' || q === 'off') return 'none';
    } catch (e) {}
    var s = document.currentScript;
    var d = s && s.getAttribute && s.getAttribute('data-season');
    if (d && (PRESETS[d] || d === 'none')) return d;
    return seasonByDate(new Date());
  }

  var name = wanted();
  if (!ENABLED || name === 'none') return;
  if (window.__tdForceRM) return; // preview-only switch that exercises this branch
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof document === 'undefined') return;

  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:2147483000;contain:strict';
  var ctx = canvas.getContext('2d');
  var cfg, parts = [], W = 0, H = 0, dpr = 1, raf = 0, running = false, last = 0, hidden = false;

  function rnd(a, b) { return a + Math.random() * (b - a); }

  function make() {
    cfg = PRESETS[name];
    var area = Math.max(1, W * H);
    var budget = MOBILE ? 55 : 120;                       // a phone gets a smaller, cheaper field
    var n = Math.min(cfg.count, budget, Math.max(20, Math.round(area / (MOBILE ? 14000 : 8000))));
    parts = [];
    for (var i = 0; i < n; i++) {
      var up = cfg.fall[0] < 0;
      parts.push({
        x: Math.random() * W,
        y: up ? Math.random() * H : Math.random() * H,
        r: rnd(cfg.size[0], cfg.size[1]),
        v: rnd(cfg.fall[0], cfg.fall[1]),
        a: rnd(cfg.alpha[0], cfg.alpha[1]),
        ph: Math.random() * Math.PI * 2,
        sw: rnd(0.4, 1) * cfg.sway,
        rot: Math.random() * Math.PI * 2,
        sp: rnd(-1, 1) * cfg.spin,
        c: cfg.colors[(Math.random() * cfg.colors.length) | 0]
      });
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, MOBILE ? 1 : 2);
    W = window.innerWidth || document.documentElement.clientWidth;
    H = window.innerHeight || document.documentElement.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    make();
  }

  function draw(dt) {
    ctx.clearRect(0, 0, W, H);
    var shape = cfg.shape;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      p.ph += dt * 0.8;
      p.y += p.v * dt;
      p.x += Math.sin(p.ph) * p.sw * dt;
      p.rot += p.sp * dt;
      if (p.y > H + 12) { p.y = -12; p.x = Math.random() * W; }
      else if (p.y < -12) { p.y = H + 12; p.x = Math.random() * W; }
      if (p.x > W + 20) p.x = -20; else if (p.x < -20) p.x = W + 20;

      ctx.globalAlpha = p.a;
      ctx.fillStyle = p.c;
      if (shape === 'dot') {
        ctx.fillRect(p.x, p.y, p.r * 2, p.r * 2);
      } else if (shape === 'mote') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
        ctx.globalAlpha = p.a * 0.35;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 2.6, 0, 6.2832);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        if (shape === 'petal') ctx.ellipse(0, 0, p.r * 1.6, p.r * 0.75, 0, 0, 6.2832);
        else ctx.ellipse(0, 0, p.r * 1.3, p.r * 0.62, 0, 0, 6.2832);
        ctx.fill();
        if (shape === 'leaf') {
          ctx.globalAlpha = p.a * 0.5;
          ctx.strokeStyle = '#00000033';
          ctx.lineWidth = 0.6;
          ctx.beginPath();
          ctx.moveTo(-p.r * 1.2, 0);
          ctx.lineTo(p.r * 1.2, 0);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  function loop(t) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (hidden) return;
    if (t - last < 1000 / FPS_CAP - 1.5) return;
    var dt = Math.min((t - last) / 1000, 0.05) || 0.016;
    last = t;
    draw(dt);
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  function destroy() {
    stop();
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVis);
  }

  var rt;
  function onResize() { clearTimeout(rt); rt = setTimeout(resize, 200); }
  function onVis() {
    hidden = document.hidden;
    if (hidden) { stop(); ctx.clearRect(0, 0, W, H); }
    else start();
  }

  function mount() {
    document.body.appendChild(canvas);
    resize();
    hidden = document.hidden;
    if (!hidden) start();
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    window.TDSeason = { season: name, count: parts.length, set: function (s) { if (PRESETS[s]) { name = s; resize(); start(); window.TDSeason.season = s; window.TDSeason.count = parts.length; } }, off: function () { ENABLED = false; destroy(); } };
  }

  // The field is decoration, and it used to start before the first paint, taking main-thread time away
  // from the hero and the LCP image. It now waits for the load event plus one idle slice, so the first
  // seconds on a phone stay free for the content (18 Dec 2026).
  function whenIdle(fn) {
    if (window.requestIdleCallback) { try { return window.requestIdleCallback(fn, { timeout: 1500 }); } catch (e) {} }
    return setTimeout(fn, 400);
  }
  function boot() {
    var q = '';
    try { q = new URLSearchParams(location.search).get('season') || ''; } catch (e) {}
    if (q) return mount();          // ?season= is a preview, show it at once
    whenIdle(mount);
  }
  if (document.body) { if (document.readyState === 'complete') boot(); else window.addEventListener('load', boot); }
  else document.addEventListener('DOMContentLoaded', function () {
    if (document.readyState === 'complete') boot(); else window.addEventListener('load', boot);
  });
})();
