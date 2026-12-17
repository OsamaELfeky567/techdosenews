// Content quality rules from the owner's audit of 18 Dec 2026 (items 3, 5, 14 and the P2 notes).
// Three jobs: strip the generic filler that made articles look machine-written in bulk, refuse a body
// that is mostly filler, and refuse numbers written as words where a figure is required.
// Every rule is testable on its own (test/content-quality.test.mjs) and the generator runs the same code.

const norm = (s) => String(s ?? '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();

// Headings that carried no information about the subject: they described the report, not the product.
// Whole sections under them are removed (heading + its paragraphs until the next heading).
export const FILLER_HEADINGS = [
  'تفاصيل اضافيه حول اداء الجهاز', 'تنوع خيارات الذاكره والتخزين', 'التكامل بين العتاد والبرمجيات',
  'بيانات الرصد وتفاصيل المتاجر', 'خطوات الشراء والتاكد من الاسعار', 'التفاصيل الفنيه لمراجعه الشركه المصنعه',
  'القدرات التقنيه والبطاريه ونظام التشغيل', 'تفاصيل اضافيه', 'نظره عامه', 'خاتمه',
];
// Sentences built from these say nothing; a body made mostly of them is filler.
export const FILLER_PHRASES = [
  'بدقه تامه', 'بدقه متناهيه', 'بدقه عاليه', 'بدقه كامله', 'بشكل عام', 'علي صعيد اخر', 'من ناحيه اخري',
  'مما يتيح للمشتري', 'لتقديم صوره واضحه', 'دون الحاجه لافتراض', 'قبل اتخاذ قرار الشراء النهائي',
  'تجربه استخدام سلسه', 'تجربه استخدام متطوره', 'تجربه استخدام استثنائيه', 'يعزز من كفاءه', 'يسهم في تعزيز',
  'يلعب دورا', 'لا شك ان', 'يجدر بالذكر', 'تجدر الاشاره', 'في ظل التطورات المتلاحقه', 'يعد هذا', 'تعد هذه',
  'يمثل هذا', 'يعكس هذا', 'تساعد هذه المعطيات', 'يساعد هذا التقرير', 'يوفر هذا العرض',
];

const sentences = (html) => String(html || '')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ')
  .split(/(?<=[.!؟])\s+/)
  .map((s) => s.trim())
  .filter(Boolean);

export function fillerSentenceRatio(html) {
  const list = sentences(html);
  if (!list.length) return 0;
  const hit = list.filter((s) => {
    const n = norm(s);
    return FILLER_PHRASES.some((p) => n.includes(p));
  }).length;
  return hit / list.length;
}

/** Removes the filler sections (heading + its paragraphs) and the filler sentences. */
export function stripFiller(html) {
  let out = String(html || '');
  let removedSections = 0;
  // section removal: <h2>heading</h2> ... until the next <h2>
  out = out.replace(/<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2[^>]*>|$)/gi, (m, head, rest) => {
    const h = norm(String(head).replace(/<[^>]+>/g, ''));
    if (FILLER_HEADINGS.some((f) => h.includes(f))) { removedSections++; return ''; }
    return m;
  });
  let removedSentences = 0;
  out = out.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (m, inner) => {
    const parts = String(inner).split(/(?<=[.!؟])\s+/);
    const kept = parts.filter((s) => {
      const n = norm(s);
      const bad = FILLER_PHRASES.some((p) => n.includes(p));
      if (bad) removedSentences++;
      return !bad;
    });
    const text = kept.join(' ').trim();
    return text ? `<p>${text}</p>` : '';
  });
  return { html: out.replace(/(<p><\/p>)+/g, ''), removedSections, removedSentences };
}

// Numbers must be digits. A date or a percentage written in Arabic words is a defect, not a style.
const AR_NUM_WORDS = ['الاول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر',
  'الحادي عشر', 'الثاني عشر', 'الثالث عشر', 'الرابع عشر', 'الخامس عشر', 'السادس عشر', 'السابع عشر', 'الثامن عشر',
  'التاسع عشر', 'العشرين', 'الحادي والعشرين', 'الثلاثين', 'الاربعين', 'الخمسين', 'الستين', 'السبعين', 'الثمانين', 'التسعين',
  'واحد', 'اثنين', 'ثلاثه', 'اربعه', 'خمسه', 'سته', 'سبعه', 'ثمانيه', 'تسعه', 'عشره', 'عشرون', 'ثلاثون', 'اربعون',
  'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون', 'مئه', 'الف', 'مليون', 'مليار'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
const PCT = ['بالمئه', 'في المئه', 'النسبه المئويه', 'بالمائه'];

/** Sentences that carry a date/percentage in words instead of digits. */
export function wordedNumberProblems(html) {
  const bad = [];
  for (const s of sentences(html)) {
    const n = norm(s);
    const hasDigit = /\d/.test(s);
    if (hasDigit) continue;
    const dateCtx = MONTHS.some((m) => n.includes(m)) || n.includes('من الشهر') || n.includes('الشهر القادم');
    const pctCtx = PCT.some((p) => n.includes(p));
    if (!dateCtx && !pctCtx) continue;
    const word = AR_NUM_WORDS.find((w) => new RegExp('(^|\\s)' + w + '(\\s|$)').test(n));
    if (word) bad.push({ sentence: s.slice(0, 120), word });
  }
  return bad;
}

// A summary that says "يتراوح السعر بين أسعار محددة" is worse than no summary: require a figure or a
// named thing. Latin product names and company names count as specific; "شركة كبرى" does not.
const VAGUE_ENTITY = /شركه كبرى|شركه عالميه|منصه شهيره|احد الشركات|احدي الشركات|مصادر مطلعه|تقارير حديثه/;
export function summaryProblem(excerpt, tags = []) {
  const t = String(excerpt || '').trim();
  if (!t) return 'missing summary';
  if (VAGUE_ENTITY.test(t)) return 'summary names no entity';
  const namesIt = (Array.isArray(tags) ? tags : []).some((tag) => {
    const w = String(tag || '').trim();
    return w.length > 3 && t.includes(w);
  });
  const specific = /[\d٠-٩]/.test(t) || /[A-Za-z][A-Za-z0-9.-]{2,}/.test(t) || namesIt;
  if (!specific) return 'summary has no figure or named entity';
  return '';
}

/** Full body judgement: returns '' when the body may publish, else the reason. */
export function bodyProblem(html, opts = {}) {
  const text = String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const words = text.split(/\s+/).filter(Boolean).length;
  if (opts.minWords && words < opts.minWords) return `too short (${words}w)`;
  const ratio = fillerSentenceRatio(html);
  if (ratio > (opts.maxFiller ?? 0.34)) return `mostly filler (${Math.round(ratio * 100)}%)`;
  const wn = wordedNumberProblems(html);
  if (wn.length) return `number written in words: "${wn[0].word}"`;
  return '';
}
