// /videos/ library: one player page per published video plus an index, with VideoObject schema.
// Reads the meta.json written by the render step, appends to data/videos.json, rebuilds the pages.
// Usage: node scripts/videos-library.mjs --meta video/2026-12-02/evening/meta.json
import fs from 'node:fs';
import path from 'node:path';

const W = 'https://td-bot.td-arabi.workers.dev';
const SITE = 'https://td-arabi.com';
const ROOT = process.env.SITE_ROOT || '.';
const DATA = path.join(ROOT, 'data/videos.json');
const OUT = path.join(ROOT, 'videos');

const args = process.argv.slice(2);
const metas = [];
for (let i = 0; i < args.length; i++) if (args[i] === '--meta') metas.push(args[i + 1]);

const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const iso = s => `PT${Math.max(1, Math.round(s))}S`;
const ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const KIND_AR = { evening: 'موجز الليلة', weekly: 'حصاد الأسبوع', midday: 'ريل الظهيرة' };
// The library is the narrated briefs and reels only. Stories/teasers (am, pm, tease) carry no narration and
// no cover, so they used to land here as blank "٠ ثانية" cards and made the page look stale (owner report, 7 Dec 2026).
const LIBRARY_KINDS = new Set(Object.keys(KIND_AR));

let lib = [];
try { lib = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch { lib = []; }
if (!Array.isArray(lib)) lib = [];

lib = lib.filter(v => LIBRARY_KINDS.has(v.kind) && v.duration > 0 && v.cover);

for (const m of metas) {
  if (!m || !fs.existsSync(m)) continue;
  const j = JSON.parse(fs.readFileSync(m, 'utf8'));
  if (!j.date || !j.kind) continue;
  if (!LIBRARY_KINDS.has(j.kind) || !(j.duration > 0)) { console.log('library: skipped', j.date, j.kind, '(no narration/duration)'); continue; }
  const slug = `${j.date}-${j.kind}`;
  const entry = {
    slug, date: j.date, kind: j.kind,
    title: `${KIND_AR[j.kind] || 'فيديو'} - ${new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date(j.date + 'T12:00:00Z'))}`,
    duration: Math.round(j.duration || 0),
    video: `${W}/v/${slug}.mp4`,
    cover: `${W}/c/${slug}.jpg`,
    stories: (j.stories || []).map(s => ({ url: s.url, title: s.title, sec: s.sec || '' })),
    at: new Date().toISOString(),
  };
  const i = lib.findIndex(x => x.slug === slug);
  if (i >= 0) lib[i] = { ...lib[i], ...entry }; else lib.push(entry);
}
lib.sort((a, b) => (a.slug < b.slug ? 1 : -1));
fs.mkdirSync(path.dirname(DATA), { recursive: true });
fs.writeFileSync(DATA, JSON.stringify(lib.slice(0, 400), null, 1));

const HEAD = (title, desc, extra = '') => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="robots" content="noindex,follow">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap" rel="stylesheet">
${extra}
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Cairo,system-ui,sans-serif;background:#080d18;color:#e2e8f0;direction:rtl;line-height:1.6}
a{color:#38bdf8;text-decoration:none}
.wrap{max-width:1100px;margin:0 auto;padding:28px 18px 64px}
header{display:flex;justify-content:space-between;align-items:center;padding:14px 0 26px;border-bottom:1px solid #1e293b;margin-bottom:28px}
.logo{font-size:26px;font-weight:900;color:#fff}.logo b{color:#38bdf8}
.nav a{font-size:15px;color:#94a3b8;margin-inline-start:18px}
h1{font-size:clamp(22px,4vw,34px);font-weight:900;margin:10px 0 6px}
.meta{color:#94a3b8;font-size:14px;margin-bottom:18px}
.player{background:#000;border-radius:18px;overflow:hidden;margin:0 auto 22px;max-width:440px}
video{width:100%;height:auto;display:block;max-height:78vh;background:#000}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px}
.card{background:#0f172a;border:1px solid #1e293b;border-radius:16px;overflow:hidden;display:flex;flex-direction:column}
.card img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block;background:#111c2f}
.card .t{padding:12px 14px;font-weight:700;font-size:15px;color:#e2e8f0}
.card .d{padding:0 14px 14px;color:#94a3b8;font-size:13px}
ul.stories{margin:18px 0 0;padding-inline-start:20px}ul.stories li{margin-bottom:8px;font-size:15px}
.tag{display:inline-block;background:#f9731622;border:1px solid #f97316;color:#fdba74;border-radius:999px;padding:2px 12px;font-size:12px;margin-inline-end:8px}
footer{margin-top:40px;padding-top:20px;border-top:1px solid #1e293b;color:#64748b;font-size:13px}
@media(max-width:640px){.wrap{padding:18px 14px 48px}.nav a{margin-inline-start:12px;font-size:14px}}
</style></head><body><div class="wrap">
<header><div class="logo">TD <b>بالعربي</b></div><div class="nav"><a href="/">الرئيسية</a><a href="/videos/">الفيديوهات</a><a href="/news/">الأخبار</a></div></header>`;

fs.mkdirSync(OUT, { recursive: true });
for (const v of lib) {
  const dir = path.join(OUT, v.slug);
  fs.mkdirSync(dir, { recursive: true });
  const desc = v.stories.length ? `${v.title} - ${v.stories.map(s => s.title).join(' | ')}` : v.title;
  const ld = {
    '@context': 'https://schema.org', '@type': 'VideoObject',
    name: v.title, description: desc, thumbnailUrl: [v.cover],
    uploadDate: `${v.date}T21:30:00+02:00`, duration: iso(v.duration),
    contentUrl: v.video, embedUrl: `${SITE}/videos/${v.slug}/`,
    publisher: { '@type': 'Organization', name: 'TD بالعربي', url: SITE },
  };
  const html = `${HEAD(v.title, desc, `<link rel="canonical" href="${SITE}/videos/${v.slug}/">
<script type="application/ld+json">${JSON.stringify(ld)}</script>`)}
<h1>${esc(v.title)}</h1><div class="meta">${v.duration > 0 ? ar(v.duration) + " ثانية · " : ""}${esc(v.date)}</div>
<div class="player"><video controls preload="metadata" playsinline poster="${v.cover}" src="${v.video}"></video></div>
${v.stories.length ? `<ul class="stories">${v.stories.map(s => `<li><span class="tag">${esc(s.sec || 'تقنية')}</span>${s.url ? `<a href="${esc(s.url)}">${esc(s.title)}</a>` : esc(s.title)}</li>`).join('')}</ul>` : ''}
<footer>TD بالعربي · <a href="${SITE}">td-arabi.com</a> · <a href="https://t.me/TDArabi_News">تيليجرام</a></footer></div></body></html>`;
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}

const indexLd = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'فيديوهات TD بالعربي', url: `${SITE}/videos/` };
const index = `${HEAD('فيديوهات TD بالعربي', 'موجز تقني يومي بصوت مذيع: أهم أخبار التقنية في أقل من دقيقة.', `<link rel="canonical" href="${SITE}/videos/"><script type="application/ld+json">${JSON.stringify(indexLd)}</script>`)}
<h1>فيديوهات TD بالعربي</h1><div class="meta">موجز يومي بصوت مذيع · ${ar(lib.length)} فيديو</div>
<div class="grid">${lib.map(v => `<a class="card" href="/videos/${v.slug}/"><img src="${v.cover}" alt="${esc(v.title)}" loading="lazy"><div class="t">${esc(v.title)}</div><div class="d">${v.duration > 0 ? ar(v.duration) + " ثانية" : ""}</div></a>`).join('')}</div>
<footer>TD بالعربي · <a href="${SITE}">td-arabi.com</a></footer></div></body></html>`;
fs.writeFileSync(path.join(OUT, 'index.html'), index);
console.log(JSON.stringify({ ok: true, videos: lib.length }));
