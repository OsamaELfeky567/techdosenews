/**
 * Automated tests for the site search Arabic/English normalization in script.js.
 *
 * Run: node --test test/search-normalization.test.mjs
 *
 * Loads the live search block directly from script.js inside node:vm so the
 * real production implementation is tested without modifying script.js or
 * adding any external dependency.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadSearchHelpers() {
  const src = readFileSync(new URL('../script.js', import.meta.url), 'utf8');
  const startMarker = 'const SB_ALIASES = [';
  const endMarker = 'let searchTimer;';
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);

  assert.notEqual(start, -1, `Could not find "${startMarker}" in script.js`);
  assert.notEqual(end, -1, `Could not find "${endMarker}" after "${startMarker}" in script.js`);

  const snippet = `${src.slice(start, end)}\nglobalThis.__sb = { SB_ALIASES, SB_ALIAS_N, sbNorm, sbForms, sbLev, sbIndex, sbHas, sbScoreForm, sbFuzzy, sbSearch };`;
  const ctx = vm.createContext({});
  vm.runInContext(snippet, ctx, { filename: 'script.js#search' });
  return ctx.__sb;
}

const { SB_ALIASES, sbNorm, sbForms, sbSearch } = loadSearchHelpers();

const SAMPLE_ARTICLES = [
  { id: 1, title: 'إطلاق جتا 6 رسميًا', excerpt: 'تفاصيل الإعلان الجديد.', body: '', tags: ['ألعاب'] },
  { id: 2, title: 'أخبار GTA 6 الجديدة', excerpt: 'موعد الإطلاق المرتقب.', body: '', tags: ['GTA'] },
  { id: 3, title: 'سعر أيفون 17 في مصر', excerpt: 'قائمة الأسعار الرسمية.', body: '', tags: ['هواتف'] },
  { id: 4, title: 'مراجعة iphone17 الكاملة', excerpt: 'اختبار الكاميرا والبطارية.', body: '', tags: ['Apple'] },
  { id: 5, title: 'مقارنة مع بلاي ستيشن ٥', excerpt: 'الأداء والرسوميات.', body: '', tags: ['ألعاب'] },
  { id: 6, title: 'شركة OpenAI تطلق نموذجًا جديدًا', excerpt: 'تحديث مهم في الذكاء الاصطناعي.', body: '', tags: ['AI'] },
  { id: 7, title: 'تحديث إكس بوكس القادم', excerpt: 'تحسينات للنظام.', body: '', tags: ['Xbox'] },
  { id: 8, title: 'مقال عن main و detail في البرمجة', excerpt: 'شرح تقني مبسط.', body: '', tags: ['برمجة'] },
  { id: 9, title: 'أفضل لعبة سباق جديدة', excerpt: 'مراجعة شاملة للشركة المطورة.', body: '', tags: ['ألعاب'] },
];

test('sbNorm normalizes all alef/hamza variants (أ إ آ ٱ ا) to bare alef', () => {
  assert.equal(sbNorm('أحمد'), 'احمد');
  assert.equal(sbNorm('إبراهيم'), 'ابراهيم');
  assert.equal(sbNorm('آبل'), 'ابل');
  assert.equal(sbNorm('ٱلإنترنت'), 'الانترنت');
  assert.equal(sbNorm('أإآٱا'), 'ااااا');
});

test('sbNorm unifies words differing only in hamza form', () => {
  const expected = sbNorm('اخبار');
  assert.equal(sbNorm('أخبار'), expected);
  assert.equal(sbNorm('إخبار'), expected);
  assert.equal(sbNorm('آخبار'), expected);
});

test('sbNorm normalizes hamza on waw (ؤ) and yaa (ئ) and keeps standalone hamza (ء)', () => {
  assert.equal(sbNorm('مؤتمر'), 'موتمر');
  assert.equal(sbNorm('مسؤول'), 'مسوول');
  assert.equal(sbNorm('هيئة'), 'هييه');
  assert.equal(sbNorm('قراءة'), 'قراءه');
  assert.equal(sbNorm('ء'), 'ء');
});

test('sbNorm normalizes taa marbuta (ة) and haa (ه) identically', () => {
  assert.equal(sbNorm('لعبة'), sbNorm('لعبه'));
  assert.equal(sbNorm('شركة'), sbNorm('شركه'));
  assert.equal(sbNorm('مدرسة'), sbNorm('مدرسه'));
  assert.equal(sbNorm('تقنية'), 'تقنيه');
});

test('sbNorm normalizes alef maqsura (ى) to yaa (ي)', () => {
  assert.equal(sbNorm('على'), sbNorm('علي'));
  assert.equal(sbNorm('جي تي اى'), sbNorm('جي تي اي'));
  assert.equal(sbNorm('موسى'), 'موسي');
});

test('sbNorm removes Arabic diacritics (tashkeel and superscript alef)', () => {
  assert.equal(sbNorm('تِقْنِيَّةٌ'), 'تقنيه');
  assert.equal(sbNorm('ذَكَاءٌ اصْطِنَاعِيٌّ'), 'ذكاء اصطناعي');
  assert.equal(sbNorm('مُحَمَّدٌ'), 'محمد');
  assert.equal(sbNorm('هٰذا'), 'هذا');
  assert.equal(sbNorm('ا\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652'), 'ا');
});

test('sbNorm removes tatweel/kashida elongation characters', () => {
  assert.equal(sbNorm('سَامْـسُونْج'), 'سامسونج');
  assert.equal(sbNorm('تــك'), 'تك');
});

test('sbNorm converts Arabic-Indic digits (٠-٩) to Latin digits (0-9)', () => {
  assert.equal(sbNorm('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  assert.equal(sbNorm('بلايستيشن ٥'), 'بلايستيشن 5');
  assert.equal(sbNorm('جتا ٦'), 'جتا 6');
});

test('sbNorm converts Extended Arabic-Indic/Persian digits (۰-۹) to Latin digits (0-9)', () => {
  assert.equal(sbNorm('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(sbNorm('ايفون ۱۷'), 'ايفون 17');
});

test('sbNorm inserts spaces between adjacent digits and letters', () => {
  assert.equal(sbNorm('جتا٦'), 'جتا 6');
  assert.equal(sbNorm('gta6'), 'gta 6');
  assert.equal(sbNorm('ps5'), 'ps 5');
  assert.equal(sbNorm('ايفون17'), 'ايفون 17');
  assert.equal(sbNorm('S25Ultra'), 's 25 ultra');
});

test('sbNorm lowercases Latin text and strips punctuation', () => {
  assert.equal(sbNorm('OpenAI: ChatGPT-5!'), 'openai chatgpt 5');
  assert.equal(sbNorm('أهلاً، كيف حالك؟'), 'اهلا كيف حالك');
});

test('sbNorm trims leading/trailing whitespace and collapses internal whitespace', () => {
  assert.equal(sbNorm('   جتا   '), 'جتا');
  assert.equal(sbNorm('  \t  جتا\n\r٦  '), 'جتا 6');
  assert.equal(sbNorm('  أخبار    التقنية\tاليوم  '), 'اخبار التقنيه اليوم');
});

test('sbNorm handles empty, whitespace-only, null, and undefined inputs', () => {
  assert.equal(sbNorm(''), '');
  assert.equal(sbNorm('   \t\n  '), '');
  assert.equal(sbNorm(null), '');
  assert.equal(sbNorm(undefined), '');
});

test('sbNorm is idempotent across Arabic, English, and mixed queries', () => {
  const samples = [
    '',
    '  أَخْبَارُ جِتَا ٦!!  ',
    'PS5 / بلاي ستيشن ٥',
    'OpenAI — أوبن إيه آي',
    'شَرِكَةُ مَايْكْرُوسُوفتْ ٢٠٢٦',
  ];
  for (const sample of samples) {
    const once = sbNorm(sample);
    assert.equal(sbNorm(once), once, `Expected idempotence for ${JSON.stringify(sample)}`);
  }
});

test('sbSearch returns a shallow copy of the full list for empty or whitespace queries', () => {
  for (const q of ['', '   ', '\t\n', null, undefined]) {
    const result = sbSearch(SAMPLE_ARTICLES, q);
    assert.deepEqual(result, SAMPLE_ARTICLES);
    assert.notEqual(result, SAMPLE_ARTICLES);
  }
});

test('sbForms expands GTA Arabic/English aliases bidirectionally', () => {
  const fromArabic = sbForms(sbNorm('جتا'));
  assert.ok(fromArabic.includes('gta'));
  assert.ok(fromArabic.includes('جي تي ايه'));
  assert.ok(fromArabic.includes('جي تي اي'));

  const fromEnglish = sbForms(sbNorm('GTA'));
  assert.ok(fromEnglish.includes('جتا'));
  assert.ok(fromEnglish.includes('جي تي ايه'));
  assert.ok(fromEnglish.includes('جي تي اي'));

  const withDigits = sbForms(sbNorm('جتا ٦'));
  assert.ok(withDigits.includes('gta 6'));
});

test('sbForms expands additional Arabic/English brand aliases bidirectionally', () => {
  assert.ok(sbForms(sbNorm('ps5')).includes('بلايستيشن 5'));
  assert.ok(sbForms(sbNorm('بلاي ستيشن ٥')).includes('ps 5'));
  assert.ok(sbForms(sbNorm('بلاي ستيشن ٥')).includes('playstation 5'));

  assert.ok(sbForms(sbNorm('أوبن إيه آي')).includes('openai'));
  assert.ok(sbForms(sbNorm('OpenAI')).includes('اوبن ايه اي'));

  assert.ok(sbForms(sbNorm('ذكاء اصطناعي')).includes('ai'));
  assert.ok(sbForms(sbNorm('الذكاء الاصطناعي')).includes('ai'));

  assert.ok(sbForms(sbNorm('سامسونغ')).includes('samsung'));
  assert.ok(sbForms(sbNorm('غوغل')).includes('google'));
  assert.ok(sbForms(sbNorm('إنستغرام')).includes('instagram'));
  assert.ok(sbForms(sbNorm('تلجرام')).includes('telegram'));
});

const searchIds = (list, q) => Array.from(sbSearch(list, q), a => a.id);

test('sbSearch matches GTA articles for both جتا and GTA queries with or without digits', () => {
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'جتا'), [1, 2]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'GTA'), [1, 2]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'جتا ٦'), [1, 2]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'gta6'), [1, 2]);
});

test('sbSearch matches Arabic-Indic and Latin digits interchangeably', () => {
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'أيفون ١٧'), [3, 4]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'iphone 17'), [3, 4]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'PS5'), [5]);
});

test('sbSearch matches across hamza, taa marbuta/haa, and diacritics variations', () => {
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'إطلاق'), [1, 2]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'لُعْبَه'), [9]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'للشركه'), [9]);
});

test('sbSearch matches English/Arabic brand aliases and respects word boundaries for short ASCII terms', () => {
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'أوبن إيه آي'), [6]);
  assert.deepEqual(searchIds(SAMPLE_ARTICLES, 'xbox'), [7]);
  const aiIds = searchIds(SAMPLE_ARTICLES, 'ai');
  assert.ok(aiIds.includes(6), 'Expected AI query to match OpenAI / الذكاء الاصطناعي article');
  assert.ok(!aiIds.includes(8), 'Short ASCII term "ai" must not match inside "main" or "detail"');
});

test('sbSearch ranks title matches ahead of tag, excerpt, and body matches and keeps order on ties', () => {
  const articles = [
    { id: 'body', title: 'خبر عام', excerpt: '', body: 'ذكر جتا هنا', tags: [] },
    { id: 'excerpt', title: 'خبر تقني', excerpt: 'عن جتا 6', body: '', tags: [] },
    { id: 'tag', title: 'موضوع ألعاب', excerpt: '', body: '', tags: ['جتا'] },
    { id: 'title-1', title: 'أخبار جتا اليوم', excerpt: '', body: '', tags: [] },
    { id: 'title-start', title: 'جتا في الصدارة', excerpt: '', body: '', tags: [] },
  ];
  assert.deepEqual(
    searchIds(articles, 'جتا'),
    ['title-start', 'title-1', 'tag', 'excerpt', 'body'],
  );

  const tied = [
    { id: 'first', title: 'مراجعة جتا الجديدة', excerpt: '', body: '', tags: [] },
    { id: 'second', title: 'تحليل جتا القادم', excerpt: '', body: '', tags: [] },
  ];
  assert.deepEqual(searchIds(tied, 'جتا'), ['first', 'second']);
});

test('SB_ALIASES entries are all non-empty after normalization', () => {
  assert.ok(SB_ALIASES.length > 0);
  for (const group of SB_ALIASES) {
    assert.ok(group.length >= 2, `Alias group should contain at least 2 entries: ${JSON.stringify(group)}`);
    for (const term of group) {
      assert.ok(sbNorm(term).length > 0, `Alias term normalized to empty string: ${JSON.stringify(term)}`);
    }
  }
});

test('regression (#68 Bug 1): multi-token alias queries match across Arabic and English aliases', () => {
  const articles = [
    { id: 'both', title: 'لعبة جتا 6 على بلايستيشن 5', excerpt: '', body: '', tags: [] },
    { id: 'gta-only', title: 'إطلاق جتا 6 رسميًا', excerpt: '', body: '', tags: [] },
    { id: 'ps5-only', title: 'مقارنة مع بلاي ستيشن ٥', excerpt: '', body: '', tags: [] },
    { id: 'ps50', title: 'تحديث جتا 6 مع ps50', excerpt: '', body: '', tags: [] },
    { id: 'noise', title: 'تكنولوجيا جديدة تتيح أي شيء', excerpt: '', body: '', tags: [] },
  ];

  assert.deepEqual(searchIds(articles, 'gta ps5'), ['both']);
  assert.deepEqual(searchIds(articles, 'ps5 gta'), ['both']);
  assert.deepEqual(searchIds(articles, 'gta إطلاق'), ['gta-only']);
  assert.deepEqual(searchIds(articles, 'gta'), ['both', 'gta-only', 'ps50']);
});

test('regression (#68 Bug 1): alias chunk fallback matches across title and tags', () => {
  const articles = [
    { id: 'split', title: 'مراجعة بلايستيشن 5', excerpt: '', body: '', tags: ['GTA'] },
    { id: 'missing', title: 'مراجعة بلايستيشن 5', excerpt: '', body: '', tags: ['ألعاب'] },
  ];

  assert.deepEqual(searchIds(articles, 'gta ps5'), ['split']);
});

test('regression (#68 Bug 2): numeric tokens do not match longer numbers', () => {
  const articles = [
    { id: 'ps5', title: 'مراجعة PS5 Pro', excerpt: '', body: '', tags: [] },
    { id: 'ps50', title: 'ps50 chip', excerpt: '', body: '', tags: [] },
    { id: 'ps50-and-ps5', title: 'ps50 vs ps5', excerpt: '', body: '', tags: [] },
    { id: 'ar-ps50', title: 'مقارنة مع بلاي ستيشن 50', excerpt: '', body: '', tags: [] },
    { id: 'iphone17', title: 'مراجعة iphone17 الكاملة', excerpt: '', body: '', tags: [] },
    { id: 'iphone170', title: 'مراجعة iphone 170 الجديدة', excerpt: '', body: '', tags: [] },
    { id: 'gta6', title: 'إطلاق جتا 6', excerpt: '', body: '', tags: [] },
    { id: 'gta60', title: 'إطلاق جتا 60', excerpt: '', body: '', tags: [] },
    { id: 'iphone15', title: 'ايفون 15 الجديد', excerpt: '', body: '', tags: [] },
    { id: 'year', title: 'هواتف 2025 الجديدة', excerpt: '', body: '', tags: [] },
  ];

  assert.deepEqual(searchIds(articles, 'ps5'), ['ps5', 'ps50-and-ps5']);
  assert.deepEqual(searchIds(articles, 'iphone 17'), ['iphone17']);
  assert.deepEqual(searchIds(articles, 'iphone 7'), []);
  assert.deepEqual(searchIds(articles, 'جتا 6'), ['gta6']);
  assert.deepEqual(searchIds(articles, '5'), ['ps5', 'ps50-and-ps5']);
});
