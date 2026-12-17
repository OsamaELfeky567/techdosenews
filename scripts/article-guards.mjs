// Guards for generated article text, kept out of generate.mjs so each rule can be tested on its own.
//
// Owner rule (11 Dec 2026, extended 15 Dec 2026): a figure must be supported by the sources, and the
// wording must not turn one kind of fact into another. Three concrete failures seen in the Meta outage
// article (15 Dec 2026):
//   1. "ملايين" (millions) passed the number check because the Arabic magnitude was not in the number map.
//   2. A count of outage reports became "millions of accounts": a report count is not a user count.
//   3. A partial outage ("بعض الخدمات") became a complete one ("انقطاع كامل").

const MAGNITUDES = { 'مليون': 1e6, 'ملايين': 1e6, 'مليار': 1e9, 'مليارات': 1e9, 'تريليون': 1e12 };
const SMALL_AR = {
  'صفر': 0, 'واحد': 1, 'واحدة': 1, 'اثنان': 2, 'اثنين': 2, 'اثنتان': 2, 'اثنتين': 2, 'ثلاث': 3, 'ثلاثة': 3,
  'أربع': 4, 'أربعة': 4, 'خمس': 5, 'خمسة': 5, 'ست': 6, 'ستة': 6, 'سبع': 7, 'سبعة': 7, 'ثمان': 8, 'ثماني': 8,
  'ثمانية': 8, 'تسع': 9, 'تسعة': 9, 'عشر': 10, 'عشرة': 10, 'عشرون': 20, 'ثلاثون': 30, 'أربعون': 40,
  'خمسون': 50, 'ستون': 60, 'سبعون': 70, 'ثمانون': 80, 'تسعون': 90, 'مئة': 100, 'مائة': 100, 'مئتان': 200,
  'ألف': 1000, 'آلاف': 1000,
};
const EN_NUM = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000, million: 1e6, billion: 1e9,
};
export const AR_NUMBER_WORDS = { ...SMALL_AR, ...MAGNITUDES };

const toLatin = (t) => String(t || '').replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));

// Every figure a sentence states: digits, Arabic number words (including magnitudes) and English words.
export function numbersIn(text) {
  const t = toLatin(text);
  const out = new Set();
  for (const m of t.match(/\d+(?:[.,٬]\d{3})*/g) || []) out.add(Number(m.replace(/[.,٬]/g, '')));
  for (const w of t.split(/[^\u0621-\u064Aa-zA-Z]+/)) {
    if (w in AR_NUMBER_WORDS) out.add(AR_NUMBER_WORDS[w]);
    const en = EN_NUM[w.toLowerCase()];
    if (en !== undefined) out.add(en);
  }
  out.delete(0);
  return out;
}

// Figures with the text around them, so a rule can ask what a number was counting.
// "٣٢ ألف" and "32 ألف" both yield 32000 (and 32), because Arabic writes counts that way.
export function figuresWithContext(text) {
  const t = toLatin(text);
  const out = [];
  const re = /(\d+(?:[.,٬]\d{3})*)\s*(ألف|آلاف|مليون|ملايين|مليار|مليارات)?/g;
  let m;
  while ((m = re.exec(t))) {
    const base = Number(m[1].replace(/[.,٬]/g, ''));
    const mult = m[2] ? (MAGNITUDES[m[2]] || 1000) : 1;
    const window = t.slice(Math.max(0, m.index - 90), m.index + m[0].length + 90);
    out.push({ value: base * mult, window });
    if (mult !== 1) out.push({ value: base, window });
  }
  for (const w of t.split(/[^\u0621-\u064Aa-zA-Z]+/)) {
    if (!(w in AR_NUMBER_WORDS)) continue;
    const idx = t.indexOf(w);
    out.push({ value: AR_NUMBER_WORDS[w], window: t.slice(Math.max(0, idx - 90), idx + w.length + 90) });
  }
  return out;
}

const REPORT_WORDS = /(بلاغ|بلاغات|إبلاغ|شكوى|شكاوى|تقرير|تقارير|إشارات)/;
const PEOPLE_WORDS = /(مستخدم|مستخدمين|مستخدمون|حساب|حسابات|مشترك|مشتركين|مشتركين|شخص|أشخاص|فرد|أفراد)/;

// True when the sentence turns a count of reports/complaints into a count of people or accounts.
export function reportToPeopleMisread(sentence, sourceTexts) {
  if (REPORT_WORDS.test(sentence)) return false; // the sentence itself names the reports
  if (!PEOPLE_WORDS.test(sentence)) return false;
  const nums = [...numbersIn(sentence)];
  if (!nums.length) return false;
  const figures = (sourceTexts || []).flatMap((t) => figuresWithContext(t));
  for (const v of nums) {
    for (const f of figures) {
      if (f.value !== v) continue;
      if (REPORT_WORDS.test(f.window) && !PEOPLE_WORDS.test(f.window)) return true;
    }
  }
  return false;
}

const TOTAL_WORDS = /(كامل|كاملة|بالكامل|تام|تامة|شامل|شاملة|كليا|كليًا|تماما|تمامًا)/;
const OUTAGE_WORDS = /(انقطاع|تعطل|توقف|عطل|تعطلت|توقفت|انقطع|انقطعت)/;
const RECOVERY_WORDS = /(استعادة|عودة|عادت|رجعت|استعادت|عاد|رجوع)/;
const PARTIAL_IN_SOURCE = /(\bبعض\b|بعض الخدمات|بعض المستخدمين|بعض الأشخاص|بعض الناس|بعض المناطق|بعض الدول|جزئي|جزئية|محدود)/;

// True when the sentence calls an outage complete without a source saying so.
// A total claim needs positive support: a source that says the outage was complete. A source that
// describes a partial outage, or says nothing about the scale, does not support it.
const TOTAL_IN_SOURCE = /(انقطاع|انقطع|انقطعت|تعطل|تعطلت|توقف|توقفت|عطل)[^.؟!\n]{0,40}(كامل|كاملة|بالكامل|تام|تامة|شامل|شاملة|كليا|كليًا)/;
export function totalOutageOverclaim(sentence, sourceTexts) {
  if (!OUTAGE_WORDS.test(sentence) || !TOTAL_WORDS.test(sentence)) return false;
  if (RECOVERY_WORDS.test(sentence)) return false; // "استعادة كاملة" is about the recovery, not the outage
  return !TOTAL_IN_SOURCE.test((sourceTexts || []).join('\n'));
}

// One verdict per sentence, so generate.mjs can drop the sentence and record why.
export function sentenceVerdict(sentence, sourceTexts) {
  if (reportToPeopleMisread(sentence, sourceTexts)) return 'report-count-as-people';
  if (totalOutageOverclaim(sentence, sourceTexts)) return 'partial-outage-as-total';
  return '';
}

// ---- the check the publishing pipeline runs, exported so the real path can be tested ----------
const bodyTextOf = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// One text block per source, so "twice in the same article" never counts as corroboration.
export function sourceTexts(c) {
  const chunks = String((c && c.fullText) || '').split(/\n\n--- مصدر إضافي:/).map((x) => x.trim()).filter(Boolean);
  return [String((c && c.title) || '') + ' ' + (chunks[0] || ''), ...chunks.slice(1)];
}

// Drop every sentence whose figures are not corroborated by two sources, plus the wording rules above.
export function bodyFactCheck(body, c) {
  const texts = sourceTexts(c);
  const sets = texts.map((t) => numbersIn(t));
  // The two-source rule stays for news. A question-desk candidate carries a compiled record instead:
  // its digest already aggregates the Egyptian price readings from several stores plus the official spec
  // page, so a number has to appear in that record once, not in two separate news articles (17 Dec 2026).
  const needSources = c && c.singleSourceOk ? 1 : 2;
  const corroborated = (v) => sets.filter((set) => set.has(v)).length >= needSources;
  const dropped = [];
  const keep = (text) => String(text).split(/(?<=[.؟!])\s+/).filter((sent) => {
    const bad = [...numbersIn(sent)].filter((v) => !corroborated(v));
    if (bad.length) { dropped.push(bad.join('+')); return false; }
    const why = sentenceVerdict(sent, texts);
    if (why) { dropped.push(why); return false; }
    return true;
  }).join(' ');
  const html = String(body || '');
  const cleaned = html.replace(/(>)([^<]+)(<)/g, (m, a, txt, b) => a + keep(txt) + b);
  const left = numbersIn(bodyTextOf(cleaned)).size;
  return { cleaned, dropped, sources: sets.length, numbers: left };
}

// Structural quality control for a finished body. The live site showed blank bullets where the
// generator emitted <li></li> for bullets whose text was dropped, so this blocks a body that would
// render an empty list item, paragraph, heading, a heading with no text under it, or duplicated
// paragraphs. It never rewrites content: it reports, and the caller drops that one candidate.
// An orphan heading (a heading with nothing between it and the next heading, or nothing after it) is a
// layout defect, not a content defect: removing the heading keeps every sentence and fixes the page. The
// expansion rounds produced one on the first question articles and it cost the whole candidate (17 Dec 2026).
export function dropOrphanHeadings(body) {
  const html = String(body || '');
  const text = (x) => String(x).replace(/<[^>]+>|&nbsp;|&#160;/g, '').replace(/\s+/g, ' ').trim();
  const heads = [...html.matchAll(/<h([234])[^>]*>((?:(?!<\/h\1>).)*?)<\/h\1>/gs)].map((m) => ({ at: m.index, end: m.index + m[0].length, t: text(m[2]) }));
  let out = html, removed = 0;
  for (let i = heads.length - 1; i >= 0; i--) {
    const h = heads[i];
    const next = heads[i + 1];
    const between = next ? text(out.slice(h.end, next.at)) : text(out.slice(h.end));
    if (between.length <= h.t.length) { out = out.slice(0, h.at) + out.slice(h.end); removed++; }
  }
  return { body: out, removed };
}

export function structureProblems(body) {
  const html = String(body || '');
  const problems = [];
  const text = (x) => String(x).replace(/<[^>]+>|&nbsp;|&#160;/g, '').replace(/\s+/g, ' ').trim();
  for (const tag of ['li', 'p', 'h2', 'h3', 'h4']) {
    const re = new RegExp(`<${tag}[^>]*>((?:(?!</${tag}>).)*?)</${tag}>`, 'gs');
    let m; let empties = 0;
    while ((m = re.exec(html))) { if (!text(m[1])) empties++; }
    if (empties) problems.push(`${empties} empty <${tag}>`);
  }
  // a heading immediately followed by another heading has no text under it
  const heads = [...html.matchAll(/<h[234][^>]*>((?:(?!<\/h[234]>).)*?)<\/h[234]>/gs)].map(m => ({ at: m.index, t: text(m[1]) }));
  const orphan = heads.filter((h, i) => {
    const next = heads[i + 1];
    if (!next) return false;
    const between = text(html.slice(h.at, next.at));
    return between.length <= h.t.length; // nothing between this heading and the next
  });
  if (orphan.length) problems.push(`${orphan.length} heading(s) with no text under them`);
  // duplicated paragraphs (same sentence repeated verbatim)
  const paras = [...html.matchAll(/<p[^>]*>((?:(?!<\/p>).)*?)<\/p>/gs)].map(m => text(m[1])).filter(x => x.length > 60);
  const seen = new Set(); let dup = 0;
  for (const p of paras) { const k = p.slice(0, 80); if (seen.has(k)) dup++; else seen.add(k); }
  if (dup) problems.push(`${dup} duplicated paragraph(s)`);
  if (!/<p[^>]*>[^<]{40,}/.test(html)) problems.push('no readable paragraph');
  return problems;
}
