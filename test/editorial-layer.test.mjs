// The editorial layer gate: what it accepts and what it must refuse (owner 18 Dec 2026).
import assert from 'node:assert';
import { layerProblem, factPresent, similarity, numbersIn } from '../scripts/lib/editorial-layer.mjs';

const fact = { name: 'رصد أسعار td-arabi (مصر)', url: 'https://td-arabi.com/prices/', value: 'من 8 إلى 17 ديسمبر: من 34990 إلى 34440 جنيهًا', as_of: '2026-12-17' };
const good = { text: 'بين 8 و17 ديسمبر تحرك سعر نسخة 8/256 جيجابايت من جالاكسي A57 5G عند أحد المتاجر المصرية من 34990 إلى 34440 جنيهًا. هذا أول تحرك فعلي على سعر الهاتف منذ بداية الرصد، لكنه لا يغيّر موقعه في فئة الثلاثينات. رأي الموقع: من ينتظر خصمًا كبيرًا سيضيع وقته، والفرصة الحقيقية في عروض النسخة الأقل سعرًا، وهي التي تستحق المتابعة قبل الشراء.', facts: [fact] };
const opts = { sourceText: 'جالاكسي A57 5G بذاكرة 8 و256 جيجابايت', articleLink: 'https://example.com/story' };

assert.equal(layerProblem(good, opts), '');
assert.match(layerProblem({ text: 'يساعد رصد الأسعار الحالي القارئ على معرفة الفئة السعرية للهاتف في السوق المصري، مما يسهل مقارنة التكاليف المتاحة عبر المتاجر المختلفة. تعكس هذه الأرقام تفاصيل واقعية تساعد المهتمين بشراء الهواتف على تقييم القيمة مقابل السعر، ويبقى القرار في النهاية مرتبطا باحتياج المشتري وميزانيته وما يفضله من مواصفات.', facts: [fact] }, opts), /filler/);
assert.match(layerProblem({ ...good, facts: [] }, opts), /no sourced added fact/);
assert.match(layerProblem({ ...good, text: good.text + ' وسعره الآن 40000 جنيهًا في كل المتاجر.' }, opts), /number not backed/);
assert.match(layerProblem({ text: good.text.replace(/34990 إلى 34440/g, 'أقل'), facts: [fact] }, opts), /does not carry/);
assert.match(layerProblem(good, { ...opts, others: [good.text] }), /too close/);
assert.ok(factPresent(good.text, fact));
assert.ok(similarity('a b c d e f', 'a b c d e f') === 1);
assert.deepEqual([...numbersIn('٣٤٩٩٠ و34,990')], ['34990']);
console.log('editorial-layer: 8 checks passed');
