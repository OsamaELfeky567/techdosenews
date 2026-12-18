/**
 * أرضية الجودة — اختبار يمنع أي وكيل أو إصلاح أو تجربة من تخفيضها.
 *
 * التشغيل: node --test tests/quality-floor.test.mjs
 *
 * هذا الملف لا يعدّل شيئًا ولا ينشر شيئًا. وظيفته الوحيدة أن يفشل بصوت عالٍ
 * إذا نزل رقم تحت الأرضية، أو إذا اختلفت قيمة في config/quality.json عن الكود.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');
const quality = JSON.parse(read('config/quality.json'));
const slots = JSON.parse(read('data/slots.json'));
const generate = read('scripts/generate.mjs');

/** قيمة الثابت الافتراضية داخل generate.mjs، أو null إن لم تُعرَّف. */
function defaultValue(name) {
  const m = new RegExp(`${name}\\s*=\\s*\\+\\(\\s*E\\.${name}\\s*\\|\\|\\s*([0-9.]+)\\s*\\)`).exec(generate);
  return m ? Number(m[1]) : null;
}

test('حد الكلمات لا ينزل تحت 650 أبدًا', () => {
  assert.ok(quality.article.min_words >= 650, `config/quality.json: min_words=${quality.article.min_words}`);
  const codeDefault = defaultValue('MIN_WORDS');
  assert.notEqual(codeDefault, null, 'لم أجد MIN_WORDS في generate.mjs — تغيّر شكل الكود، راجع الاختبار');
  assert.ok(codeDefault >= 650, `generate.mjs: MIN_WORDS=${codeDefault}`);
});

test('سقف الكلمات لا يقل عن الحد الأدنى', () => {
  assert.ok(quality.article.max_words >= quality.article.min_words);
  const ceiling = defaultValue('EXPAND_CEILING');
  if (ceiling !== null) assert.ok(ceiling >= quality.article.min_words, `generate.mjs: EXPAND_CEILING=${ceiling}`);
});

test('سطر المصدر إلزامي', () => {
  assert.equal(quality.required.source_line, true);
});

test('منع النسخ من المصدر مُفعّل', () => {
  assert.equal(quality.required.no_copy_from_source, true);
});

test('الطبقة التحريرية إلزامية', () => {
  assert.equal(quality.required.editorial_layer, true);
});

test('فحص الأرقام والكيانات مُفعّل', () => {
  assert.equal(quality.required.numeric_check, true);
});

test('لا سقف يومي — والقرار متسق في الملفين', () => {
  assert.equal(quality.volume.daily_cap, null, 'قرار المالك D-20261218-07: بلا سقف يومي');
  assert.equal('max_per_day' in slots, false, 'data/slots.json ما زال يحمل max_per_day');
});

test('النوافذ في config/schedule.json مطابقة لملف الفتحات', () => {
  const schedule = JSON.parse(read('config/schedule.json'));
  assert.deepEqual(schedule.article_slots_utc, slots.article_slots_utc);
});

test('الحد الأدنى لدرجة الجودة لا ينزل', () => {
  const score = defaultValue('MIN_SCORE');
  if (score !== null) assert.ok(score >= quality.article.min_quality_score, `generate.mjs: MIN_SCORE=${score} < ${quality.article.min_quality_score}`);
});
