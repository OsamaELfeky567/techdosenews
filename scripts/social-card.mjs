// Social image card (1200x630) for photo posts: article image + translucent navy overlay, TD logo, our own social icons. No other site's logo.
// Usage: node scripts/social-card.mjs <article-url> <out.jpg>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [url, out] = process.argv.slice(2);
const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const meta = (h, p) => { const m = h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, 'i')) || h.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${p}["']`, 'i')); return m ? dec(m[1]) : ''; };
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…'; };
const WM = /gsmarena|wccftech|sammobile|phonearena|gettyimages|shutterstock|alamy|youtube|ytimg|twimg|fbcdn|instagram/i;
const html = await (await fetch(url, { headers: { 'user-agent': 'td-arabi-card' } })).text();
const title = meta(html, 'og:title'), section = meta(html, 'article:section') || 'تقنية';
let img = meta(html, 'og:image'), data = '';
if (img && !WM.test(img)) { try { const r = await fetch(img, { headers: { 'user-agent': 'td-arabi-card' } }); if (r.ok) data = `data:${r.headers.get('content-type') || 'image/jpeg'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`; } catch {} }
const ICON = {
  fb: '<svg viewBox="0 0 24 24" width="30" height="30"><path fill="#fff" d="M13.5 22v-8h2.7l.5-3.2h-3.2V8.9c0-.9.4-1.7 1.8-1.7h1.5V4.4S15.9 4.2 14.7 4.2c-2.6 0-4.2 1.5-4.2 4.3v2.3H7.8V14h2.7v8z"/></svg>',
  ig: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="2"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1" fill="#fff" stroke="none"/></svg>',
  tg: '<svg viewBox="0 0 24 24" width="30" height="30"><path fill="#fff" d="M21.5 4.3 2.9 11.5c-1.1.4-1.1 1.1-.2 1.3l4.7 1.5 1.8 5.5c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.2-2.1 4.6 3.4c.8.5 1.5.2 1.7-.8l3-14.3c.3-1.2-.4-1.7-1.3-1.2zM8.5 13.7l9.6-6c.5-.3.9-.1.5.2l-7.8 7.1-.3 3.2z"/></svg>',
  web: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>',
};
const chip = (ic, label, bg) => `<div class=chip style="background:${bg}">${ICON[ic]}<span>${label}</span></div>`;
const page = `<meta charset=utf-8><style>@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@600;800&display=swap');
*{margin:0;box-sizing:border-box}html,body{width:1200px;height:630px;overflow:hidden}
body{font-family:Cairo,'Noto Sans Arabic',sans-serif;direction:rtl;color:#fff;position:relative;background:#0b1530}
.bg{position:absolute;inset:0;background:#0b1530 ${data ? `url('${data}')` : ''} center/cover}
.ov{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,21,48,.35) 0%,rgba(14,60,110,.45) 45%,rgba(11,21,48,.92) 100%)}
.in{position:absolute;inset:0;padding:38px 56px;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}
.logo{font-size:44px;font-weight:800;background:rgba(11,21,48,.55);border:2px solid rgba(255,255,255,.25);border-radius:22px;padding:2px 26px}.logo span{color:#38bdf8}
.tag{background:#0ea5e9;font-size:30px;font-weight:800;border-radius:28px;padding:2px 28px}
h1{margin-top:auto;font-size:58px;font-weight:800;line-height:1.35;text-shadow:0 4px 24px rgba(0,0,0,.6)}
.row{display:flex;gap:14px;margin-top:26px;justify-content:flex-start;direction:ltr}
.chip{display:flex;align-items:center;gap:10px;border-radius:30px;padding:6px 20px 6px 14px;font-size:25px;font-weight:600;border:2px solid rgba(255,255,255,.3)}
</style><div class=bg></div><div class=ov></div><div class=in>
<div class=top><div class=logo>TD <span>بالعربي</span></div><div class=tag>${esc(section)}</div></div>
<h1>${esc(short(title, 100))}</h1>
<div class=row>${chip('web', 'td-arabi.com', 'rgba(255,255,255,.14)')}${chip('tg', 't.me/TDArabi_News', '#229ed9')}${chip('ig', '@td_arabi', 'linear-gradient(45deg,#f09433,#dc2743,#bc1888)')}${chip('fb', 'tdarabi', '#1877f2')}</div></div>`;
const tmp = path.resolve(path.dirname(out), '_card.html'), png = tmp.replace('.html', '.png');
fs.writeFileSync(tmp, page);
execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1200,630', '--virtual-time-budget=12000', `--screenshot=${png}`, 'file://' + tmp], { stdio: 'ignore', timeout: 60000 });
execFileSync('convert', [png, '-background', '#0b1530', '-flatten', '-quality', '90', out]);
fs.rmSync(tmp); fs.rmSync(png);
console.log(JSON.stringify({ ok: true, out, hasImage: !!data }));
