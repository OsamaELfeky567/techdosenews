// Branded 1200x630 Open Graph card per article (our own design, no third-party images).
// Rendered with headless Chrome; if Chrome is missing or fails, callers fall back to the article image.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CHROME = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];

function findChrome() {
  for (const c of CHROME) { const r = spawnSync(c, ['--version'], { encoding: 'utf8' }); if (r.status === 0) return c; }
  return null;
}
let chrome;

const ICON = {
  fb: '<svg viewBox="0 0 24 24" width="30" height="30"><path fill="#fff" d="M13.5 22v-8h2.7l.5-3.2h-3.2V8.9c0-.9.4-1.7 1.8-1.7h1.5V4.4S15.9 4.2 14.7 4.2c-2.6 0-4.2 1.5-4.2 4.3v2.3H7.8V14h2.7v8z"/></svg>',
  ig: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="2"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1" fill="#fff" stroke="none"/></svg>',
  tg: '<svg viewBox="0 0 24 24" width="30" height="30"><path fill="#fff" d="M21.5 4.3 2.9 11.5c-1.1.4-1.1 1.1-.2 1.3l4.7 1.5 1.8 5.5c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.2-2.1 4.6 3.4c.8.5 1.5.2 1.7-.8l3-14.3c.3-1.2-.4-1.7-1.3-1.2zM8.5 13.7l9.6-6c.5-.3.9-.1.5.2l-7.8 7.1-.3 3.2z"/></svg>',
  web: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>',
};
const chip = (ic, label, bg) => `<div class="chip" style="background:${bg}">${ICON[ic]}<span>${label}</span></div>`;
export function cardHtml(title, category0, bgData) {
  const category = String(category0 || "").split("|")[0].trim().slice(0, 28);
  let t = String(title).trim(); if (t.length > 100) t = t.slice(0, 100).replace(/\s+\S*$/, '') + '…';
  const size = t.length > 80 ? 52 : 58;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html{width:1200px;height:630px;overflow:hidden}body{position:absolute;left:0;top:0;width:1200px;height:630px;font-family:'Cairo','Noto Sans Arabic',sans-serif;color:#fff;background:#0b1530;overflow:hidden}
.bg{position:absolute;inset:0;background:#0b1530 ${bgData ? `url(${bgData}) center/cover no-repeat` : ''}}
.ov{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,21,48,.35) 0%,rgba(14,60,110,.45) 45%,rgba(11,21,48,.92) 100%)}
.in{position:absolute;inset:0;padding:38px 56px;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}
.logo{font-size:44px;font-weight:800;background:rgba(11,21,48,.55);border:2px solid rgba(255,255,255,.25);border-radius:22px;padding:2px 26px}.logo span{color:#38bdf8}
.tag{background:#0ea5e9;font-size:30px;font-weight:800;border-radius:28px;padding:2px 28px}
h1{margin-top:auto;font-size:${size}px;font-weight:800;line-height:1.35;text-shadow:0 4px 24px rgba(0,0,0,.6)}
.row{display:flex;gap:14px;margin-top:26px;justify-content:flex-start;direction:ltr}
.chip{display:flex;align-items:center;gap:10px;border-radius:30px;padding:6px 20px 6px 14px;font-size:25px;font-weight:600;border:2px solid rgba(255,255,255,.3)}
</style></head><body><div class="bg"></div><div class="ov"></div><div class="in">
<div class="top"><div class="logo">TD <span>بالعربي</span></div>${category ? `<div class="tag">${esc(category)}</div>` : '<div></div>'}</div>
<h1>${esc(t)}</h1>
<div class="row">${chip('web', 'td-arabi.com', 'rgba(255,255,255,.14)')}${chip('tg', 't.me/TDArabi_News', '#229ed9')}${chip('ig', 'instagram.com/td_arabi', 'linear-gradient(45deg,#f09433,#dc2743,#bc1888)')}${chip('fb', 'tdarabi', '#1877f2')}</div>
</div></body></html>`;
}

// returns true when out exists (already or newly rendered)
function fetchBg(url) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  const r = spawnSync('curl', ['-sL', '-m', '20', '-A', 'Mozilla/5.0', '-e', 'https://td-arabi.com/', '-w', '%{http_code} %{content_type}', '-o', '-', url], { maxBuffer: 30 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return null;
  const buf = r.stdout; const tail = buf.slice(-80).toString('latin1');
  const m = tail.match(/(\d{3}) (image\/[a-z+.-]+)\s*$/i);
  if (!m || m[1] !== '200') return null;
  const body = buf.slice(0, buf.length - m[0].length);
  if (body.length < 5000 || /svg|gif/i.test(m[2])) return null;
  return 'data:' + m[2] + ';base64,' + body.toString('base64');
}

// imgUrl: the article's real image (source or licensed stock); it becomes the card background under a light brand tint.
const WM = /gsmarena|wccftech|sammobile|phonearena|gettyimages|shutterstock|alamy|youtube|ytimg|twimg|fbcdn|instagram/i; // hosts whose photos usually carry another site's logo: plain navy card instead
export function ensureCard(out, title, category, imgUrl) {
  if (fs.existsSync(out) && fs.statSync(out).size > 5000) return true;
  const bgData = WM.test(imgUrl || '') ? null : fetchBg(imgUrl);
  if (chrome === undefined) chrome = findChrome();
  if (!chrome) return false;
  const tmpPng = path.join(os.tmpdir(), 'ogcard-' + process.pid + '-' + Date.now() + '.png');
  const tmp = path.join(os.tmpdir(), 'ogcard-' + process.pid + '-' + Date.now() + '.html');
  fs.writeFileSync(tmp, cardHtml(title, category, bgData));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1200,630', '--virtual-time-budget=6000', '--screenshot=' + tmpPng, 'file://' + tmp], { encoding: 'utf8', timeout: 60000 });
  fs.rmSync(tmp, { force: true });
  let ok = r.status === 0 && fs.existsSync(tmpPng) && fs.statSync(tmpPng).size > 5000;
  if (ok) ok = toJpeg(tmpPng, out);
  fs.rmSync(tmpPng, { force: true });
  if (!ok) fs.rmSync(out, { force: true });
  return ok;
}

// ---------- text-light variant for Discover (no headline text) ----------
export function isWatermarked(u) { return WM.test(u || ''); }

export function cleanHtml(category0, bgData) {
  const category = String(category0 || '').split('|')[0].trim().slice(0, 28);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html{width:1200px;height:630px;overflow:hidden}body{position:absolute;left:0;top:0;width:1200px;height:630px;font-family:'Cairo','Noto Sans Arabic',sans-serif;color:#fff;background:#0b1530;overflow:hidden}
.bg{position:absolute;inset:0;background:#0b1530 ${bgData ? `url(${bgData}) center/cover no-repeat` : ''}}
.ov{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,21,48,.14) 0%,rgba(14,60,110,.18) 55%,rgba(11,21,48,.32) 100%)}
.in{position:absolute;inset:0;padding:34px 44px}
.logo{display:inline-block;font-size:34px;font-weight:800;background:rgba(11,21,48,.5);border:2px solid rgba(255,255,255,.22);border-radius:18px;padding:2px 20px}.logo span{color:#38bdf8}
</style></head><body><div class="bg"></div><div class="ov"></div><div class="in"><div class="logo">TD <span>بالعربي</span></div></div></body></html>`;
}

// Renders the article photo under a light brand tint with only the small logo: no headline, no chips.
// Used for Discover / structured data only; the social og:image stays the branded card.
export let lastCleanStatus = '';

export function binAvailable(name) { const r = spawnSync(name, ['--version'], { encoding: 'utf8' }); return r.status === 0; }

function toJpeg(png, out) {
  const tries = ['convert', 'magick'];
  for (let i = 0; i < tries.length; i++) { const c = spawnSync(tries[i], [png, '-quality', '85', '-sampling-factor', '4:2:0', out], { timeout: 30000 }); if (c.status === 0 && fs.existsSync(out) && fs.statSync(out).size > 5000) return true; }
  fs.rmSync(out, { force: true });
  return false;
}

// Text-light Discover image: the article photo at 1200x630, a light navy tint, and the small TD logo.
// Rendered with ImageMagick (fast, no fonts); headless Chrome is only a fallback when IM is missing.
export function ensureCleanCard(out, category, imgUrl) {
  if (fs.existsSync(out) && fs.statSync(out).size > 5000) { lastCleanStatus = 'exists'; return true; }
  if (WM.test(imgUrl || '')) { lastCleanStatus = 'no-photo'; return false; }
  const src = path.join(os.tmpdir(), 'ogclean-src-' + process.pid + '-' + Date.now() + '.img');
  const dl = spawnSync('curl', ['-sL', '-m', '25', '-A', 'Mozilla/5.0', '-e', 'https://td-arabi.com/', '-o', src, imgUrl], { timeout: 40000 });
  if (dl.status !== 0 || !fs.existsSync(src) || fs.statSync(src).size < 5000) { fs.rmSync(src, { force: true }); lastCleanStatus = 'no-photo'; return false; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const logo = path.join(process.cwd(), 'img', 'td-logo.png');
  const args = [src, '-resize', '1200x630^', '-gravity', 'center', '-extent', '1200x630', '-fill', '#0b1530', '-colorize', '12%'];
  if (fs.existsSync(logo)) args.push('(', logo, '-trim', '+repage', '-resize', 'x80', ')', '-gravity', 'southeast', '-geometry', '+36+28', '-composite');
  args.push('-quality', '85', out);
  const bins = ['convert', 'magick'];
  let ok = false;
  for (let i = 0; i < bins.length && !ok; i++) { const c = spawnSync(bins[i], args, { timeout: 60000 }); ok = c.status === 0 && fs.existsSync(out) && fs.statSync(out).size > 5000; }
  fs.rmSync(src, { force: true });
  if (!ok) { // fallback: render the HTML version with headless Chrome
    if (chrome === undefined) chrome = findChrome();
    if (!chrome) { fs.rmSync(out, { force: true }); lastCleanStatus = 'no-chrome'; return false; }
    const bgData = fetchBg(imgUrl);
    if (!bgData) { fs.rmSync(out, { force: true }); lastCleanStatus = 'no-photo'; return false; }
    const tmpPng = path.join(os.tmpdir(), 'ogclean-' + process.pid + '-' + Date.now() + '.png');
    const tmp = path.join(os.tmpdir(), 'ogclean-' + process.pid + '-' + Date.now() + '.html');
    fs.writeFileSync(tmp, cleanHtml(category, bgData));
    const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1200,630', '--virtual-time-budget=6000', '--screenshot=' + tmpPng, 'file://' + tmp], { encoding: 'utf8', timeout: 60000 });
    fs.rmSync(tmp, { force: true });
    ok = r.status === 0 && fs.existsSync(tmpPng) && fs.statSync(tmpPng).size > 5000;
    if (ok) ok = toJpeg(tmpPng, out);
    fs.rmSync(tmpPng, { force: true });
  }
  if (!ok) { fs.rmSync(out, { force: true }); lastCleanStatus = 'render-fail'; return false; }
  lastCleanStatus = 'made';
  return true;
}
