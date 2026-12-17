import assert from 'node:assert';
import { stripFiller, fillerSentenceRatio, wordedNumberProblems, summaryProblem, bodyProblem } from '../scripts/lib/content-quality.mjs';

const fillerBody = `<p>يأتي الهاتف بمعالج قوي.</p><h2>تنوع خيارات الذاكرة والتخزين</h2><p>يوفر الجهاز مرونة كبيرة للمستخدمين بدقة تامة.</p><h2>أسعار الهاتف</h2><p>يبدأ من 30239 جنيه.</p>`;
const clean = stripFiller(fillerBody);
assert.equal(clean.removedSections, 1);
assert.ok(!clean.html.includes('تنوع خيارات الذاكرة'));
assert.ok(clean.html.includes('أسعار الهاتف'));
assert.ok(clean.html.includes('30239'));

assert.ok(fillerSentenceRatio('<p>بدقة تامة. بشكل عام. يبدأ من 30239 جنيه.</p>') > 0.5);
assert.equal(wordedNumberProblems('<p>ينتهي العرض في الثالث عشر من ديسمبر.</p>').length, 1);
assert.equal(wordedNumberProblems('<p>ينتهي العرض في 13 ديسمبر.</p>').length, 0);
assert.match(summaryProblem('يتراوح السعر بين أسعار محددة وفق بيانات الرصد.'), /no figure/);
assert.equal(summaryProblem('يبدأ سعر جالاكسي A57 5G من 30239 جنيه في مصر.'), '');
assert.match(bodyProblem('<p>بدقة تامة. بشكل عام. مما يتيح للمشتري.</p>', { minWords: 3 }), /mostly filler/);
console.log('content-quality: checks passed');
