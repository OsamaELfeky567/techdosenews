// Nightly brief (9:16, ~50 s): three stories narrated by Gemini TTS (voice Alnilam) in the kinetic
// typography style, one TTS request per video, edge-tts fallback so a TTS failure never blocks the build.
// Vowelled text goes to the TTS model only; everything drawn on screen is plain Arabic.
// Output contract is identical to news-video.mjs: video/<date>/<kind>/{news.mp4,cover.jpg,thumb.jpg,meta.json}
// Usage: node scripts/nightly-brief.mjs --kind evening|weekly [--out video]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const SITE = 'https://td-arabi.com';
const WORKER = 'https://td-bot.td-arabi.workers.dev';
const OUT_ROOT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'video';
const KIND = process.argv.includes('--kind') ? process.argv[process.argv.indexOf('--kind') + 1] : 'evening';
const WEEKLY = KIND === 'weekly';
const WANT = WEEKLY ? 6 : 4;
const KEY = process.env.GEMINI_API_KEY || '';
const TTS_MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
const TTS_VOICE = process.env.TTS_VOICE || 'Alnilam';
const TEXT_MODELS = (process.env.TEXT_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',');
const SPEED = parseFloat(process.env.BRIEF_SPEED || '1.2');
// The only SFX in a brief (owner rule, 11 Dec 2026): one recorded whoosh at each news-to-news transition,
// peak -13 dBFS, mixed at unity because the asset is already normalised to that level.
const WHOOSH = 'assets/sfx/whoosh.wav';
const WHOOSH_LEAD = 0.12;   // start the swish slightly before the cut so its tail runs under the next word
const WHOOSH_BELOW_VOICE = 9;   // owner spec 11 Dec: whoosh peak 8-10 dB under the voice peak, so it sits under the speech
const WHOOSH_PEAK_DBFS = -13;   // the asset is peak-normalised to this (see assets/sfx/README.md)
const STYLE = 'calm and measured broadcast news anchor delivery: formal, authoritative, unhurried pace, clear articulation, natural breaths, no melodrama';
const cairoDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
const today = process.env.VIDEO_DATE || cairoDate();
const dir = path.join(OUT_ROOT, today, KIND);
const work = path.join(dir, '_w');
fs.mkdirSync(work, { recursive: true });

const dec = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// English product and game names must not break across lines in the middle of the name
const keepLtr = s => String(s || '').replace(/([A-Za-z][A-Za-z0-9.&+#\-]*(?:\s+[A-Za-z0-9][A-Za-z0-9.&+#\-]*){0,3})/g, m => `<span class="ltr">${m}</span>`);
const metaOf = (html, p) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, 'i')) ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${p}["']`, 'i'));
  return m ? dec(m[1]) : '';
};
const BANNED = /(\bcasino\b|betting|\bgambl|\bpoker\b|كازينو|مراهنات|قمار|رهان|مخدر|حشيش|\bdrugs?\b|cannabis|\belection|انتخابات|\bvote\b|تصويت|حزب|سياس|\bpolitic|\bwar\b|حرب|\bislam|إسلام|مسيح|\bchurch|كنيسة|دين\b|ديني|جماعة|houthi|الحوثي|\bmilitary|عسكري|\bsanction)/i;
// the brief is a tech brief: drop sections and stories that are not technology news
const NONTECH_SEC = /(عامة|اقتصاد|مالية|سياس|رياضة|صحة|مجتمع|دين|حوادث|تعليم|فن|ترفيه)/;
const NONTECH_TITLE = /(الضمان الاجتماعي|مستحقات|معاش|دعم نقدي|تكلفة المعيشة|الحد الأدنى للأجور|أسعار الوقود)/;
const TECH_HINT = /(تقني|ذكاء|هواتف|ألعاب|أمن|سيبراني|شركات|برمجيات|أجهزة|إنترنت|شبكات|كمبيوتر|تطبيق|روبوت|فضاء|شرائح|معالج|بيانات|سحابة|منصات)/;
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…'; };
const AR_DIGITS = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const arDate = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
const probe = f => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const ff = args => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
async function get(url) { const r = await fetch(url, { headers: { 'user-agent': 'td-arabi-brief' } }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.text(); }

/* ---------- 1. stories ---------- */
const BAD_IMG = /gsmarena|wccftech|sammobile|phonearena/i;
const PEX = { 'أمن سيبراني': 'cyber security', 'هواتف ذكية': 'smartphone', 'الذكاء الاصطناعي': 'artificial intelligence', 'ألعاب': 'video game', 'شركات': 'technology office', 'أجهزة': 'computer hardware', 'برمجيات': 'software code' };
async function pexels(section) {
  if (!process.env.PEXELS_API_KEY) return '';
  try {
    const j = await (await fetch('https://api.pexels.com/v1/search?per_page=15&orientation=landscape&query=' + encodeURIComponent(PEX[section] || 'technology'), { headers: { Authorization: process.env.PEXELS_API_KEY } })).json();
    const ph = (j.photos || [])[Math.floor(Math.random() * Math.min(10, (j.photos || []).length))];
    if (ph) { const r = await fetch(ph.src.large); const b = Buffer.from(await r.arrayBuffer()); return `data:image/jpeg;base64,${b.toString('base64')}`; }
  } catch (e) { console.error('pexels fail', e.message); }
  return '';
}
let lastPool = { count: 0, window_h: 0 };
import { gulfRank } from './gulf-order.mjs';

async function pickStories() {
  const used = new Set();
  for (const p of [`${SITE}/carousel/${today}/meta.json`, ...[ 'evening', 'midday', 'am', 'pm' ].filter(k => k !== KIND).map(k => `${WORKER}/vmeta/${today}/${k}`)]) {
    try { const c = JSON.parse(await get(`${p}?c=${Date.now()}`)); (c.stories || []).forEach(s => used.add(s.url)); } catch {}
  }
  const sm = await get(SITE + '/news-sitemap.xml');
  const urls = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).slice(0, 45);
  const items = [];
  for (const u of urls) {
    try {
      const h = await get(u);
      const pub = metaOf(h, 'article:published_time');
      items.push({ url: u, title: metaOf(h, 'og:title'), desc: metaOf(h, 'og:description'), image: metaOf(h, 'og:image'),
        section: metaOf(h, 'article:section') || 'تقنية', pub: pub ? new Date(pub) : null });
    } catch (e) { console.error('skip', u, e.message); }
  }
  const ok = i => i.title && i.pub && !BANNED.test(i.title + ' ' + i.desc) && !used.has(i.url)
    && !NONTECH_SEC.test(i.section || '') && !NONTECH_TITLE.test(i.title + ' ' + i.desc)
    && (TECH_HINT.test(i.section || '') || TECH_HINT.test(i.title + ' ' + i.desc));
  // Ladder, not a single fallback (owner via main 12 Dec 2026): 24 hours first, then 48, then 72 as the last
  // resort, so a quiet day still gets a digest instead of nothing. WEEKLY keeps its 7-day window.
  const ladder = WEEKLY ? [7 * 24] : [24, 48, 72];
  let pool = [], usedWin = ladder[0];
  for (const h of ladder) {
    pool = items.filter(i => ok(i) && i.pub >= new Date(Date.now() - h * 3600e3));
    usedWin = h;
    if (pool.length >= WANT) break;
  }
  lastPool = { count: pool.length, window_h: usedWin };
  console.error('brief pool: ' + pool.length + ' in ' + usedWin + 'h');
  // Same Gulf-first ordering as the carousel: rank first, then newest.
  pool.sort((a, b) => (gulfRank(a) - gulfRank(b)) || (b.pub - a.pub));
  const picked = [], sec = {};
  for (const cap of [1, 2, 3]) for (const i of pool) { if (picked.length >= WANT) break; if (!picked.includes(i) && (sec[i.section] || 0) < cap) { sec[i.section] = (sec[i.section] || 0) + 1; picked.push(i); } }
  for (const s of picked) {
    try {
      if (s.image && !BAD_IMG.test(s.image)) {
        const r = await fetch(s.image); if (!r.ok) throw new Error(String(r.status));
        const b = Buffer.from(await r.arrayBuffer());
        s.imgData = `data:image/${/png/i.test(s.image) ? 'png' : /webp/i.test(s.image) ? 'webp' : 'jpeg'};base64,${b.toString('base64')}`;
      }
    } catch (e) { console.error('image skip', s.url, e.message); }
    if (!s.imgData) s.imgData = await pexels(s.section);
  }
  return picked;
}

/* ---------- 2. script (Gemini text model): vowelled narration + plain on-screen lines ---------- */
const PROMPT = (stories, weekly) => `أنت محرر نشرة تقنية عربية في قناة TD بالعربي.
حوّل الأخبار التالية إلى ${weekly ? 'حصاد أسبوعي' : 'موجز تقني ليلي'} من ${stories.length} فقرات، كل فقرة ${weekly ? '8' : '9'} ثوانٍ تقريباً.
لكل خبر أخرج:
- "head": عنوان قصير جداً للشاشة (٥ إلى ٨ كلمات)، فصحى، بلا تشكيل، بلا علامات ترقيم. العنوان نفسه يبقى بالعربية الفصحى، وأسماء الألعاب والمنتجات والشركات والأجهزة فقط تُكتب داخل العنوان بالإنجليزية الأصلية كما هي معروفة عالمياً (كلمة إلى ثلاث كلمات، وليس العنوان كله) (مثال: GTA 6، State of Decay 3، Apple Music Replay، DeepSeek، iPhone)، وليس بالحروف العربية. إذا ظهر اسم الشركة أو المنتج في رابط الخبر بالإنجليزية فاكتبه كما هو في الرابط بالضبط.
- "bullets": جملتان قصيرتان للشاشة (٤ إلى ٧ كلمات لكل واحدة)، فصحى، بلا تشكيل.
- "cap": سطر ختامي قصير للشاشة (٤ إلى ٦ كلمات)، بلا تشكيل.
- "vo": أول جملة في التعليق هي الخبر نفسه مباشرة، بدون ترحيب ولا "أهلاً" ولا "مرحباً" ولا اسم القناة ولا أي مقدمة. تعليق صوتي من جملتين قصيرتين جداً من ${weekly ? "١٥ إلى ١٨" : "١٨ إلى ٢١"} كلمة إجمالاً (وإلا سيُقصّ)، فصحى، مشكّل تشكيلاً كاملاً (كل الحركات: فتحة، ضمة، كسرة، سكون، شدة، تنوين). أسماء الشركات والمنتجات والألعاب والأعلام والمصطلحات التقنية تُكتب داخل هذا النص بالحروف الإنجليزية اللاتينية كما تُعرف عالمياً (مثال: OpenAI، Elon Musk، GTA 6، State of Decay 3، Apple Music، iPhone)، لأن محرك الصوت ينطقها بالإنجليزية بشكل صحيح، وباقي الجملة يبقى عربياً مشكّلاً. لا تكتب الأرقام بالحروف إذا كانت جزءاً من اسم لاتيني (اكتب GTA 6 لا جي تي إيه ستة)، وأي رقم آخر اكتبه بالحروف العربية (مثال: ثمانية وتسعون ألفاً). لا تكتب رموزاً أو إيموجي.
- "sec": تصنيف الخبر بكلمتين.
وأخرج أيضاً مفتاح "cta": جملة ختامية واحدة تُقرأ بعد آخر خبر (٩ إلى ١٢ كلمة)، فصحى مشكّلة تشكيلاً كاملاً، تدعو المستمع بلغة طبيعية غير إعلانية إلى قراءة الخبر كاملاً على موقع td-arabi.com والانضمام لقناة تليجرام t.me/TDArabi_News، مع كتابة أسماء المواقع بالحروف اللاتينية.
أعد JSON فقط بالشكل: {"cta":"","stories":[{"sec":"","head":"","bullets":["",""],"cap":"","vo":""}]}
الأخبار:
${stories.map((s, i) => `${i + 1}) ${s.title}\n${s.desc}\nرابط الخبر: ${s.url}`).join('\n')}`;

async function callText(model, prompt) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.5, responseMimeType: 'application/json' } }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${model} ${r.status} ${t.slice(0, 200)}`);
  const j = JSON.parse(t);
  const txt = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  return JSON.parse(txt);
}
async function writeScript(stories) {
  if (KEY) for (const m of TEXT_MODELS) {
    try {
      const j = await callText(m, PROMPT(stories, WEEKLY));
      const out = (j.stories || []).filter(s => s && s.vo && s.head);
      if (out.length >= Math.min(2, stories.length)) { console.error('script by', m, out.length, 'cta', (j.cta || '').slice(0, 40)); return { stories: out.slice(0, stories.length), cta: j.cta || '' }; }
    } catch (e) { console.error('text model fail', String(e).slice(0, 160)); }
  }
  console.error('script fallback: derived from headlines, no vowelling');
  return { stories: stories.map(s => ({ sec: s.section, head: short(s.title, 60), bullets: [short(s.desc, 50), 'التفاصيل على الموقع'], cap: 'الخبر كامل على td-arabi.com', vo: '' })), cta: '' };
}

/* ---------- 3. one TTS request for the whole brief ---------- */
const STRIP = s => String(s || '').replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
async function geminiTts(text, out) {
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({ apiKey: KEY, httpOptions: { apiVersion: 'v1beta' } });
  for (let a = 0; a < 3; a++) {
    try {
      const res = await ai.interactions.create({
        model: TTS_MODEL,
        input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: STYLE }] }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: TTS_VOICE }] },
      });
      let best = null;
      const walk = x => { if (!x || typeof x !== 'object') return; for (const [k, v] of Object.entries(x)) { if (typeof v === 'string' && v.length > 2000 && (k === 'data' || k === 'audio' || k === 'bytes')) { if (!best || v.length > best.length) best = v; } else walk(v); } };
      walk(res);
      if (!best) throw new Error('no audio in response');
      fs.writeFileSync(out, Buffer.from(best, 'base64'));
      return true;
    } catch (e) { console.error('gemini tts retry', a, String(e.message).slice(0, 160)); await new Promise(r => setTimeout(r, 5000 * (a + 1))); }
  }
  return false;
}
async function edgeTts(text, out) {
  const { execFileSync } = await import('node:child_process');
  const tmp = out.replace(/\.wav$/, '.mp3');
  execFileSync('edge-tts', ['--voice', process.env.FALLBACK_VOICE || 'ar-AE-HamdanNeural', '--rate=-5%', '--text', text, '--write-media', tmp], { stdio: 'ignore' });
  ff(['-i', tmp, '-ar', '24000', '-ac', '1', out]);
  return true;
}

// reading speed: Gemini TTS has no rate control, so apply an exact tempo change (pitch preserved)
function applySpeed(f) {
  if (!(SPEED > 1.01 || SPEED < 0.99)) return f;
  const o = f.replace(/\.wav$/, '.sp.wav');
  ff(['-i', f, '-filter:a', `atempo=${SPEED}`, '-ar', '48000', '-ac', '2', o]);
  return o;
}
function splitSilences(wav) {
  let log = '';
  try { log = execFileSync('ffmpeg', ['-hide_banner', '-i', wav, '-af', 'silencedetect=noise=-38dB:d=0.28', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] }).toString(); }
  catch (e) { log = (e.stderr || '').toString(); }
  const marks = [...log.matchAll(/silence_end: ([0-9.]+)/g)].map(m => parseFloat(m[1]));
  return marks;
}
// TTS-only text normalisation: the voice must say the site name as words, not read it as a URL.
// Before this, "td-arabi.com" came out as "TD minus arabi dot com". Captions and on-screen text keep the real spelling.
function speechFix(t) {
  return String(t || '')
    .replace(/(?:https?:\/\/)?(?:www\.)?td[-\s]?arabi\.com\S*/gi, 'تي دي داش عربي دوت كوم')
    .replace(/(?:https?:\/\/)?(?:www\.)?td[-\s]?arabi(?![\w.])/gi, 'تي دي داش عربي')
    .replace(/(?:https?:\/\/)?t\.me\/\S*/gi, 'تيليجرام')
    .replace(/(?:https?:\/\/)?(?:www\.)?([\w-]+)\.com(?:\/\S*)?/gi, (m, d) => `${d} دوت كوم`)
    .replace(/تليجرام\s+تيليجرام/g, 'تليجرام')
    .replace(/\bTD\b/g, 'تي دي');
}

async function narration(scenes, outWav, cta) {
  const items = scenes.map((s, i) => ({ i, text: s.vo || '' })).filter(x => x.text);
  if (cta) items.push({ i: scenes.length, text: cta });
  const texts = items.map(x => speechFix(x.text));   // spoken form only
  const byIdx = new Array(scenes.length + (cta ? 1 : 0)).fill(null);
  if (texts.length && KEY) {
    const joined = texts.join('\n\n');
    if (await geminiTts(joined, outWav)) {
      const total = probe(outWav);
      const cuts = splitSilences(outWav);
      const weights = texts.map(t => t.length);
      const sum = weights.reduce((a, b) => a + b, 0);
      const parts = [];
      let acc = 0, from = 0;
      for (let i = 0; i < texts.length; i++) {
        acc += weights[i];
        const target = i === texts.length - 1 ? total : (acc / sum) * total;
        const best = i === texts.length - 1 ? total : cuts.filter(c => c > from + 2 && Math.abs(c - target) < 4).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0] || target;
        parts.push([from, Math.min(best, total)]);
        from = best;
      }
      const segs = [];
      for (let i = 0; i < parts.length; i++) {
        const f = path.join(work, `seg${i}.wav`);
        ff(['-i', outWav, '-ss', parts[i][0].toFixed(2), '-to', parts[i][1].toFixed(2), '-ar', '48000', '-ac', '2', f]);
        segs.push(f);
      }
      const fast = segs.map(applySpeed);
      if (fast.every(s => fs.existsSync(s) && probe(s) > 1.0)) {
        console.error('tts gemini ok', parts.map(p => (p[1] - p[0]).toFixed(1)).join(','), 'speed', SPEED);
        fast.forEach((f, k) => { byIdx[items[k].i] = f; });
        return { byIdx, engine: 'gemini-' + TTS_VOICE + '@' + SPEED + 'x' };
      }
      console.error('split failed, falling back');
    }
  }
  for (let k = 0; k < items.length; k++) {
    const f = path.join(work, `seg${k}.wav`);
    const txt = speechFix(items[k].text || (scenes[items[k].i] && scenes[items[k].i].head) || '');
    try { await edgeTts(txt, f); } catch (e) { console.error('edge tts fail', items[k].i, e.message); }
    byIdx[items[k].i] = applySpeed(f);
  }
  return { byIdx, engine: 'edge-fallback' };
}

/* ---------- 3b. music: a free-licensed news sting plus a very quiet bed ---------- */
// NewsSting by Kevin MacLeod (incompetech.com), CC BY 3.0, fetched from Wikimedia Commons.
// MUSIC_FILE overrides with a local copy; MUSIC_URL overrides the source. Music never blocks a build.
const MUSIC_URL = process.env.MUSIC_URL || 'https://upload.wikimedia.org/wikipedia/commons/7/7a/NewsSting_%28ISRC_USUAN1100361%29.mp3';
const STING_D = 2.6;      // seconds of sting over the intro card
const BED_VOL = 0.12;    // bed level under the voice (about -40 dB mean, almost inaudible)
async function getMusic(out) {
  try {
    if (process.env.MUSIC_FILE && fs.existsSync(process.env.MUSIC_FILE)) { fs.copyFileSync(process.env.MUSIC_FILE, out); return probe(out) > 2; }
    const r = await fetch(MUSIC_URL, { headers: { 'user-agent': 'td-arabi-brief/1.0' } });
    if (!r.ok) throw new Error('music ' + r.status);
    fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    return probe(out) > 2;
  } catch (e) { console.error('music skipped', String(e).slice(0, 140)); return false; }
}

/* ---------- 4. visuals ---------- */
const CSS = `<meta charset="utf-8"><style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap');
*{margin:0;padding:0;box-sizing:border-box}html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:Cairo,'Noto Sans Arabic',sans-serif;direction:rtl;background:#080d18;color:#fff;position:relative}
.glow{position:absolute;width:1400px;height:1400px;border-radius:50%;filter:blur(220px);opacity:.30}
.g1{background:#f97316;top:-520px;right:-420px}.g2{background:#1d4ed8;bottom:-620px;left:-460px;opacity:.35}
.vig{position:absolute;inset:0;background:radial-gradient(120% 80% at 50% 40%,transparent 30%,#050912 100%)}
.wrap{position:absolute;inset:0;padding:250px 68px 422px;display:flex;flex-direction:column}
.bar{display:flex;gap:8px;height:14px;margin-bottom:34px}.bar i{flex:1;background:#1e293b;border-radius:8px}
.bar i.on{background:#f97316}.bar i.cur{background:#fb923c;box-shadow:0 0 24px #f97316aa}
.badge{align-self:flex-start;background:#f9731622;border:2px solid #f97316;color:#fdba74;font-size:30px;font-weight:800;padding:10px 30px;border-radius:999px;margin-bottom:48px}
.head{font-size:78px;font-weight:800;line-height:1.32;letter-spacing:-1px}.hl{color:#f97316}
.bul{display:flex;flex-direction:column;gap:34px;margin-top:70px}
.b{display:flex;align-items:flex-start;gap:26px;background:#111c2f;border-right:8px solid #f97316;border-radius:26px;padding:30px 34px}
.b .n{color:#f97316;font-size:44px;font-weight:800;min-width:56px}
.b .t{font-size:42px;font-weight:700;line-height:1.45;color:#e2e8f0}
.mid{flex:1;display:flex;flex-direction:column;justify-content:center}
.cap{background:#0f172aee;border:2px solid #1e293b;border-radius:26px;padding:32px 34px;font-size:40px;font-weight:700;color:#cbd5e1;text-align:center}
.site{margin-top:34px;display:flex;justify-content:center}.site div{font-size:54px;font-weight:900;color:#fff;background:#0b1530aa;border:4px solid #ffffff66;border-radius:44px;padding:8px 44px}
.logo{font-size:40px;font-weight:800;color:#fff}.logo b{color:#38bdf8}
.ltr{white-space:nowrap;direction:ltr;unicode-bidi:isolate;display:inline-block}
.center{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:36px;text-align:center}
.big{font-size:104px;font-weight:800;line-height:1.25}.big span{color:#f97316}
.chip{background:#ffffff1f;border:2px solid #ffffff44;border-radius:40px;padding:12px 44px;font-size:40px;font-weight:700;color:#cbd5e1}
.chip.cta{font-size:36px;padding:14px 34px;color:#fff;background:#f97316;border-color:#fb923c;font-weight:800}
</style>`;
function render(html, png) {
  const f = path.resolve(work, '_f.html'); fs.writeFileSync(f, html);
  execFileSync(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1080,1920', '--virtual-time-budget=8000', `--screenshot=${path.resolve(png)}`, 'file://' + f], { stdio: 'ignore', timeout: 60000 });
}
const bars = (idx, n) => `<div class="bar">${Array.from({ length: n }, (_, i) => `<i class="${i === idx ? 'cur' : i < idx ? 'on' : ''}"></i>`).join('')}</div>`;
const sceneA = (s, idx, n) => `${CSS}<div class="glow g1"></div><div class="glow g2"></div><div class="vig"></div><div class="wrap">
${bars(idx, n)}<div class="badge">${esc(s.sec || 'تقنية')}</div>
<div class="mid"><div class="head">${keepLtr(esc(s.head))}</div><div class="bul">${(s.bullets || []).slice(0, 1).map((t, i) => `<div class="b"><div class="n">${AR_DIGITS(i + 1)}</div><div class="t">${keepLtr(esc(t))}</div></div>`).join('')}</div></div>
<div class="cap">${keepLtr(esc(s.cap || ''))}</div><div class="site"><div>TD بالعربي</div></div></div>`;
const sceneB = (s, idx, n) => `${CSS}<div class="glow g1"></div><div class="glow g2"></div><div class="vig"></div><div class="wrap">
${bars(idx, n)}<div class="badge">${esc(s.sec || 'تقنية')}</div>
<div class="mid"><div class="head">${keepLtr(esc(s.head))}</div><div class="bul">${(s.bullets || []).map((t, i) => `<div class="b"><div class="n">${AR_DIGITS(i + 1)}</div><div class="t">${keepLtr(esc(t))}</div></div>`).join('')}</div></div>
<div class="cap">${keepLtr(esc(s.cap || ''))}</div><div class="site"><div>TD بالعربي</div></div></div>`;
const introHtml = n => `${CSS}<div class="glow g1"></div><div class="glow g2"></div><div class="vig"></div><div class="wrap">
${bars(-1, n)}<div class="center"><div class="chip">${esc(arDate)}</div><div class="big">${WEEKLY ? 'حصاد<br><span>الأسبوع</span>' : 'موجز<br><span>الليلة</span>'}</div>
<div class="chip">${AR_DIGITS(n)} أخبار في أقل من دقيقة</div></div><div class="site"><div>TD بالعربي</div></div></div>`;
// End-card subscribe ask (owner via main, 18 Dec 2026, YouTube's wording): a third chip under the site
// and channel chips, plain Arabic, no tashkeel, never spoken in the narration. The daily promises the
// 9:30 brief; the weekly promises the Friday harvest, since that is the slot it belongs to.
const OUTRO_SUB = WEEKLY ? 'اشترك، حصاد الأسبوع كل جمعة ٩:٣٠' : 'اشترك، كل ليلة ٩:٣٠ موجز أخبار التقنية';
const outroHtml = n => `${CSS}<div class="glow g1"></div><div class="glow g2"></div><div class="vig"></div><div class="wrap">
${bars(n, n)}<div class="center"><div class="big">الخبر كامل<br>على <span>الموقع</span></div><div class="chip">td-arabi.com</div><div class="chip">t.me/TDArabi_News</div><div class="chip cta">${OUTRO_SUB}</div></div>
<div class="site"><div>TD بالعربي</div></div></div>`;

/* ---------- 5. build ---------- */
const picked = await pickStories();
console.error('stories', picked.length);
if (picked.length < (WEEKLY ? 4 : 2)) {
  // A silent skip left the workflow green while nothing was posted (the carousel had the same bug).
  const need = WEEKLY ? 4 : 2;
  console.error('BRIEF SKIPPED: only ' + picked.length + ' stor' + (picked.length === 1 ? 'y' : 'ies') + ', minimum is ' + need + ' | pool ' + lastPool.count + ' in ' + lastPool.window_h + 'h');
  console.log(JSON.stringify({ ok: false, skipped: 'not enough stories', count: picked.length, pool: lastPool.count, window_h: lastPool.window_h }));
  process.exit(1);
}
const written = await writeScript(picked);
const script = written.stories;
const CTA = written.cta || process.env.BRIEF_CTA || '';
console.error('cta', CTA);
script.forEach((s, i) => console.error('vo' + i, s.vo));
// keep every narration line inside the ~14 second budget even when the model overshoots
const trimVo = t => {
  const parts = String(t || '').split(/(?<=[.؟!])\s+/).filter(Boolean);
  let out = '';
  for (const p of parts) { const next = (out ? out + ' ' : '') + p; if (out && next.trim().split(/\s+/).length > 24) break; out = next; }
  return out || String(t || '');
};
const scenes = picked.map((p, i) => {
  const s = script[i] || {};
  const words = t => String(t || '').trim().split(/\s+/).filter(Boolean).length;
  const arabicRatio = t => { const all = String(t || '').replace(/\s/g, ''); if (!all) return 0; return (all.match(/[\u0600-\u06FF]/g) || []).length / all.length; };
  const okHead = s.head && words(s.head) >= 3 && words(s.head) <= 12 && s.head.length <= 70 && arabicRatio(s.head) >= 0.45;
  const bullets = (s.bullets || []).filter(b => b && words(b) >= 2 && words(b) <= 10).slice(0, 2);
  return { url: p.url, sec: s.sec || p.section, head: okHead ? s.head : short(p.title, 60),
    bullets: bullets.length ? bullets : [short(p.desc, 50), 'التفاصيل على الموقع'],
    cap: s.cap && words(s.cap) <= 8 ? s.cap : 'الخبر كامل على td-arabi.com', vo: trimVo(s.vo || ''), img: p.imgData || '' };
});
const narr = await narration(scenes, path.join(work, 'narration.wav'), CTA);
fs.writeFileSync(path.join(work, 'script.json'), JSON.stringify({ engine: narr.engine, scenes }, null, 1));

const stills = [], clips = [];
const intro = path.join(work, 'intro.png'); render(introHtml(scenes.length), intro); stills.push([intro, STING_D]); clips.push([null, STING_D]);
for (let i = 0; i < scenes.length; i++) {
  const seg = narr.byIdx[i];
  const d = (fs.existsSync(seg) && probe(seg) > 0.8) ? probe(seg) : 6;
  const a = path.join(work, `a${i}.png`), b = path.join(work, `b${i}.png`);
  render(sceneA(scenes[i], i, scenes.length), a); render(sceneB(scenes[i], i, scenes.length), b);
  stills.push([a, d / 2], [b, d / 2]); clips.push([seg, d]);
}
const ctaSeg = CTA ? narr.byIdx[scenes.length] : null;
// At least 3 s on the end card (owner via main, 18 Dec 2026) so the subscribe chip can be read.
const outroD = Math.max(3.0, (ctaSeg && fs.existsSync(ctaSeg) && probe(ctaSeg) > 0.8) ? probe(ctaSeg) : 2.6);
const outro = path.join(work, 'outro.png'); render(outroHtml(scenes.length), outro); stills.push([outro, outroD]); clips.push([ctaSeg, outroD]);

const list = path.join(work, 'vlist.txt');
fs.writeFileSync(list, stills.map(([p, t]) => `file '${p}'\nduration ${t.toFixed(3)}`).join('\n') + `\nfile '${stills[stills.length - 1][0]}'\n`);
const silent = path.join(work, 'silent.mp4');
const totalDur = stills.reduce((a, [, t]) => a + t, 0);
// 20 Dec 2026 (owner via main): the end card carried the subscribe line but only for 0.3 s of a 41.3 s
// reel. The cause was this -t: the concat timeline drifts a fraction of a second per still, so cutting the
// output at the SUM of the declared durations landed the cut inside the outro and left a sliver of it.
// Without -t the concat plays every segment for its declared length and the outro keeps its full 3 s.
ff(['-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', silent]);
if (probe(silent) > 50) console.error('WARNING: video is ' + probe(silent).toFixed(1) + ' s, over the 50 s ceiling');
// news-to-news boundaries: the start of every story card after the first
const whooshTimes = [];
if (fs.existsSync(WHOOSH)) { let t = STING_D; for (let i = 0; i < scenes.length; i++) { if (i > 0) whooshTimes.push(Math.max(0, t - WHOOSH_LEAD)); t += clips[i + 1][1]; } }
console.error('whoosh', whooshTimes.map(x => x.toFixed(2)).join(',') || 'none');
const alist = path.join(work, 'alist.txt'); const alines = [];
for (let i = 0; i < clips.length; i++) {
  const [seg, d] = clips[i];
  const sil = path.join(work, `gap${i}.wav`);
  ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', d.toFixed(2), '-c:a', 'pcm_s16le', sil]);
  if (seg && fs.existsSync(seg) && probe(seg) > 0.5) {
    const w = path.join(work, `sw${i}.wav`);
    ff(['-i', seg, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-af', `apad,atrim=0:${d.toFixed(2)}`, w]);
    alines.push(`file '${w}'`);
  } else alines.push(`file '${sil}'`);
}
fs.writeFileSync(alist, alines.join('\n'));
const voice = path.join(work, 'voice.wav');
ff(['-f', 'concat', '-safe', '0', '-i', alist, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', voice]);
const vt = probe(silent);
// Whoosh level is relative to the voice, not a fixed number: loudnorm targets TP -1.5 dBFS but a quiet
// narrator lands lower, and a fixed -13 would then be only 6 dB down and sit on top of the speech.
let voicePeakDb = -1.5;
try {
  // ffmpeg prints volumedetect on stderr, so read stderr rather than the return value
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', voice, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr || '').match(/max_volume:\s*(-?[\d.]+) dB/);
  if (m) voicePeakDb = Number(m[1]);
  else console.error('voice peak not found in ffmpeg output');
} catch (e) { console.error('voice peak probe failed', String(e).slice(0, 120)); }
const whooshGain = Math.max(-20, Math.min(6, (voicePeakDb - WHOOSH_BELOW_VOICE) - WHOOSH_PEAK_DBFS));
console.error('whoosh level: voice peak ' + voicePeakDb.toFixed(1) + ' dBFS, whoosh peak ' + (WHOOSH_PEAK_DBFS + whooshGain).toFixed(1) + ' dBFS (gain ' + whooshGain.toFixed(1) + ' dB)');
const mus = path.join(work, 'music.mp3');
const hasMusic = await getMusic(mus);
console.error('music', hasMusic ? 'yes' : 'no');
fs.mkdirSync(dir, { recursive: true });
const outMp4 = path.join(dir, 'news.mp4');
const vf = `[0:v]fade=t=in:d=0.3,fade=t=out:st=${(vt - 0.5).toFixed(2)}:d=0.5[v]`;
const af = [`[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,apad,atrim=0:${vt.toFixed(2)}[vox]`];
const mixIn = ['-i', silent, '-i', voice];
const mixLabels = ['[vox]'];
let nextIn = 2;
if (hasMusic) {
  mixIn.push('-stream_loop', '-1', '-i', mus, '-i', mus);
  af.push(`[2:a]volume=${BED_VOL},afade=t=in:st=0:d=1.4,afade=t=out:st=${Math.max(0, vt - 1.8).toFixed(2)}:d=1.8,atrim=0:${vt.toFixed(2)}[bed]`);
  af.push(`[3:a]atrim=0:${STING_D.toFixed(2)},volume=0.9,afade=t=out:st=${(STING_D - 0.6).toFixed(2)}:d=0.6[sting]`);
  mixLabels.push('[bed]', '[sting]');
  nextIn = 4;
}
whooshTimes.forEach((t, j) => {
  mixIn.push('-i', WHOOSH);
  af.push(`[${nextIn}:a]volume=${whooshGain.toFixed(1)}dB,adelay=${Math.round(t * 1000)}|${Math.round(t * 1000)}[wh${j}]`);
  mixLabels.push(`[wh${j}]`);
  nextIn++;
});
af.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0[a]`);
ff([...mixIn, '-filter_complex', [vf, ...af].join(';'),
  '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', vt.toFixed(2), outMp4]);
ff(['-i', outMp4, '-ss', '2', '-frames:v', '1', path.join(dir, 'thumb.jpg')]);
// cover (3:4 safe area) from the first story
try {
  const s0 = scenes[0];
  const ch = `<meta charset=utf-8><style>*{margin:0;box-sizing:border-box}html,body{width:1080px;height:1920px;overflow:hidden}
body{font-family:Cairo,'Noto Sans Arabic',sans-serif;direction:rtl;color:#fff;background:radial-gradient(circle at 80% 20%,#f9731655,transparent 45%),linear-gradient(160deg,#080d18,#12213f 60%,#080d18);position:relative}
.bar{position:absolute;right:0;top:240px;bottom:240px;width:26px;background:#f97316}
.in{position:absolute;left:0;right:0;top:240px;bottom:240px;padding:100px;display:flex;flex-direction:column}
.m{margin:auto 0}.tag{display:inline-block;background:#f97316;font-size:42px;font-weight:800;border-radius:40px;padding:6px 40px;margin-bottom:40px}
h1{font-size:88px;font-weight:800;line-height:1.35}
.site{display:inline-block;margin-top:46px;font-size:58px;font-weight:900;color:#fff;background:#0b1530aa;border:4px solid #ffffff66;border-radius:46px;padding:10px 46px}</style>
<div class=bar></div><div class=in>
<div class=m><div class=tag>${esc(s0.sec || 'تقنية')}</div><h1>${keepLtr(esc(short(s0.head, 80)))}</h1><div class=site>TD بالعربي</div></div></div>`;
  render(ch, path.join(work, 'cover.png'));
  ff(['-i', path.join(work, 'cover.png'), '-q:v', '3', path.join(dir, 'cover.jpg')]);
} catch (e) { console.error('cover failed', String(e).slice(0, 160)); }

// The first sentence names the top story, not the format (owner via main, 19 Dec 2026): a caption that
// opens with «حصاد الأسبوع» tells the reader the shape of the video and nothing about the news.
const captionLead = String((scenes[0] && scenes[0].head) || '').replace(/\s+/g, ' ').trim().slice(0, 90);
const captionTag = WEEKLY ? 'حصاد الأسبوع' : 'موجز الليلة';
const caption = `${captionLead ? captionLead + ' — ' : ''}${captionTag} 🎧 ${AR_DIGITS(scenes.length)} أخبار في أقل من دقيقة.\nالتفاصيل كاملة على td-arabi.com (الرابط في البايو)\n\n#تقنية #ذكاء_اصطناعي #أخبار_التقنية\n\nموسيقى: NewsSting – Kevin MacLeod (incompetech.com) CC BY 3.0\nالتعليق الصوتي في هذا الفيديو مولّد بالذكاء الاصطناعي.`;
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  date: today, kind: KIND, duration: vt, engine: narr.engine, style: 'kinetic-brief',
  caption, stories: scenes.map(s => ({ url: s.url, title: s.head, sec: s.sec })),
}, null, 1));
fs.rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify({ ok: true, date: today, kind: KIND, duration: vt, count: scenes.length, engine: narr.engine }));
