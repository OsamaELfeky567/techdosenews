// The editorial layer (owner decision 18 Dec 2026): every article carries ONE concrete thing the source
// story does not contain - a local price from our own price desk, a comparison with the previous model,
// a confirmed availability date, a dated market figure - plus a short editorial opinion in the site's
// voice. Written for that article, never a template, never reused wording. Every added fact carries its
// source. An article whose layer cannot be built is not published: a missing article beats a templated one.
//
// This module is the single judge used by both paths (scripts/generate.mjs for new articles and
// scripts/editorial-backfill.mjs for the archive), so a layer that passes here is the same layer the
// publisher would accept.

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const toLatinDigits = (s) => String(s ?? '')
  .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
  .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)));

const norm = (s) => toLatinDigits(String(s ?? ''))
  .replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[إأآا]/g, 'ا')
  .replace(/ى/g, 'ي')
  .replace(/ة/g, 'ه')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .toLowerCase();

export const wordsOf = (s) => String(s ?? '').split(/\s+/).filter(Boolean);

// Numbers as comparable tokens: thousands separators and decimal marks are folded away.
export function numbersIn(s) {
  const t = toLatinDigits(s).replace(/[٬,]/g, '');
  const out = new Set();
  for (const m of t.match(/\d+(?:\.\d+)?/g) || []) out.add(String(Number(m)));
  return out;
}

// Filler that made the old block worthless: it describes the report instead of the subject.
// A layer that opens this way is the template we are replacing, whatever else it says.
const FILLER_OPENERS = [
  'تسلط هذه', 'تسلط الضوء', 'يسلط هذا', 'يسلط الضوء', 'يعكس هذا', 'يعكس ذلك', 'يمثل هذا', 'تمثل هذه',
  'يساعد هذا', 'تساعد هذه', 'يساعد رصد', 'يساهم هذا', 'تساهم هذه', 'يوفر هذا', 'توفر هذه',
  'يعد هذا', 'تعد هذه', 'من المهم أن', 'من المفيد أن', 'يجدر بالذكر', 'تجدر الإشارة',
  'لا شك أن', 'في ظل', 'على صعيد آخر', 'في الختام', 'يمكن القول',
];
const FILLER_ANYWHERE = [
  'مما يسهل', 'مما يساعد', 'مما يتطلب', 'وهو ما يتطلب', 'دون الحاجة لافتراض',
  'بناء على المعطيات المتاحة', 'قبل إتمام عملية الشراء', 'تكوين صورة واضحة',
];

function startsWithFiller(text) {
  const head = norm(text).slice(0, 80);
  return FILLER_OPENERS.find((f) => head.startsWith(norm(f)));
}
function hasFiller(text) {
  const n = norm(text);
  return FILLER_ANYWHERE.find((f) => n.includes(norm(f)));
}

// 5-word shingles, used to catch a layer that is a light rewrite of another one.
export function shingles(text, n = 5) {
  const w = norm(text).split(' ').filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(' '));
  return set;
}
export function similarity(a, b) {
  const A = shingles(a), B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

// A declared fact is "present" when the layer actually carries its substance: at least one number it
// states, or (for a fact with no number) a distinctive word from it.
export function factPresent(text, fact) {
  const t = norm(text);
  const want = [...numbersIn(fact && fact.value)];
  if (want.length) {
    const have = numbersIn(text);
    // The fact's headline number has to be there, and at least half of its numbers with it: quoting "8"
    // out of a price move is not carrying the fact.
    const biggest = want.reduce((a, b) => (Number(b) > Number(a) ? b : a));
    if (!have.has(biggest)) return false;
    return want.filter((n) => have.has(n)).length >= Math.ceil(want.length / 2);
  }
  const w = norm(fact && fact.value).split(' ').filter((x) => x.length > 3);
  return w.some((x) => t.includes(x));
}

const isHttp = (u) => /^https?:\/\/[^\s]+$/i.test(String(u || '').trim());
const hostOf = (u) => { try { return new URL(String(u)).host.replace(/^www\./, ''); } catch { return ''; } };

/**
 * Judge one layer.
 * @param {{text:string, facts?:Array<{name?:string,url?:string,value?:string,as_of?:string}>}} layer
 * @param {{sourceText?:string, articleLink?:string, others?:string[], minWords?:number, maxWords?:number}} opts
 * @returns {string} '' when the layer is publishable, otherwise the reason it is not.
 */
export function layerProblem(layer, opts = {}) {
  const text = String((layer && layer.text) || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'missing';
  const minWords = opts.minWords ?? 45;
  const maxWords = opts.maxWords ?? 140;
  const words = wordsOf(text).length;
  if (words < minWords) return `too short (${words}w)`;
  if (words > maxWords) return `too long (${words}w)`;
  if (/<|>|https?:\/\//i.test(text)) return 'markup or link in the text';
  const filler = startsWithFiller(text) || hasFiller(text);
  if (filler) return `filler phrasing: ${filler}`;

  const facts = (Array.isArray(layer.facts) ? layer.facts : []).filter((f) => f && f.name && isHttp(f.url));
  if (!facts.length) return 'no sourced added fact';
  const own = new Set([hostOf(opts.articleLink)].filter(Boolean));
  const independent = facts.filter((f) => !own.has(hostOf(f.url)) || hostOf(f.url) === 'td-arabi.com');
  if (!independent.length) return 'every fact points back at the article source';
  if (!facts.some((f) => factPresent(text, f))) return 'the text does not carry any declared fact';

  // Numbers: allowed only when the article already states them or a declared fact states them.
  const allowed = numbersIn([opts.sourceText || '', ...facts.map((f) => f.value), ...facts.map((f) => f.as_of)].join(' '));
  for (const n of numbersIn(text)) if (!allowed.has(n)) return `number not backed by a source: ${n}`;

  for (const other of (opts.others || [])) {
    if (!other) continue;
    const sim = similarity(text, other);
    if (sim >= 0.3) return `too close to another layer (${sim.toFixed(2)})`;
  }
  return '';
}

/** Short label for what the layer adds, shown in reports. */
export function factKindOf(facts = []) {
  const h = facts.map((f) => hostOf(f.url)).join(' ');
  if (/td-arabi\.com/.test(h)) return 'بيانات الموقع';
  if (/openrouter|artificialanalysis/.test(h)) return 'أسعار النماذج';
  if (/yahoo|finance/.test(h)) return 'بيانات السوق';
  return 'مصدر خارجي';
}
