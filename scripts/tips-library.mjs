// «نصائح IT» section: /tips/ archive + one page per episode, generated from data/tips.json.
// Same rule as every other page on the site: nothing is hand-written on disk, the build writes it.
// Run by build-site.mjs at the end of every build (and standalone: node scripts/tips-library.mjs).
import fs from 'node:fs';
import path from 'node:path';

const SITE = 'https://td-arabi.com';
const ROOT = process.env.SITE_ROOT || '.';
const DATA = path.join(ROOT, 'data/tips.json');
const OUT = path.join(ROOT, 'tips');

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const iso = s => `PT${Math.max(1, Math.round(s))}S`;
const dur = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const jd = o => JSON.stringify(o).replace(/</g, '\\u003c');

let lib = { episodes: [] };
try { lib = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch { lib = { episodes: [] }; }
const eps = (Array.isArray(lib.episodes) ? lib.episodes : []).filter(e => e && e.slug && e.title)
  .sort((a, b) => (b.num || 0) - (a.num || 0));
const section = lib.section || { title: 'نصائح IT', desc: '' };

const HEAD = (title, desc, canonical, extra = '') => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="video.other"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="TD بالعربي">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${canonical}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap" rel="stylesheet">
${extra}
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Cairo,system-ui,sans-serif;background:#0b1220;color:#e8eef7;direction:rtl;line-height:1.7}
a{color:#7cc4ff;text-decoration:none}
.wrap{max-width:1040px;margin:0 auto;padding:0 18px 70px}
header.top{display:flex;justify-content:space-between;align-items:center;padding:18px 0;border-bottom:1px solid #1e2a3d;margin-bottom:26px}
.logo{font-size:26px;font-weight:900;color:#fff}.logo b{color:#e5252a}
.topnav a{color:#93a4bd;margin-inline-start:18px;font-size:15px}
h1{font-size:clamp(24px,4.4vw,38px);font-weight:900;line-height:1.35;margin:6px 0 10px}
.lead{color:#9fb0c9;font-size:17px;margin-bottom:22px}
.player{background:#000;border-radius:20px;overflow:hidden;border:1px solid #22314a;margin:0 auto 10px;max-width:460px}
video{width:100%;display:block;max-height:78vh;background:#000}
.meta{color:#8fa3bf;font-size:14px;text-align:center;margin-bottom:26px}
.card{background:#101a2b;border:1px solid #1e2a3d;border-radius:18px;padding:22px 24px;margin-bottom:18px}
.card h2{font-size:20px;margin-bottom:12px;color:#fff}
ol.steps{list-style:none;counter-reset:s}
ol.steps li{counter-increment:s;position:relative;padding-inline-start:52px;margin-bottom:14px;font-size:17px}
ol.steps li:before{content:counter(s);position:absolute;inset-inline-start:0;top:2px;width:34px;height:34px;border-radius:50%;background:#e5252a;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:16px}
ol.steps .n{display:block;color:#93a4bd;font-size:14px;margin-top:2px}
.warn{background:rgba(229,37,42,.10);border:1px solid rgba(229,37,42,.45);color:#ffd7d9}
.verify{font-size:15px;color:#9fb0c9}
.verify code{background:#0b1220;border:1px solid #1e2a3d;border-radius:6px;padding:2px 8px;direction:ltr;display:inline-block;font-size:13px}
.cta{display:inline-block;background:#e5252a;color:#fff;font-weight:700;border-radius:12px;padding:13px 26px;margin-top:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px}
.ecard{background:#101a2b;border:1px solid #1e2a3d;border-radius:18px;overflow:hidden;display:block}
.ecard img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block}
.ecard .t{padding:12px 14px;font-weight:700;color:#e8eef7;font-size:15px}
.ecard .d{padding:0 14px 14px;color:#8fa3bf;font-size:13px}
footer{border-top:1px solid #1e2a3d;margin-top:34px;padding-top:18px;color:#64748b;font-size:13px}
@media(max-width:640px){.card{padding:18px}.topnav a{margin-inline-start:12px}}
</style>
<script src="/js/analytics.js"></script>
</head><body><div class="wrap">
<header class="top"><a class="logo" href="/">TD <b>بالعربي</b></a><nav class="topnav"><a href="/">الرئيسية</a><a href="/news/">الأخبار</a><a href="/videos/">الفيديوهات</a><a href="/free-tools/">أدوات</a></nav></header>`;

const FOOT = `<footer>TD بالعربي · <a href="${SITE}">td-arabi.com</a> · <a href="https://t.me/TDArabi_News">تيليجرام</a> · <a href="/tips/">كل حلقات نصائح IT</a></footer></div></body></html>`;

// video analytics: one place, guarded so a blocked GA never breaks the page
const TRACK = `<script>
(function(){var v=document.querySelector('video[data-ep]');if(!v)return;var ep=v.getAttribute('data-ep'),seen={};
function send(n,o){try{if(window.gtag)window.gtag('event',n,Object.assign({episode:ep},o||{}));}catch(e){}}
v.addEventListener('play',function(){send('tips_video_start')});
v.addEventListener('timeupdate',function(){if(!v.duration)return;[25,50,75].forEach(function(p){if(!seen[p]&&v.currentTime/v.duration*100>=p){seen[p]=1;send('tips_video_'+p)}})});
v.addEventListener('ended',function(){send('tips_video_100')});
document.querySelectorAll('[data-cta]').forEach(function(a){a.addEventListener('click',function(){send('tips_cta_click',{to:a.getAttribute('data-cta')})})});
})();
</script>`;

fs.mkdirSync(OUT, { recursive: true });

for (const e of eps) {
  const url = `${SITE}/tips/${e.slug}/`;
  const ld = [{
    '@context': 'https://schema.org', '@type': 'VideoObject',
    name: e.title, description: e.desc, thumbnailUrl: [SITE + e.cover],
    uploadDate: `${e.date}T10:00:00+02:00`, duration: iso(e.duration),
    contentUrl: SITE + e.video, embedUrl: url,
    publisher: { '@type': 'Organization', name: 'TD بالعربي', url: SITE },
  }, {
    '@context': 'https://schema.org', '@type': 'HowTo',
    name: e.title, description: e.desc, totalTime: iso(e.duration),
    step: (e.steps || []).map(s => ({ '@type': 'HowToStep', position: s.n, name: s.t, text: s.t + (s.note ? ' - ' + s.note : '') })),
  }];
  const v = e.verified || {};
  const html = `${HEAD(e.title + ' | نصائح IT', e.desc, url, `<script type="application/ld+json">${jd(ld)}</script>`)}
<h1>${esc(e.title)}</h1>
<p class="lead">${esc(e.desc)}</p>
<div class="player"><video data-ep="${esc(e.slug)}" controls preload="metadata" playsinline poster="${esc(e.cover)}" src="${esc(e.video)}"></video></div>
<div class="meta">الحلقة ${ar(e.num)} · ${ar(Math.round(e.duration))} ثانية · نصائح IT</div>
<div class="card"><h2>الخطوات</h2><ol class="steps">${(e.steps || []).map(s => `<li>${esc(s.t)}${s.note ? `<span class="n">${esc(s.note)}</span>` : ''}</li>`).join('')}</ol></div>
<div class="card warn"><h2>خد بالك</h2><p>اللينك في الحلقة لينك اختبار أمني معروف، اتحط في أداة الفحص بس ومحدش داس عليه. وأي رقم بيظهر في الأداة بيتغير مع الوقت، فالحلقة بتقول الرقم اللي كان على الشاشة وقت التسجيل.</p></div>
<div class="card"><h2>إزاي اتحققت الحلقة</h2><p class="verify">كل خطوة اتنفذت فعلًا على متصفح حقيقي قبل التسجيل. آخر فحص: ${esc(String(v.at || '').slice(0, 16).replace('T', ' '))} · النتيجة على الشاشة: <strong>${esc(v.result || '')}</strong>${v.label ? ' (' + esc(v.label) + ')' : ''}.<br>تقرير الفحص: <a href="${esc(v.report_url || '#')}" rel="nofollow noopener" target="_blank">صفحة النتيجة على VirusTotal</a> · اللينك المستخدم: <code>${esc(v.test_url || '')}</code></p></div>
<div class="card"><h2>عايز أخبار التقنية كل يوم؟</h2><p class="lead" style="margin-bottom:14px">الحلقة دي جزء من قسم «نصائح IT» على TD بالعربي، وحدة واحدة كل مرة.</p><a class="cta" data-cta="news" href="/news/">آخر الأخبار</a> <a class="cta" data-cta="tips" href="/tips/" style="background:#1b2a42">كل الحلقات</a></div>
${TRACK}
${FOOT}`;
  const dir = path.join(OUT, e.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}

const indexUrl = `${SITE}/tips/`;
const indexLd = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: section.title, url: indexUrl };
const cards = eps.map(e => `<a class="ecard" href="/tips/${esc(e.slug)}/"><img src="${esc(e.cover)}" alt="${esc(e.title)}" loading="lazy"><div class="t">${esc(e.title)}</div><div class="d">الحلقة ${ar(e.num)} · ${ar(Math.round(e.duration))} ثانية</div></a>`).join('');
const index = `${HEAD(`${section.title} | TD بالعربي`, section.desc, indexUrl, `<script type="application/ld+json">${jd(indexLd)}</script>`)}
<h1>${esc(section.title)}</h1>
<p class="lead">${esc(section.desc)}</p>
<div class="grid">${cards}</div>
${FOOT}`;
fs.writeFileSync(path.join(OUT, 'index.html'), index);

// Home-page block: the section must be visible on the front page, and it has to survive every rebuild,
// so the build writes it between markers (same pattern as the prices block) instead of a hand edit.
try {
  const newest = eps[0];
  if (newest) {
    const block = `<!--TIPS-HOME-START--><style>
.td-tips-home{display:flex;gap:20px;align-items:center;flex-wrap:wrap;background:#101a2b;border:1px solid #1e2a3d;border-radius:18px;padding:18px 20px;margin:22px 0;font-family:Cairo,system-ui,sans-serif}
.td-tips-home .tx{flex:1 1 260px;min-width:220px}
.td-tips-home .k{display:inline-block;background:rgba(229,37,42,.14);border:1px solid rgba(229,37,42,.5);color:#ff8a8f;border-radius:999px;padding:3px 14px;font-size:13px;font-weight:700;margin-bottom:8px}
.td-tips-home h3{margin:0 0 6px;font-size:20px;line-height:1.4;color:#e8eef7}
.td-tips-home p{margin:0 0 12px;color:#93a4bd;font-size:14px}
.td-tips-home .go{display:inline-block;background:#e5252a;color:#fff;font-weight:700;border-radius:10px;padding:9px 20px;font-size:14px}
.td-tips-home img{width:132px;aspect-ratio:3/4;object-fit:cover;border-radius:12px;display:block}
@media(max-width:520px){.td-tips-home img{width:96px}}
</style><section class="td-tips-home" aria-label="نصائح IT">
<img src="${esc(newest.cover)}" alt="${esc(newest.title)}" loading="lazy" width="132" height="176">
<div class="tx"><span class="k">نصائح IT · حلقة ${ar(newest.num)}</span><h3>${esc(newest.title)}</h3><p>${esc(newest.desc)}</p><a class="go" data-cta="home-tips" href="/tips/${esc(newest.slug)}/">شاهد الحلقة (${ar(Math.round(newest.duration))} ثانية)</a></div>
</section><!--TIPS-HOME-END-->`;
    const home = path.join(ROOT, 'index.html');
    let h = fs.readFileSync(home, 'utf8');
    const re = /<!--TIPS-HOME-START-->[\s\S]*?<!--TIPS-HOME-END-->/;
    if (re.test(h)) h = h.replace(re, block);
    else if (h.includes('<!--PRICES-HOME-START-->')) h = h.replace('<!--PRICES-HOME-START-->', block + '\n<!--PRICES-HOME-START-->');
    else { console.log('tips: no home anchor, block skipped'); h = null; }
    if (h) { fs.writeFileSync(home, h); console.log('tips: home block written'); }
  }
} catch (e) { console.error('tips: home block failed: ' + String(e.message).slice(0, 160)); }

console.log(JSON.stringify({ ok: true, episodes: eps.length }));
