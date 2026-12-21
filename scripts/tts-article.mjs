// Article narration ("اسمع المقال"): the same voice as the daily brief - Gemini 3.8 Flash TTS,
// voice Alnilam, 1.2x tempo, same style string - narrated over the article's own text.
// The text is fully diacritized first (a text model) because the TTS engine mispronounces
// unvowelled Arabic; Latin company/game/person names stay in Latin script so they are read
// correctly. Audio is stored as a GitHub release asset (no repo growth) and recorded on the
// article as a.audio in data/articles/index.json; scripts/build-site.mjs renders the player
// only when that field exists.
//
// Usage: node scripts/tts-article.mjs [--limit 2] [--ids id1,id2] [--no-upload] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const KEY = process.env.GEMINI_API_KEY || '';
const TTS_MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
const TTS_VOICE = process.env.TTS_VOICE || 'Alnilam';
const TTS_SPEED = parseFloat(process.env.TTS_SPEED || '1.2');
// identical to scripts/nightly-brief.mjs so an article sounds like the reels
const TTS_STYLE = process.env.TTS_STYLE || 'calm and measured broadcast news anchor delivery: formal, authoritative, unhurried pace, clear articulation, natural breaths, no melodrama';
const TEXT_MODELS = (process.env.TEXT_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map(s => s.trim()).filter(Boolean);
const BITRATE = process.env.TTS_BITRATE || '48k';
const MAX_WORDS = Number(process.env.TTS_MAX_WORDS || 1500);
const MIN_WORDS = Number(process.env.TTS_MIN_WORDS || 120);
const OUT_DIR = process.env.TTS_OUT || '/tmp/tts-out';
const OWNER = process.env.GH_OWNER || 'OsamaELfeky567';
const REPO = process.env.GH_REPO || 'techdosenews';
const GH = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const INDEX = 'data/articles/index.json';

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > -1 ? (process.argv[i + 1] || '') : dflt; };
const flag = name => process.argv.includes('--' + name);
const LIMIT = Number(arg('limit', '1')) || 1;
const IDS = String(arg('ids', '')).split(',').map(s => s.trim()).filter(Boolean);
const NO_UPLOAD = flag('no-upload') || !GH;
const FORCE = flag('force');
// Fresh articles first: --max-age-hours keeps a publish-run narration to the article it just
// published, so a publish never spends its budget on the backlog; --dry-run prints the pick.
const MAX_AGE_HOURS = Number(arg('max-age-hours', '0')) || 0;
// Owner via main, 21 Dec 2026: the TTS model allows 10 requests a day on the free tier, and every publish run
// narrated its own article, so the quota was gone by 07:18 and two articles went out silent. Narration is a
// daily budget now - 10 a day, spent on the most important articles first (a news story before a price page).
const PER_DAY = Number(arg('per-day', process.env.TTS_PER_DAY || '10')) || 0;
const DRY_RUN = flag('dry-run');

fs.mkdirSync(OUT_DIR, { recursive: true });
const log = (...a) => console.error('[tts]', ...a);

const dec = s => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&hellip;/g, '…').replace(/&mdash;/g, '-');

// ---------- article text ----------
function articleText(html) {
  const blocks = String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h2|h3|li|blockquote|div)>/gi, '\n')
    .split('\n')
    .map(b => dec(b.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const out = [];
  let words = 0;
  for (const b of blocks) {
    const w = b.split(/\s+/).length;
    if (words + w > MAX_WORDS) break;
    out.push(b); words += w;
  }
  return { text: out.join('\n'), words };
}
const words = t => String(t || '').trim().split(/\s+/).filter(Boolean).length;

// ---------- diacritization ----------
const PROMPT = t => `أنت مشكّل نصوص عربية محترف تعمل في غرفة أخبار تقنية.
مهمتك: أعد النص التالي كما هو تماماً، بنفس الكلمات ونفس ترتيبها ونفس علامات الترقيم، مع إضافة التشكيل الكامل على كل حروفه (فتحة، ضمة، كسرة، سكون، شدة، تنوين).
قواعد صارمة لا تكسرها:
- لا تحذف كلمة، ولا تضف كلمة، ولا تعيد الصياغة، ولا تختصر، ولا تلخّص.
- لا تغيّر أي رقم أو علامة ترقيم.
- أسماء الشركات والمنتجات والألعاب والأعلام والتقنيات المكتوبة بالحروف اللاتينية تبقى لاتينية كما هي بدون تغيير (مثل OpenAI و iPhone و GTA 6 و PlayStation).
- لا تكتب أي مقدمة أو شرح أو تعليق، ولا تضع النص بين علامات اقتباس أو في كتلة كود.
- أعد النص المشكّل فقط.

النص:
${t}`;

async function callText(model, prompt) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1 } }),
  });
  const body = await r.text();
  if (!r.ok) { const e = new Error(`${model} ${r.status} ${body.slice(0, 160)}`); e.status = r.status; throw e; }
  const j = JSON.parse(body);
  return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
}

const stripTashkeel = s => String(s || '').replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
const bare = s => stripTashkeel(s).replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\u0600-\u06FF0-9A-Za-z]/g, '');
function ratio(a, b) { // 1 - levenshtein/maxlen over normalised text
  const A = bare(a), B = bare(b);
  if (!A.length && !B.length) return 1;
  const m = A.length, n = B.length;
  if (Math.abs(m - n) / Math.max(m, n, 1) > 0.25) return 0;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[n] / Math.max(m, n);
}

function splitSentences(text, max) {
  const parts = String(text).split(/(?<=[.؟!،:])\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const p of parts) {
    if (cur && (cur + ' ' + p).length > max) { out.push(cur); cur = p; } else cur = cur ? cur + ' ' + p : p;
  }
  if (cur) out.push(cur);
  return out;
}
function chunks(text, max = 1600) {
  const out = [];
  let cur = '';
  for (const para of String(text).split('\n')) {
    for (const s of splitSentences(para, max)) {
      if (cur && (cur + ' ' + s).length > max) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// Arabic-transliterated brand/game/person names are swapped for their Latin form before the TTS
// (the brief does the same) so the engine pronounces them the way the world knows them. The swap is
// a plain string replacement, so the narration stays word-for-word the article.
const NAMES_PROMPT = t => `من هذا الخبر التقني، استخرج فقط أسماء الشركات والمنتجات والألعاب والأجهزة والخدمات والأشخاص المكتوبة بالحروف العربية، وأعطني مقابلها بالحروف اللاتينية كما تُعرف عالمياً.
أعد JSON فقط بالشكل: {"names":[{"ar":"","en":""}]}
قواعد: لا تُدرج كلمات عامة ولا صفات ولا أفعالاً. "en" اسم علم لاتيني فقط. إن لم تجد شيئاً أعد {"names":[]}.
النص:
${t}`;
async function nameMap(text, a) {
  // a Latin name is only trusted when the article itself carries it (title, tags, source link),
  // so the narration never says a product name the model invented.
  const hay = [a.title, a.excerpt, a.source_title, a.link, (a.tags || []).join(' '), String(a.body || '').replace(/<[^>]+>/g, ' ')]
    .filter(Boolean).join(' \n ').toLowerCase();
  const known = en => hay.includes(en.toLowerCase()) || hay.includes(en.toLowerCase().replace(/\s+/g, '-')) || hay.includes(en.toLowerCase().replace(/\s+/g, ''));
  const seen = new Set();
  const out = [];
  for (const m of TEXT_MODELS) {
    try {
      const raw = await callText(m, NAMES_PROMPT(text));
      const j = JSON.parse(raw.replace(/^```[\s\S]*?\n|```$/g, '').trim());
      for (const n of (j.names || [])) {
        const ar = String(n.ar || '').trim(), en = String(n.en || '').trim();
        if (ar.length < 4 || seen.has(ar)) continue;
        if (!/^[A-Z][A-Za-z0-9 .&+#\-']*$/.test(en)) continue; // proper nouns only
        if (!text.includes(ar)) continue;
        if (!known(en)) { log('name not in the article, kept as written:', ar, '->', en); continue; }
        seen.add(ar); out.push({ ar, en });
      }
      break;
    } catch (e) { log('name map fail', String(e.message).slice(0, 120)); }
  }
  return out.sort((a, b) => b.ar.length - a.ar.length);
}
function applyNames(text, map) {
  let out = text;
  for (const { ar, en } of map) out = out.split(ar).join(en);
  return out;
}

async function diacritize(text) {
  const pieces = chunks(text);
  const out = [];
  let model = null;
  for (let i = 0; i < pieces.length; i++) {
    const src = pieces[i];
    let best = src, bestScore = ratio(src, src); // = 1 for the untouched text, replaced only by a faithful rewrite
    for (const m of (model ? [model] : TEXT_MODELS)) {
      try {
        let got = await callText(m, PROMPT(src));
        got = got.replace(/^```[\s\S]*?\n|```$/g, '').trim();
        const r = ratio(src, got);
        if (r >= 0.9) { best = got; bestScore = r; model = m; break; }
        log(`chunk ${i} fidelity ${r.toFixed(3)} from ${m}`);
        if (r > bestScore && r >= 0.8) { best = got; bestScore = r; }
      } catch (e) { log('diacritize fail', String(e.message).slice(0, 140)); }
    }
    if (bestScore < 0.9) log(`chunk ${i} kept as is (score ${bestScore.toFixed(3)})`);
    out.push(best);
  }
  return out.join('\n');
}

// ---------- TTS ----------
function findAudio(o) {
  let best = null;
  const walk = x => {
    if (!x || typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x)) {
      if (typeof v === 'string' && v.length > 2000 && (k === 'data' || k === 'audio' || k === 'bytes')) { if (!best || v.length > best.length) best = v; }
      else walk(v);
    }
  };
  walk(o);
  return best;
}
let ai = null;
async function ttsOnce(text, out) {
  const { GoogleGenAI } = await import('@google/genai');
  if (!ai) ai = new GoogleGenAI({ apiKey: KEY, httpOptions: { apiVersion: 'v1beta' } });
  const res = await ai.interactions.create({
    model: TTS_MODEL,
    input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: TTS_STYLE }] }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice: TTS_VOICE }] },
  });
  const b64 = findAudio(res);
  if (!b64) throw new Error('no audio in response');
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));
  return out;
}
async function tts(text, out) {
  let lastErr = null;
  for (let a = 0; a < 3; a++) {
    try { return await ttsOnce(text, out); } catch (e) {
      lastErr = e;
      const msg = String(e.message || '');
      if (/quota|429|RESOURCE_EXHAUSTED/i.test(msg)) { const q = new Error('QUOTA ' + msg.slice(0, 200)); q.quota = true; throw q; }
      if (/too long|invalid|400/i.test(msg) && a === 0) { // one split, then give up
        const half = splitSentences(text, Math.ceil(text.length / 2));
        log('text rejected, splitting into', half.length, 'parts');
        const files = [];
        for (let i = 0; i < half.length; i++) files.push(await ttsOnce(half[i], out.replace(/\.wav$/, `.p${i}.wav`)));
        const list = out.replace(/\.wav$/, '.parts.txt');
        fs.writeFileSync(list, files.map(f => `file '${f}'`).join('\n'));
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
        return out;
      }
      log('tts retry', a, msg.slice(0, 160));
      await new Promise(r => setTimeout(r, 4000 * (a + 1)));
    }
  }
  throw lastErr || new Error('tts failed');
}

const probe = f => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

// same 1.2x tempo the brief applies (pitch preserved), then a small mono mp3 for the web
function encode(wav, mp3) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav,
    '-af', `atempo=${TTS_SPEED},loudnorm=I=-16:TP=-1.5:LRA=11`,
    '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', BITRATE, '-map_metadata', '-1',
    '-id3v2_version', '3', mp3]);
  return mp3;
}

// ---------- GitHub release storage ----------
const api = (p, init = {}) => fetch('https://api.github.com' + p, {
  ...init,
  headers: { authorization: `Bearer ${GH}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'td-arabi-tts', ...(init.headers || {}) },
});
async function release(tag) {
  const get = await api(`/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(tag)}`);
  if (get.ok) return get.json();
  if (get.status !== 404) throw new Error(`release lookup ${get.status} ${(await get.text()).slice(0, 160)}`);
  const post = await api(`/repos/${OWNER}/${REPO}/releases`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: tag, body: 'Article narration files for td-arabi.com.', prerelease: true, draft: false }),
  });
  if (!post.ok) throw new Error(`release create ${post.status} ${(await post.text()).slice(0, 200)}`);
  return post.json();
}
async function listAssets(rel) {
  const out = [];
  for (let page = 1; page <= 15; page++) {
    const r = await api(`/repos/${OWNER}/${REPO}/releases/${rel.id}/assets?per_page=100&page=${page}`);
    if (!r.ok) break;
    const j = await r.json();
    const arr = Array.isArray(j) ? j : (j.assets || []); // this endpoint answers with a bare array
    out.push(...arr);
    if (arr.length < 100) break;
  }
  return out;
}
async function findAsset(rel, name) {
  return (await listAssets(rel)).find(a => a.name === name) || null;
}
async function upload(rel, file, name, label) {
  const existing = await findAsset(rel, name);
  if (existing && FORCE) {
    const d = await api(`/repos/${OWNER}/${REPO}/releases/assets/${existing.id}`, { method: 'DELETE' });
    log('replaced old asset', name, d.status);
  } else if (existing) return existing;
  const buf = fs.readFileSync(file);
  const q = `name=${encodeURIComponent(name)}` + (label ? `&label=${encodeURIComponent(label)}` : '');
  const r = await fetch(`https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${rel.id}/assets?${q}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${GH}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'td-arabi-tts', 'content-type': 'audio/mpeg', 'content-length': String(buf.length) },
    body: buf,
  });
  if (r.ok) return r.json();
  const txt = await r.text();
  if (r.status === 422) { // already uploaded by an earlier run
    const have = await findAsset(rel, name);
    if (have) return have;
  }
  throw new Error(`asset upload ${r.status} ${txt.slice(0, 200)}`);
}

// ---------- main ----------
async function main() {
  const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
  const published = index.filter(a => a && a.id && a.status === 'published' && a.body);
  // Order: the last three days of news first (newest first, so a new article gets its voice
  // straight away), then everything else by how much Google Search sends it - the closest thing
  // to "most read" that lives in the repo (data/seo/gsc-pages-28d.json is Search Console order).
  const gsc = (() => { try { return JSON.parse(fs.readFileSync('data/seo/gsc-pages-28d.json', 'utf8')); } catch { return {}; } })();
  const seen = new Map(); // url -> Search Console impressions over the last 28 days
  if (Array.isArray(gsc)) gsc.forEach((u, i) => seen.set(u, 1e6 - i));
  else if (gsc && typeof gsc === 'object') for (const [u, v] of Object.entries(gsc)) seen.set(u, Number(v) || 0);
  const BASE = 'https://td-arabi.com';
  const ageDays = a => (Date.now() - new Date(a.date)) / 86400000;
  const evergreen = a => /^\/(prices|compare)\//.test(a.path || '') || /الأسعار المرصودة|مقارنة الأسعار/.test(a.title || '');
  const order = (a, b) => {
    const ea = evergreen(a), eb = evergreen(b);
    if (ea !== eb) return ea ? 1 : -1;
    const fa = ageDays(a) <= 3, fb = ageDays(b) <= 3;
    if (fa !== fb) return fa ? -1 : 1;
    if (fa) return new Date(b.date) - new Date(a.date);
    return (seen.get(BASE + b.path) ?? -1) - (seen.get(BASE + a.path) ?? -1);
  };
  const fresh = a => !MAX_AGE_HOURS || ageDays(a) * 24 <= MAX_AGE_HOURS;
  const cairoDay = d => new Date(new Date(d).getTime() + 2 * 3600e3).toISOString().slice(0, 10);
  const today = cairoDay(Date.now());
  const spent = published.filter(a => a.audio && a.audio.at && cairoDay(a.audio.at) === today).length;
  const left = Math.max(0, PER_DAY - spent);
  if (!IDS.length && !FORCE && left <= 0) { console.log(JSON.stringify({ ok: true, done: 0, note: `daily audio budget used (${spent}/${PER_DAY})` })); return; }
  const candidates = IDS.length
    ? published.filter(a => IDS.includes(a.id))
    : published
      .filter(a => fresh(a) && (FORCE || !(a.audio && a.audio.url)) && words(articleText(a.body).text) >= MIN_WORDS)
      .sort(order)
      .slice(0, Math.min(LIMIT, IDS.length ? LIMIT : left));
  if (!candidates.length) { console.log(JSON.stringify({ ok: true, done: 0, note: 'nothing to narrate' })); return; }
  if (DRY_RUN) { console.log(JSON.stringify({ ok: true, dry_run: true, max_age_hours: MAX_AGE_HOURS, pick: candidates.map(a => ({ id: a.id, date: a.date, title: a.title })) })); return; }
  if (!KEY) { console.log(JSON.stringify({ ok: false, error: 'GEMINI_API_KEY missing' })); return; }

  const tag = `audio-${new Date().getFullYear()}`;
  let rel = null;
  if (!NO_UPLOAD) rel = await release(tag);
  const results = [];
  for (const a of candidates) {
    const name = `${a.id}.mp3`;
    const mp3 = path.join(OUT_DIR, name);
    try {
      if (rel) { // already uploaded by an earlier run: just re-link it
        const have = await findAsset(rel, name);
        if (have && !FORCE) {
          const d = /dur=([\d.]+)/.exec(have.label || '');
          a.audio = { url: have.browser_download_url, dur: d ? Number(d[1]) : (a.audio && a.audio.dur) || 0, size: have.size, voice: TTS_VOICE, model: TTS_MODEL, speed: TTS_SPEED, at: new Date().toISOString() };
          results.push({ id: a.id, reused: have.browser_download_url });
          log('reused', name);
          continue;
        }
      }
      const { text, words: w } = articleText(a.body);
      if (!text || w < MIN_WORDS) { results.push({ id: a.id, skipped: 'too short' }); continue; }
      log(`narrating ${a.id} (${w} words)`);
      const map = await nameMap(text, a);
      if (map.length) log('names', map.map(m => `${m.ar}=${m.en}`).join(', '));
      const spoken = (a.title ? String(a.title).replace(/[\r\n]+/g, ' ').trim() + '.\n' : '') + applyNames(text, map);
      const vowelled = await diacritize(spoken);
      fs.writeFileSync(path.join(OUT_DIR, a.id + '.txt'), vowelled, 'utf8');
      const wav = await tts(vowelled, path.join(OUT_DIR, a.id + '.wav'));
      encode(wav, mp3);
      const dur = Math.round(probe(mp3) * 10) / 10;
      const size = fs.statSync(mp3).size;
      let url = '';
      if (rel) url = (await upload(rel, mp3, name, 'dur=' + dur)).browser_download_url;
      a.audio = { url, dur, size, voice: TTS_VOICE, model: TTS_MODEL, speed: TTS_SPEED, at: new Date().toISOString() };
      results.push({ id: a.id, dur, size, url, words: w });
      log('ok', a.id, dur + 's', Math.round(size / 1024) + 'KB');
    } catch (e) {
      log('failed', a.id, String(e.message).slice(0, 200));
      results.push({ id: a.id, error: String(e.message).slice(0, 200) });
      if (e.quota) { log('quota reached - stopping this run'); break; }
    }
  }
  if (!NO_UPLOAD && results.some(r => r.url || r.reused)) fs.writeFileSync(INDEX, JSON.stringify(index, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, tag: rel ? tag : null, results }, null, 1));
}

main().catch(e => { console.log(JSON.stringify({ ok: false, error: String(e && e.message || e) })); });
