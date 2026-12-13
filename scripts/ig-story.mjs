// 1080x1920 Instagram/Facebook story card for one published article.
// Article image (own, no other site's logo) + navy overlay + TD logo + headline.
// Usage: node scripts/ig-story.mjs <article-url> <slug>   -> writes stories/<cairo-date>/<slug>.jpg
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [url, slugArg] = process.argv.slice(2);
if (!url) { console.log(JSON.stringify({ ok: false, error: 'usage: ig-story.mjs <url> <slug>' })); process.exit(1); }
const dec = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const meta = (h, p) => {
  const m = h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, 'i'))
    || h.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${p}["']`, 'i'));
  return m ? dec(m[1]) : '';
};

// --- text guard: only characters the Cairo webfont actually draws ------------
// Anything else (Hangul, CJK, emoji, unassigned symbols) renders as an empty box
// in headless Chrome, so it is removed before the card is drawn and reported back.
const OK_BODY = "\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF0-9A-Za-z\\u0660-\\u0669\\u06F0-\\u06F9 \\u2000-\\u206F\\u060C\\u061B\\u061F.,:;!?()\\[\\]\\-\\u2013\\u2014'\"%+\\/\\\\|&*#@_=<>~^";
const ALLOWED_RE = new RegExp("[" + OK_BODY + "]");
const STRIP_G = new RegExp("[^" + OK_BODY + "]", "g");
const cleanText = (s) => {
  const raw = String(s || "");
  const removed = [...raw].filter((ch) => !ALLOWED_RE.test(ch));
  const out = raw.replace(STRIP_G, "").replace(/\s{2,}/g, " ").trim();
  return { out, removed: [...new Set(removed)] };
};
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…'; };
// never use another site's or agency's watermarked image
const WM = /gsmarena|wccftech|sammobile|phonearena|gettyimages|shutterstock|alamy|istockphoto|youtube|ytimg|twimg|fbcdn|instagram|dreamstime|123rf|depositphotos/i;

const slug = String(slugArg || '').replace(/[^a-z0-9-]/gi, '').slice(0, 80) || 'story';
const cairoDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const outDir = path.join('stories', cairoDate);
const out = path.join(outDir, `${slug}.jpg`);

let title = '', section = 'تقنية', img = '', html = '';
try {
  // src is a local built page (preferred: the live URL is not published yet at render time) or an http URL
  html = /^https?:/i.test(url)
    ? await (await fetch(url, { headers: { 'user-agent': 'td-arabi-story' } })).text()
    : fs.readFileSync(url, 'utf8');
  title = meta(html, 'og:title');
  section = meta(html, 'article:section') || 'تقنية';
  img = meta(html, 'og:image');
} catch (e) { console.log(JSON.stringify({ ok: false, error: 'fetch failed: ' + e.message })); process.exit(1); }
if (!title) { console.log(JSON.stringify({ ok: false, error: 'no title on page' })); process.exit(1); }
const gTitle = cleanText(title), gSection = cleanText(section);
if (gTitle.removed.length) { console.log(JSON.stringify({ ok: false, error: 'unsupported glyphs in title - card not drawn', removed: gTitle.removed, title })); process.exit(1); }
title = gTitle.out; section = gSection.out || 'تقنية';
if (title.length < 12) { console.log(JSON.stringify({ ok: false, error: 'title unusable after glyph guard', title })); process.exit(1); }
if (/\b404\b|غير موجودة|Page not found/i.test(title)) { console.log(JSON.stringify({ ok: false, error: 'page looks like a 404, no story made', title })); process.exit(1); }

let data = '';
const OWN = /\/og-v3\.jpg|og-image\.png|\/og\.jpg/i; // our own branded fallback already carries the logo
if (img && OWN.test(img)) {
  // prefer the article's own inline photo over the pre-branded og card
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (m) {
    const cand = m[1].startsWith('http') ? m[1] : 'https://td-arabi.com' + (m[1].startsWith('/') ? '' : '/') + m[1];
    if (!OWN.test(cand) && !WM.test(cand)) img = cand;
  }
}
if (img && !WM.test(img) && !OWN.test(img)) {
  try {
    const r = await fetch(img, { headers: { 'user-agent': 'td-arabi-story' } });
    if (r.ok) data = `data:${r.headers.get('content-type') || 'image/jpeg'};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`;
  } catch {}
}

const ICON = {
  tg: '<svg viewBox="0 0 24 24" width="34" height="34"><path fill="#fff" d="M21.5 4.3 2.9 11.5c-1.1.4-1.1 1.1-.2 1.3l4.7 1.5 1.8 5.5c.2.6.4.8.8.8.4 0 .6-.2.9-.5l2.2-2.1 4.6 3.4c.8.5 1.5.2 1.7-.8l3-14.3c.3-1.2-.4-1.7-1.3-1.2zM8.5 13.7l9.6-6c.5-.3.9-.1.5.2l-7.8 7.1-.3 3.2z"/></svg>',
  ig: '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#fff" stroke-width="2"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r="1" fill="#fff" stroke="none"/></svg>',
  fb: '<svg viewBox="0 0 24 24" width="34" height="34"><path fill="#fff" d="M13.5 22v-8h2.7l.5-3.2h-3.2V8.9c0-.9.4-1.7 1.8-1.7h1.5V4.4S15.9 4.2 14.7 4.2c-2.6 0-4.2 1.5-4.2 4.3v2.3H7.8V14h2.7v8z"/></svg>',
};
const chip = (ic, label, bg) => `<div class="chip" style="background:${bg}">${ICON[ic]}<span>${label}</span></div>`;

const page = `<meta charset="utf-8"><style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@600;800;900&display=swap');
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:Cairo,'Noto Sans Arabic',sans-serif;direction:rtl;color:#fff;position:relative;background:#0b1530}
.bg{position:absolute;inset:0;background:#0b1530 ${data ? `url('${data}')` : ''} center/cover}
.ov{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,21,48,.86) 0%,rgba(11,21,48,.30) 26%,rgba(11,21,48,.55) 52%,rgba(11,21,48,.96) 78%,#0b1530 100%)}
.in{position:absolute;inset:0;padding:110px 72px 150px;display:flex;flex-direction:column}
.top{display:flex;justify-content:flex-start;align-items:center}
.logo{font-size:62px;font-weight:900;background:rgba(11,21,48,.62);border:3px solid rgba(255,255,255,.28);border-radius:28px;padding:6px 34px}
.logo span{color:#38bdf8}
.tag{background:#0ea5e9;font-size:40px;font-weight:800;border-radius:36px;padding:6px 34px}
.mid{margin-top:auto}
.kicker{display:block;width:fit-content;background:rgba(255,255,255,.16);border:2px solid rgba(255,255,255,.3);border-radius:30px;padding:6px 26px;font-size:32px;font-weight:700;margin-bottom:26px}
h1{font-size:82px;font-weight:900;line-height:1.32;text-shadow:0 6px 34px rgba(0,0,0,.75)}
.cta{margin-top:34px;display:flex;align-items:center;gap:22px}
.cta .t{font-size:40px;font-weight:800;color:#7dd3fc}
.cta .u{font-size:34px;font-weight:700;color:rgba(255,255,255,.82);margin-inline-start:auto;letter-spacing:.5px}
.site{display:inline-block;margin-top:34px;font-size:58px;font-weight:900;color:#fff;background:rgba(11,21,48,.55);border:4px solid rgba(255,255,255,.55);border-radius:46px;padding:10px 46px;text-shadow:0 4px 18px rgba(0,0,0,.5)}
</style>
<div class="bg"></div><div class="ov"></div><div class="in">
  <div class="top"><div class="tag">${esc(section)}</div></div>
  <div class="mid">
    <div class="kicker">خبر تقني</div>
    <h1>${esc(short(title, 120))}</h1>
    <div><span class="site">TD بالعربي</span></div>
    <div class="cta"><div class="t">التفاصيل الكاملة</div><div class="u">td-arabi.com</div></div>
  </div>
</div>`;

fs.mkdirSync(outDir, { recursive: true });
const tmp = path.join(outDir, '_story.html'), png = path.join(outDir, '_story.png');
fs.writeFileSync(tmp, page);
try {
  execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1080,1920', '--virtual-time-budget=12000', `--screenshot=${png}`, 'file://' + path.resolve(tmp)],
    { stdio: 'ignore', timeout: 90000 });
  execFileSync('convert', [png, '-background', '#0b1530', '-flatten', '-quality', '88', out], { stdio: 'ignore', timeout: 60000 });
} finally {
  fs.rmSync(tmp, { force: true }); fs.rmSync(png, { force: true });
}
// keep only the last 7 story folders
try {
  const dirs = fs.readdirSync('stories').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const d of dirs.slice(0, Math.max(0, dirs.length - 7))) fs.rmSync(path.join('stories', d), { recursive: true, force: true });
} catch {}
const ok = fs.existsSync(out) && fs.statSync(out).size > 20000;
console.log(JSON.stringify({ ok, out, url: `https://td-arabi.com/${out.replace(/\\/g, '/')}`, title, stripped: gTitle.removed, hasImage: !!data, bytes: ok ? fs.statSync(out).size : 0 }));
