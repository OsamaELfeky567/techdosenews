// AdSense readiness backfill: brings the newest published articles up to the editorial standard.
// For each article: (1) add the original "analysis" paragraph (Egypt/Arab-reader angle) if it has none,
// (2) replace any third-party source image with one of our own — a licensed Pexels photo when a generic
// scene fits, otherwise the branded card. Runs in GitHub Actions where GEMINI_API_KEY / PEXELS_API_KEY exist.
// Usage: node scripts/adsense-backfill.mjs [--limit=30] [--dry]
import fs from 'fs';
import { articleUrl } from './lib/urls.mjs';

const E = process.env;
const arg = (k, d) => { const m = process.argv.find(a => a.startsWith('--' + k + '=')); return m ? m.split('=').slice(1).join('=') : (E[k.toUpperCase()] || d); };
const LIMIT = +(arg('limit', '30')) || 30;
const DRY = process.argv.includes('--dry') || String(E.DRY || '') === '1';
const INDEX = 'data/articles/index.json';
const ARCHIVE = 'data/articles/archive.json';
const REPORT = 'data/seo/adsense-backfill.json';
const BASE = 'https://td-arabi.com';
const GEMINI_MODELS = (E.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map(s => s.trim()).filter(Boolean);
const UA = 'Mozilla/5.0 (compatible; TDArabiBot/2.0; +https://td-arabi.com)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const wj = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toLatinDigits = s => String(s || '').replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));

const SYSTEM = `أنت محرر أخبار تقنية عربي محترف في موقع "TD بالعربي".
مهمتك: قراءة مقال منشور واستخراج حقلين فقط.
1) analysis: قراءة تحريرية أصلية من 3 إلى 5 جمل (45 إلى 110 كلمة) بصوت المحرر، تشرح ما يعنيه الخبر للقارئ في مصر والمنطقة العربية: هل يخص جهازا أو خدمة أو سعرا في السوق المحلي، وما الذي يهم القارئ أن يعرفه قبل أن يقرر، ومقارنة سريعة بما ورد في المقال من بدائل.
قواعد صارمة للتحليل:
- ممنوع أي رقم أو سعر أو تاريخ أو اسم منتج غير موجود حرفيا في نص المقال.
- ممنوع تحويل العملات أو تقدير سعر بالجنيه أو ادعاء معرفة سعر أو موعد توفر في مصر.
- لو المقال لا يذكر سعرا فاكتب التحليل بدون أي رقم.
- لا تكرر نص المقال ولا تعيد صياغة فقرته الأولى، ولا تقدم رأيا في الشركات.
2) image_fit: اكتب "generic" لو صورة فوتوغرافية عامة من الفئة تناسب الخبر (هاتف على مكتب، خوادم، سيارة كهربائية، سماعات، لوحة مفاتيح)، و"none" لو الخبر عن منتج أو جهاز أو لعبة محددة بالاسم وصورة عامة ستضلل القارئ.
3) image_query: من كلمتين إلى أربع كلمات إنجليزية تصف المشهد العام المطلوب من مكتبة صور مجانية، بدون أسماء شركات أو موديلات (تُستخدم فقط لو image_fit=generic).
الرد JSON فقط: {"analysis":"","image_fit":"generic","image_query":""}`;

async function callGemini(model, user) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': E.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 2048 } }),
  });
  if (!r.ok) throw new Error('gemini ' + model + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const j = await r.json();
  const t = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!t) throw new Error('gemini empty');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return JSON.parse(t.slice(a, b + 1));
}

function analysisProblem(text, sourceText) {
  const t = String(text || '').trim();
  if (!t) return 'missing';
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 30) return 'too short (' + words + 'w)';
  if (words > 140) return 'too long (' + words + 'w)';
  if (/https?:|<|>/.test(t)) return 'markup or link';
  const src = toLatinDigits(sourceText);
  const nums = toLatinDigits(t).match(/\d+(?:[.,]\d+)?/g) || [];
  for (const n of nums) if (!src.includes(n)) return 'number not in source: ' + n;
  return '';
}

function imgSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch {}
  return null;
}
async function imgOk(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: BASE + '/' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok || !/^image\//i.test(r.headers.get('content-type') || '')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 5000) return null;
    const d = imgSize(buf);
    return d && d.w >= 560 ? d : null;
  } catch { return null; }
}

async function pexels(query) {
  if (!E.PEXELS_API_KEY || !query) return null;
  try {
    const r = await fetch('https://api.pexels.com/v1/search?per_page=5&orientation=landscape&query=' + encodeURIComponent(query), { headers: { Authorization: E.PEXELS_API_KEY }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const j = await r.json();
    for (const p of (j.photos || [])) { const u = p.src.large2x || p.src.original || p.src.large; if (await imgOk(u)) return u; }
  } catch {}
  return null;
}

async function main() {
  if (!E.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY missing');
  const index = rj(INDEX, []);
  const archive = rj(ARCHIVE, []);
  // every published article, newest first: the live index then the archive (whose pages are still live)
  const all = [...index, ...archive].filter(a => a && a.id && a.status === 'published');
  const needs = a => !String(a.analysis || '').trim() || !(['pexels', 'card'].includes(String(a.image_source || '')) || a.hero_card === true);
  const pending = all.filter(needs);
  const batch = pending.slice(0, LIMIT);
  const report = { at: new Date().toISOString(), limit: LIMIT, dry: DRY, pending_before: pending.length, done: [], skipped: [], failed: [] };
  console.log('pending before this round:', pending.length, 'processing:', batch.length);
  let n = 0;
  for (const a of batch) {
    n++;
    const tag = '#' + (a.no || '?') + ' ' + String(a.title || '').slice(0, 50);
    const bodyText = strip(a.body).slice(0, 6000);
    const sourceText = bodyText + ' ' + String(a.title || '') + ' ' + String(a.excerpt || '');
    const needsAnalysis = !String(a.analysis || '').trim();
    const ownImage = ['pexels', 'card'].includes(String(a.image_source || '')) || a.hero_card === true;
    if (!needsAnalysis && ownImage) { report.skipped.push(tag + ' (already done)'); continue; }
    let out = null;
    for (const model of GEMINI_MODELS) {
      try { out = await callGemini(model, `العنوان: ${a.title}\nالملخص: ${a.excerpt || ''}\nنص المقال:\n${bodyText}`); break; }
      catch (e) { console.log('  ' + model + ' failed:', String(e.message).slice(0, 120)); await sleep(2500); }
    }
    if (!out) { report.failed.push(tag + ' (AI failed)'); if (report.failed.length >= 3) { console.log('stopping: repeated AI failures (quota?)'); break; } await sleep(3000); continue; }
    const changes = [];
    if (needsAnalysis) {
      const p = analysisProblem(out.analysis, sourceText);
      if (p) { report.failed.push(tag + ' (analysis: ' + p + ')'); }
      else { a.analysis = String(out.analysis).replace(/\s+/g, ' ').trim(); changes.push('analysis'); }
    }
    if (!ownImage) {
      const generic = String(out.image_fit || '').toLowerCase() !== 'none';
      const url = generic ? await pexels(out.image_query) : null;
      if (url) { a.image = url; a.image_source = 'pexels'; delete a.hero_card; a.image_w = undefined; a.image_h = undefined; changes.push('pexels image'); }
      else { a.image = articleUrl(a) + 'og-v3.jpg'; a.image_source = 'card'; a.hero_card = true; a.image_w = undefined; a.image_h = undefined; changes.push('own card'); }
    }
    if (changes.length) {
      a.modified = new Date().toISOString();
      // the old card files were built from the source photo: drop them so the next build re-renders ours
      const dir = '.' + String(a.path || articleUrl(a).replace(BASE, ''));
      for (const f of ['og-v3.jpg', 'og-clean.jpg']) { const p = dir + f; try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {} }
      report.done.push(tag + ' -> ' + changes.join(', '));
      console.log(n + '/' + batch.length, 'updated', tag, changes.join(', '));
    } else {
      report.skipped.push(tag + ' (no change)');
    }
    await sleep(1200);
  }
  if (!DRY) {
    wj(INDEX, index);
    wj(ARCHIVE, archive);
    const hist = rj(REPORT, []); hist.unshift(report); wj(REPORT, hist.slice(0, 20));
  }
  console.log('SUMMARY pending_before=' + report.pending_before + ' done=' + report.done.length + ' skipped=' + report.skipped.length + ' failed=' + report.failed.length);
  for (const f of report.failed) console.log('  failed:', f);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
