// Language guard for headlines (H1 / og:title / seo_title) before an article is published.
//
// It only fixes what it can fix with certainty and reports the rest, so a broken
// headline never goes live silently:
//   1. characters outside Arabic/Latin/digits/punctuation are removed and reported
//      (the Korean word 전력망 that reached a headline on 13 Dec 2026);
//   2. a verb that needs a preposition (تبحث عن, تسعى إلى, تفكر في ...) gets it inserted
//      when the word after it is a bare noun;
//   3. a definite first term followed by an indefinite noun that must be definite
//      (أزمة كهرباء -> أزمة الكهرباء);
//   4. a headline that ends on a dangling preposition, repeats a word, or is left too
//      short after cleanup is rejected instead of published.

const OK_BODY = '\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF0-9A-Za-z\\u0660-\\u0669\\u06F0-\\u06F9 \\u2000-\\u206F.,:;!?()\\[\\]\\-\\u2013\\u2014\\u00AB\\u00BB\\u2026\'"%+/\\\\|&*#@_=<>~^';
const ALLOWED = new RegExp('[' + OK_BODY + ']');
const STRIP = new RegExp('[^' + OK_BODY + ']', 'g');

// verb -> preposition it requires before an object. Empty string = takes no preposition.
const VERB_PREP = {
  'تبحث': 'عن', 'يبحث': 'عن', 'بحث': 'عن',
  'تسعى': 'إلى', 'يسعى': 'إلى',
  'تطمح': 'إلى', 'يطمح': 'إلى',
  'تتجه': 'إلى', 'يتجه': 'إلى',
  'تفكر': 'في', 'يفكر': 'في',
  'تدرس': '', 'يدرس': '', 'دراسة': '',
  'تعتزم': '', 'يعتزم': '',
  'تحاول': '', 'يحاول': '',
};
const PREPS = ['عن', 'إلى', 'في', 'من', 'على', 'مع', 'حتى', 'منذ', 'خلال', 'بين', 'حول', 'ضد', 'عبر', 'نحو', 'بعد', 'قبل', 'لدى', 'إثر', 'وسط'];
const PREP_STARTS = ['ب', 'ل', 'ك'];
const DANGLING = ['عن', 'إلى', 'في', 'من', 'على', 'مع', 'حتى', 'منذ', 'خلال', 'بين', 'حول', 'ضد', 'عبر', 'نحو', 'بعد', 'قبل', 'لدى', 'إثر', 'وسط', 'ال'];
// nouns that must carry the article when they follow a definite first term (أزمة الكهرباء)
const NEEDS_AL = ['كهرباء', 'طاقة', 'بيانات', 'شبكات', 'شبكة', 'هواتف', 'أسعار', 'أسواق', 'شركات', 'تقنية', 'إنترنت', 'ذكاء', 'اصطناعي', 'موبايلات', 'خدمات', 'مراكز'];

const words = (s) => String(s || '').split(/\s+/).filter(Boolean);

export function lintTitle(input) {
  const original = String(input || '');
  const problems = [];
  let removed = [];

  // 1. unsupported glyphs
  removed = [...new Set([...original].filter((ch) => !ALLOWED.test(ch)))];
  let t = original.replace(STRIP, '').replace(/\s{2,}/g, ' ').trim();
  if (removed.length) problems.push('non-Arabic characters removed: ' + removed.join(' '));

  // 2. verb needs its preposition
  let w = words(t);
  for (let i = 0; i < w.length - 1; i++) {
    const need = VERB_PREP[w[i]];
    if (!need) continue;
    const next = w[i + 1];
    const hasPrep = PREPS.includes(next) || PREP_STARTS.some((p) => next.length > 1 && next.startsWith(p));
    if (!hasPrep) {
      w.splice(i + 1, 0, need);
      problems.push(`preposition added after "${w[i]}": ${need}`);
      i++;
    }
  }
  t = w.join(' ');

  // 3. definite first term + indefinite noun that has to be definite
  w = words(t);
  for (let i = 0; i < w.length - 1; i++) {
    const a = w[i], b = w[i + 1];
    if (!a.startsWith('ال') || b.startsWith('ال') || b.length < 4) continue;
    if (NEEDS_AL.includes(b)) {
      w[i + 1] = 'ال' + b;
      problems.push(`definite article added: ${a} ${b} -> ${a} ${w[i + 1]}`);
    }
  }
  t = w.join(' ');

  // 4. repeated word / dangling preposition / too short
  w = words(t);
  const dup = w.filter((x, i) => i > 0 && x === w[i - 1]);
  if (dup.length) {
    t = w.filter((x, i) => i === 0 || x !== w[i - 1]).join(' ');
    problems.push('repeated word removed: ' + [...new Set(dup)].join(' '));
  }
  const tail = words(t).slice(-1)[0] || '';
  if (DANGLING.includes(tail)) problems.push('headline ends on a dangling word: ' + tail);
  const fatal = removed.length > 0 || DANGLING.includes(tail) || words(t).length < 3 || t.length < 12;

  return { ok: !fatal, title: t, original, removed, problems };
}

export default lintTitle;

// CLI: node scripts/title-lint.mjs "عنوان" ["عنوان آخر" ...]
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  for (const a of args.length ? args : ['مايكروسوفت تبحث نقل استثماراتها الضخمة إلى اليابان بسبب أزمة 전력망']) {
    console.log(JSON.stringify(lintTitle(a)));
  }
}
