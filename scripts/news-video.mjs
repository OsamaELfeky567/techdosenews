// Daily compiled news video (9:16, ~45-60 s): 4 stories that are NOT in today's carousel, Arabic neural voice (edge-tts),
// self-generated calm ambient pad (ffmpeg synth, no downloaded audio). Output: video/<cairo-date>/news.mp4 + meta.json
// Kinds: evening (21:30 compiled video, 4 stories), midday (12:30 short reel, 1 story), am (09:00 story image, 3 headlines), noon (13:30 story image, 1 story), pm (17:00 story image, 1 story), tease (21:40 story image).
// If the pool is too thin the script prints ok:false and the workflow posts nothing, so an empty slot stays empty.
// Usage: node scripts/news-video.mjs --kind evening|midday|am|noon|pm|tease [--out video]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCaption } from './lib/ig-caption.mjs';

const SITE = 'https://td-arabi.com';
const OUT_ROOT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'video';
const KIND = process.argv.includes('--kind') ? process.argv[process.argv.indexOf('--kind') + 1] : 'evening';
const WANT = { evening: 4, midday: 1, am: 3, noon: 1, pm: 1, tease: 1 }[KIND], MIN = { evening: 3, midday: 1, am: 3, noon: 1, pm: 1, tease: 1 }[KIND];
const WORKER = 'https://td-bot.td-arabi.workers.dev';
if (!WANT) throw new Error('bad kind');
const cairoDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
const today = process.env.VIDEO_DATE || cairoDate();
const dir = path.join(OUT_ROOT, today, KIND);
const work = path.join(dir, '_w');

const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const meta = (html, p) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, 'i')) ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${p}["']`, 'i'));
  return m ? dec(m[1]) : '';
};
const BANNED = /(\bcasino\b|betting|\bgambl|\bpoker\b|\bbet365\b|كازينو|مراهنات|قمار|رهان|مخدر|حشيش|\bdrugs?\b|cannabis|\belection|انتخابات|\bvote\b|تصويت|حزب|\bparty\b|سياس|\bpolitic|\bwar\b|حرب|\bislam|إسلام|مسيح|\bchurch|كنيسة|دين\b|ديني|\bchristian|جماعة|houthi|الحوثي|\bmilitary|عسكري|\bsanction)/i;
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); if (s.length <= n) return s; return s.slice(0, n).replace(/\s+\S*$/, '') + '…'; };
const AR_DIGITS = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const arDate = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'td-arabi-video' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.text();
}
async function getBuf(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'td-arabi-video' } });
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

const BAD_IMG = /gsmarena|wccftech|sammobile|phonearena/i; // hosts whose photos usually carry another site's watermark
const PEX = { 'أمن سيبراني': 'cyber security', 'هواتف ذكية': 'smartphone', 'الذكاء الاصطناعي': 'artificial intelligence', 'ألعاب': 'video game', 'شركات': 'technology office', 'أجهزة': 'computer hardware', 'برمجيات': 'software code' };
async function pexels(section) {
  if (!process.env.PEXELS_API_KEY) return '';
  try {
    const q = PEX[section] || 'technology';
    const j = await (await fetch('https://api.pexels.com/v1/search?per_page=15&orientation=landscape&query=' + encodeURIComponent(q), { headers: { Authorization: process.env.PEXELS_API_KEY } })).json();
    const ph = (j.photos || [])[Math.floor(Math.random() * Math.min(10, (j.photos || []).length))];
    if (ph) { const b = await getBuf(ph.src.large); return `data:image/jpeg;base64,${b.toString('base64')}`; }
  } catch (e) { console.error('pexels fail', e.message); }
  return '';
}
async function pickStories() {
  // stories already used by today's carousel are excluded: the video must carry different news
  let used = new Set();
  for (const p of [`${SITE}/carousel/${today}/meta.json`, ...['evening', 'midday', 'am', 'noon', 'pm', 'tease'].filter(k => k !== KIND).map(k => `${WORKER}/vmeta/${today}/${k}`)]) {
    try { const c = JSON.parse(await get(`${p}?c=${Date.now()}`)); (c.stories || []).forEach(s => used.add(s.url)); } catch { /* not posted yet */ }
  }
  const sm = await get(SITE + '/news-sitemap.xml');
  const urls = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).slice(0, 40);
  const items = [];
  for (const u of urls) {
    try {
      const h = await get(u);
      const pub = meta(h, 'article:published_time');
      items.push({ url: u, title: meta(h, 'og:title'), desc: meta(h, 'og:description'), image: meta(h, 'og:image'), social_title: meta(h, 'td:social_title'), saves: meta(h, 'td:saves'),
        section: meta(h, 'article:section') || 'تقنية', pub: pub ? new Date(pub) : null });
    } catch (e) { console.error('skip', u, e.message); }
  }
  // midday is a single-story Reel: it only goes out when that story carries real detail (a 60+ char
  // description from the article's og:description). Otherwise the slot renders nothing and stays empty,
  // which is the owner's rule: an empty gap beats a thin post (11 Dec).
  const ok = i => i.title && i.pub && !BANNED.test(i.title + ' ' + i.desc) && !used.has(i.url) && (KIND !== 'midday' || String(i.desc || '').trim().length >= 60);
  // Fresh first, then widen one rung at a time. On a thin morning (11 Dec carried a single
  // article) the 24h pool held one story and the 48h rung two, so the 09:00 story missed and
  // landed at 10:15. A third rung lets the slot go out on time instead of waiting for a new article.
  let pool = items.filter(i => ok(i) && i.pub >= new Date(Date.now() - 24 * 3600e3));
  if (pool.length < MIN) pool = items.filter(i => ok(i) && i.pub >= new Date(Date.now() - 48 * 3600e3));
  if (pool.length < MIN) pool = items.filter(i => ok(i) && i.pub >= new Date(Date.now() - 72 * 3600e3));
  pool.sort((a, b) => b.pub - a.pub);
  const picked = [], sec = {};
  for (const cap of [1, 2, 3]) for (const i of pool) { if (picked.length >= WANT) break; if (!picked.includes(i) && (sec[i.section] || 0) < cap) { sec[i.section] = (sec[i.section] || 0) + 1; picked.push(i); } }
  return { picked, usedCount: used.size };
}

// Story safe area (Instagram, 1080x1920): keep every element between 250px from the top and 340px from
// the bottom - the top holds the progress bar and the profile row, the bottom the reply box and the CTA.
// Reels use their own numbers (250 / 422) in nightly-brief.mjs; the two must not share a constant.
const CSS = `<meta charset=utf-8><style>@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@600;800&display=swap');
*{margin:0;box-sizing:border-box}html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:Cairo,'Noto Sans Arabic',sans-serif;direction:rtl;color:#fff;position:relative;background:#0b1530}
.bg{position:absolute;inset:-60px;background-size:cover;background-position:center;filter:blur(26px) brightness(.32)}
.ov{position:absolute;inset:0;background:linear-gradient(180deg,#0b1530dd,#0b153099 45%,#0b1530ee)}
.in{position:absolute;inset:0;padding:250px 70px 340px;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}
.logo{font-size:52px;font-weight:800}.logo span{color:#38bdf8}
.pg{font-size:32px;color:#bae6fd;font-weight:600;direction:ltr}
.pic{margin-top:60px;height:560px;border-radius:40px;background-size:cover;background-position:center;box-shadow:0 30px 80px #0006}
.card{margin:40px 0 auto;background:#fff;color:#0b1530;border-radius:44px;padding:56px 54px;box-shadow:0 30px 80px #0006}
.tag{display:inline-block;background:#0ea5e9;color:#fff;font-size:34px;font-weight:800;border-radius:30px;padding:4px 30px}
h1{font-size:62px;font-weight:800;line-height:1.4;margin:28px 0 20px}
p{font-size:38px;font-weight:600;line-height:1.6;color:#334155}
.dots{display:flex;justify-content:center;gap:16px;margin-bottom:30px;direction:ltr}.dots i{width:18px;height:18px;border-radius:9px;background:#ffffff44}.dots i.on{background:#38bdf8;width:54px}
.foot{display:flex;justify-content:center;font-size:34px;color:#bae6fd;font-weight:600;direction:ltr}
.c{margin:auto 0;text-align:center;display:flex;flex-direction:column;align-items:center;gap:30px}
.big{font-size:150px;font-weight:800;line-height:1.1}.big span{color:#38bdf8}
.sub{font-size:44px;color:#bae6fd;font-weight:600}
.pill{background:#0ea5e9;border-radius:50px;padding:10px 54px;font-size:50px;font-weight:800;direction:ltr}
.chip{background:#ffffff1f;border:2px solid #ffffff44;border-radius:40px;padding:6px 40px;font-size:40px;font-weight:600}
</style>`;
const INTRO = { evening: ['نشرة<br><span>التقنية</span><br>المسائية', n => `${AR_DIGITS(n)} أخبار في أقل من دقيقة`], midday: ['خبر<br><span>الظهيرة</span>', () => 'خبر تقني في ثواني'] };
const introHtml = n => `${CSS}<div class=bg></div><div class=ov></div><div class=in>
<div class=top><div class=pg>td-arabi.com</div></div>
<div class=c><div class=sub>${esc(arDate)}</div><div class=big>${(INTRO[KIND] || INTRO.evening)[0]}</div>
<div class=chip>${(INTRO[KIND] || INTRO.evening)[1](n)}</div></div><div class=foot>t.me/TDArabi_News</div></div>`;
const storyHtml = (s, i, n) => `${CSS}<div class=bg style="background-image:url('${s.imgData || ''}')"></div><div class=ov></div><div class=in>
<div class=top><div class=pg>${i + 1} / ${n}</div></div>
${s.imgData ? `<div class=pic style="background-image:url('${s.imgData}')"></div>` : '<div style="height:120px"></div>'}
<div class=card><span class=tag>${esc(s.section)}</span><h1>${esc(short(s.title, 90))}</h1><p>${esc(short(s.desc, 130))}</p></div>
<div class=dots>${Array.from({ length: n }, (_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div><div class=foot>td-arabi.com</div></div>`;
// 20 Dec 2026 (owner via main): the story card is its own template, separate from the reel frames.
// Our generated article image is our own share card (og-v3.jpg) and already carries the headline, so
// drawing it as the story picture printed the title twice. Here the card carries exactly one title:
// a text-bearing image gives way to the plain template background, a real photo keeps its place.
// The section badge comes from data/categories.json so it is Arabic, and the description stops at a
// full sentence instead of being cut mid-clause. The reel frames keep using storyHtml untouched.
const TEXTY_IMG = /\/og-[^/]*\.(?:jpe?g|png|webp)(?:[?#]|$)/i;
const CATS = (() => { try { return JSON.parse(fs.readFileSync('data/categories.json', 'utf8')).reduce((m, c) => (m[c.id] = c.name, m), {}); } catch (e) { return {}; } })();
const arSection = (sec) => { const k = String(sec || '').toLowerCase(); return CATS[k] || (/[\u0600-\u06FF]/.test(String(sec || '')) ? sec : 'تقنية'); };
// whole sentences that fit the budget; if not even one fits, cut the first at a word boundary
const fitSentences = (t, max) => {
  const clean = String(t || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const parts = clean.split(/(?<=[.؟!])\s+/);
  let out = '';
  for (const p of parts) { if (out && (out + ' ' + p).length > max) break; out = out ? out + ' ' + p : p; if (out.length >= max) break; }
  if (out && out.length <= max) return out;
  const first = parts[0] || clean;
  return first.length <= max ? first : first.slice(0, max).replace(/\s+\S*$/, '') + '…';
};
const storyCardHtml = (s, i, n) => {
  const pic = !!s.imgData && !TEXTY_IMG.test(String(s.image || ''));
  return `${CSS}<div class=bg${pic ? ' style="background-image:url(\'' + s.imgData + '\')"' : ''}></div><div class=ov></div><div class=in>
<div class=top><div class=pg>${i + 1} / ${n}</div></div>
${pic ? `<div class=pic style="background-image:url('${s.imgData}')"></div>` : '<div style="height:120px"></div>'}
<div class=card><span class=tag>${esc(arSection(s.section))}</span><h1>${esc(short(s.title, 90))}</h1><p>${esc(fitSentences(s.desc, 150))}</p></div>
<div class=dots>${Array.from({ length: n }, (_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div><div class=foot>td-arabi.com</div></div>`;
};
const outroHtml = `${CSS}<div class=bg></div><div class=ov></div><div class=in>
<div class=top><div class=pg></div></div>
<div class=c><div class=big style="font-size:100px">الخبر كامل<br>على الموقع</div><div class=pill>td-arabi.com</div>
<div class=sub>تابعنا لأخبار التقنية كل يوم</div><div class=pill style="background:#229ed9;font-size:42px">t.me/TDArabi_News</div></div><div class=foot>TD بالعربي</div></div>`;

function render(html, png) {
  const f = path.resolve(work, '_f.html'); fs.writeFileSync(f, html);
  execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--window-size=1080,1920', '--virtual-time-budget=12000', `--screenshot=${path.resolve(png)}`, 'file://' + f], { stdio: 'ignore', timeout: 60000 });
}
const probe = f => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const ff = args => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
// ambient bed: pure filtered noise (soft rain + slow wind + gentle water), no instruments, no voice, no samples
function makeAmbient(seconds, out) {
  const MUSIC = process.env.MUSIC_FILE;
  if (MUSIC && fs.existsSync(MUSIC)) { ff(['-i', MUSIC, '-filter_complex', `[0]atrim=0:${seconds},asetpts=N/SR/TB,afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, seconds - 3)}:d=3,loudnorm=I=-24:TP=-3,aformat=channel_layouts=stereo`, '-ac', '2', out]); return; }
  const d = Math.ceil(seconds) + 2;
  ff(['-f', 'lavfi', '-i', `anoisesrc=color=pink:d=${d}:r=44100:a=0.5:seed=7`, '-f', 'lavfi', '-i', `anoisesrc=color=brown:d=${d}:r=44100:a=0.7:seed=11`, '-f', 'lavfi', '-i', `anoisesrc=color=white:d=${d}:r=44100:a=0.3:seed=5`,
    '-filter_complex',
    `[0]highpass=f=900,lowpass=f=7000,volume=0.55[rain];` +
    `[1]lowpass=f=420,tremolo=f=0.11:d=0.6,volume=0.9[wind];` +
    `[2]bandpass=f=2400:w=1800,tremolo=f=0.37:d=0.5,volume=0.10[water];` +
    `[rain][wind][water]amix=inputs=3:normalize=0,aecho=0.7:0.5:90:0.25,afade=t=in:d=2,afade=t=out:st=${Math.max(0, seconds - 3)}:d=3,atrim=0:${seconds},loudnorm=I=-26:TP=-3,aformat=channel_layouts=stereo`,
    '-ac', '2', out]);
}
if (process.argv.includes('--ambient-only')) { fs.mkdirSync(work, { recursive: true }); makeAmbient(20, path.join(dir, 'ambient-sample.wav')); process.exit(0); }

const headHtml = (title, sub, items) => `${CSS}<div class=bg></div><div class=ov></div><div class=in>
<div class=top><div class=pg>td-arabi.com</div></div>
<div class=c style="margin-top:110px"><div class=big style="font-size:96px">${title}</div><div class=sub>${esc(sub)}</div></div>
<div class=card style="margin:50px 0 auto">${items.map((t, i) => `<p style="color:#0b1530;font-size:44px;font-weight:800;line-height:1.5;margin:0 0 26px"><span style="color:#0ea5e9">${AR_DIGITS(i + 1)}.</span> ${esc(short(t, 85))}</p>`).join('')}</div>
<div class=foot>td-arabi.com  |  t.me/TDArabi_News</div></div>`;
async function writeStory(html, caption, stories) {
  fs.mkdirSync(work, { recursive: true });
  const png = path.join(work, 's.png'); render(html, png);
  fs.mkdirSync(dir, { recursive: true });
  ff(['-i', png, '-q:v', '3', path.join(dir, 'story.jpg')]);
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ date: today, kind: KIND, caption, stories }, null, 1));
  fs.rmSync(work, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, date: today, kind: KIND, type: 'story' }));
}
// Today's reel meta, newest slot first: the evening brief, then the weekly (Friday), then midday.
async function newestVideoMeta() {
  for (const k of ['evening', 'weekly', 'midday']) {
    const v = JSON.parse(await get(`${WORKER}/vmeta/${today}/${k}?c=${Date.now()}`).catch(() => 'null') || 'null');
    if (v && (v.stories || []).length) return { ...v, kind: v.kind || k };
  }
  return null;
}
if (KIND === 'tease') {
  // 21 Dec 2026 (owner via main): the tease is its own story built from today's top headlines, not a pointer
  // to the evening brief. It runs at 19:15, peak audience time, and the brief is only rendered at 21:05 - so
  // it failed every single day with "no evening video meta", and a copy of the brief after it went out was
  // just the same content twice. Two or three of today's newest headlines, every link on td-arabi.com.
  const RAW = 'https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/data/articles/index.json';
  const startOfCairoDay = new Date(today + 'T00:00:00+02:00').toISOString();
  let idx = [];
  try { idx = JSON.parse(await get(RAW + '?c=' + Date.now())); } catch (e) { console.error('tease index fetch failed:', e.message); }
  const todays = (Array.isArray(idx) ? idx : [])
    .filter((a) => a && a.path && a.title && String(a.date || '') >= startOfCairoDay)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 3);
  console.error('tease: ' + todays.length + ' headline(s) from today (' + today + ')');
  if (todays.length < 2) { console.log(JSON.stringify({ ok: false, skipped: 'fewer than 2 headlines today (' + todays.length + ')' })); process.exit(0); }
  await writeStory(headHtml('عناوين<br><span>المساء</span>', arDate, todays.map((a) => a.title)), '', todays.map((a) => ({ url: SITE + a.path, title: a.title })));
  process.exit(0);
}
const { picked, usedCount } = await pickStories();
console.error('stories:', picked.length, 'excluded (carousel):', usedCount);
if (picked.length < MIN) { console.log(JSON.stringify({ ok: false, skipped: 'fewer than ' + MIN + ' stories', count: picked.length })); process.exit(0); }
if (KIND === 'am') { await writeStory(headHtml('عناوين<br><span>الصباح</span>', arDate, picked.map(x => x.title)), '', picked.map(x => ({ url: x.url, title: x.title }))); process.exit(0); }
fs.mkdirSync(work, { recursive: true });

for (const s of picked) {
  try {
    if (s.image && !BAD_IMG.test(s.image)) { const b = await getBuf(s.image); const ct = /png/i.test(s.image) ? 'png' : /webp/i.test(s.image) ? 'webp' : 'jpeg'; s.imgData = `data:image/${ct};base64,${b.toString('base64')}`; }
  } catch (e) { console.error('image skip', s.url, e.message); }
  if (!s.imgData) { s.imgData = await pexels(s.section); s.imgSource = s.imgData ? 'pexels' : 'none'; }
}
const n = picked.length;
if (KIND === 'pm' || KIND === 'noon') { await writeStory(storyCardHtml(picked[0], 0, 1), '', picked.map(x => ({ url: x.url, title: x.title }))); process.exit(0); }
const frames = [...picked.map((s, i) => storyHtml(s, i, n)), outroHtml];   // no intro bumper (owner rule, 5 Dec)
const clips = [];
const SEG = [...picked.map(() => 9), 4]; // seconds per card: stories, outro
for (let i = 0; i < frames.length; i++) {
  const png = path.join(work, `f${i}.png`), clip = path.join(work, `c${i}.mp4`), dur = SEG[i], fr = dur * 30;
  render(frames[i], png);
  ff(['-loop', '1', '-i', png, '-t', String(dur), '-vf',
    `scale=1188:2112,zoompan=z='1+0.00025*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${fr}:s=1080x1920:fps=30,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-r', '30', clip]);
  clips.push(clip);
}
fs.writeFileSync(path.join(work, 'list.txt'), clips.map(c => `file '${path.resolve(c)}'`).join('\n'));
const joined = path.join(work, 'joined.mp4');
ff(['-f', 'concat', '-safe', '0', '-i', path.join(work, 'list.txt'), '-c', 'copy', joined]);
const total = probe(joined);
const amb = path.join(work, 'ambient.wav'); makeAmbient(total, amb);
fs.mkdirSync(dir, { recursive: true });
const outMp4 = path.join(dir, 'news.mp4');
ff(['-i', joined, '-i', amb, '-filter_complex', `[0:v]fade=t=in:d=0.5,fade=t=out:st=${(total - 0.6).toFixed(2)}:d=0.6[v]`,
  '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', total.toFixed(2), outMp4]);
ff(['-i', amb, '-t', '20', path.join(dir, 'ambient-sample.mp3')]);
ff(['-i', outMp4, '-ss', '8', '-frames:v', '1', path.join(dir, 'thumb.jpg')]);
// Unified brand cover (3:4 safe area centered in 9:16) used as the Reel cover_url.
try {
  const sc = picked[0].section || 'تقنية';
  const COL = [[/ألعاب|gaming/i, '#f97316'], [/ذكاء|AI/i, '#8b5cf6'], [/هواتف|موبايل/, '#0ea5e9'], [/أمن|سيبراني/, '#ef4444'], [/شركات/, '#10b981']];
  const col = (COL.find(([r]) => r.test(sc)) || [0, '#0ea5e9'])[1];
  const ch = `<meta charset=utf-8><style>*{margin:0;box-sizing:border-box}html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:'Noto Sans Arabic',sans-serif;direction:rtl;color:#fff;background:radial-gradient(circle at 80% 20%,${col}55,transparent 45%),linear-gradient(160deg,#0b1530,#0f2347 60%,#0b1530);position:relative}
.bar{position:absolute;right:0;top:240px;bottom:240px;width:26px;background:${col}}
.in{position:absolute;left:0;right:0;top:240px;bottom:240px;padding:100px 100px 90px 90px;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:center}.logo{font-size:54px;font-weight:800}.logo span{color:#38bdf8}.u{font-size:34px;color:#bae6fd;direction:ltr}
.m{margin:auto 0}.tag{display:inline-block;background:${col};font-size:44px;font-weight:800;border-radius:40px;padding:6px 40px;margin-bottom:46px}
h1{font-size:92px;font-weight:800;line-height:1.35}.f{display:flex;justify-content:space-between;font-size:36px;color:#bae6fd;direction:ltr}</style>
<div class=bar></div><div class=in><div class=top><div class=logo>TD <span>بالعربي</span></div><div class=u>td-arabi.com</div></div><div class=m><div class=tag>${esc(sc)}</div><h1>${esc(short(picked[0].title, 80))}</h1></div><div class=f><span>t.me/TDArabi_News</span><span>@td_arabi</span></div></div>`;
  render(ch, path.join(dir, 'cover.png'));
  ff(['-i', path.join(dir, 'cover.png'), '-q:v', '3', path.join(dir, 'cover.jpg')]);
} catch (e) { console.error('cover failed', String(e).slice(0, 200)); }
// Caption: owner format 7 Dec 2026 — searchable first line, real detail, one benefit, send line, five hashtags.
const caption = buildCaption(picked[0], { kind: 'video', others: KIND === 'midday' ? 0 : Math.max(0, n - 1) })
  + '\n\nMusic: "News Intro" by "Wavelayers" Licensed free through RouteNote Licensing https://licensing.routenote.com/track/news-intro';
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ date: today, duration: total, audio: process.env.MUSIC_FILE ? 'licensed-news-intro-wavelayers' : 'ambient-noise-only',caption, stories: picked.map(s => ({ url: s.url, title: s.title })) }, null, 1));
fs.rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify({ ok: true, date: today, duration: total, count: n }));
