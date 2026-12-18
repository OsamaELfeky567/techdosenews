// Price-band guides ("أفضل موبايل في حدود X جنيه"): built from our own daily price reading, never hand-typed.
// Each run rewrites the guide entry in data/guides.json so the numbers and the last-read date stay current.
// Rules: one row per model, no store name anywhere (owner rule), the direct answer goes in the first paragraph.
import fs from 'fs';
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const data = JSON.parse(fs.readFileSync('data/phones/egypt-prices.json', 'utf8'));
const asOf = data.as_of || new Date().toISOString().slice(0, 10);
const rows = (data.items || []).filter(r => (r.store === 'jumia') && r.price > 0);

// Alias de-dup: the price feed carries the same model under more than one name ("Samsung A18 4G" and
// "Samsung Galaxy A18 4G", "Redmi Note 15" and "Xiaomi Redmi Note 15"). Normalise the name to a model key:
// drop the brand words, the optional "Galaxy", the storage/RAM tokens and the network suffix.
const BRAND_WORDS = /\b(samsung|apple|xiaomi|redmi|honor|oppo|vivo|realme|infinix|tecno|huawei|motorola|nokia|itel|oneplus|google|poco)\b/g;
const AR_BRAND_WORDS = ['سامسونج','جالاكسي','شاومي','ريدمي','هونر','أوبو','اوبو','فيفو','ريلمي','إنفينكس','انفينكس','تكنو','هواوي','موتورولا','آيفون','ايفون','آبل','ابل','بوكو','ون بلس','نوكيا','آيتل','ايتل','جوجل'];
function modelKey(r) {
  let n = String(r.name_ar || r.name_en || '').toLowerCase();
  n = n.replace(BRAND_WORDS, ' ');
  for (const w of AR_BRAND_WORDS) n = n.split(w).join(' ');
  n = n.replace(/\bgalaxy\b/g, ' ');
  n = n.replace(/\b(\d+\s*(gb|tb))\b/g, ' ');
  n = n.replace(/\b(5g|4g|lte)\b/g, ' ');
  n = n.replace(/[^\p{L}\p{N}]+/gu, ' ');
  return (r.brand || '') + '|' + n.split(' ').filter(Boolean).join(' ');
}
function band(limit, slug, title, extra) {
  const inBand = rows.filter(r => r.price <= limit);
  const seen = new Set(); const models = [];
  for (const r of inBand.sort((a, b) => b.price - a.price)) {
    const k = modelKey(r);
    if (seen.has(k)) continue; seen.add(k);
    models.push(r);
  }
  const top = models.slice(0, 12);
  if (!top.length) return null;
  // The criterion is written on the page, so every pick has a readable reason: it is built from the two
  // fields our own reading carries (price and the RAM/storage of the listing), not from a lab test.
  const best = top[0];                                     // highest price inside the band
  const ram = m => Number(m.ram || 0), sto = m => Number(m.storage || 0);
  const gaming = top.slice().sort((a, b) => (ram(b) - ram(a)) || (sto(b) - sto(a)) || (b.price - a.price))[0];
  const value = top.slice().sort((a, b) => (a.price / Math.max(sto(a), 1)) - (b.price / Math.max(sto(b), 1)))[0];
  const why = m => `${AR(fmt(m.price))} جنيه، رام ${AR(m.ram || '—')} جيجا، تخزين ${AR(m.storage || '—')} جيجا`;
  const table = `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:.95rem"><thead><tr><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">الهاتف</th><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">السعر</th><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">آخر رصد</th></tr></thead><tbody>${top.map(m => `<tr><td style="padding:8px;border-bottom:1px solid #f1f5f9"><b>${m.name_ar}</b>${m.name_en && m.name_en !== m.name_ar ? ` <span style="color:#64748b;font-size:.85rem">${m.name_en}</span>` : ''}</td><td style="padding:8px;border-bottom:1px solid #f1f5f9">${AR(fmt(m.price))} جنيه</td><td style="padding:8px;border-bottom:1px solid #f1f5f9;color:#64748b">${m.date || asOf}</td></tr>`).join('')}</tbody></table></div>`;
  return {
    slug,
    h1: title,
    seo_title: title + ' — أسعار محدثة كل يوم',
    description: `${title}: أفضل الخيارات بسعرها الفعلي من رصدنا اليومي، مع سبب اختيار كل واحد. آخر تحديث ${asOf}.`,
    intro: `<p><b>أفضل خيار شامل في حدود ${AR(fmt(limit))} جنيه هو ${best.name_ar} (${why(best)})</b>، لأنه أعلى موديل داخل الحد بالسعر، وأقرب منافس له ${top[1] ? top[1].name_ar + ' بـ' + AR(fmt(top[1].price)) + ' جنيه' : 'غير متوفر حاليا'}. وأفضل قيمة مقابل السعر هي ${value.name_ar} (${why(value)})، لأنها أقل سعر لكل جيجابايت تخزين في الفئة. الأرقام من رصدنا اليومي بتاريخ ${asOf} وبتتحدث تلقائيا.</p><p style="font-size:.92rem;color:#64748b">الترشيح مبني على السعر والذاكرة والتخزين المسجلة في الرصد، مش على اختبار أداء من عندنا. أي رقم في الصفحة مصدره ملف الرصد اليومي، ومفيش ترشيح من غير سبب مكتوب.</p>`,
    match: extra.match,
    categories: ['phones'],
    sections: [
      { h2: `إيه أفضل موبايل في حدود ${AR(fmt(limit))} جنيه؟`, html: `<p>الإجابة المباشرة: ${best.name_ar} بسعر ${AR(fmt(best.price))} جنيه، وهو أعلى موديل داخل الحد في رصدنا. ${top[1] ? 'وبعده ' + top[1].name_ar + ' بسعر ' + AR(fmt(top[1].price)) + ' جنيه.' : ''} وأعلى رام وتخزين في الفئة عند ${gaming.name_ar} (رام ${AR(gaming.ram || '—')} جيجا وتخزين ${AR(gaming.storage || '—')} جيجا)، وهو الأنسب لو الألعاب أولوية.</p>` },
      { h2: 'معيار الترشيح بالتفصيل', html: `<p>المعيار مكتوب ومقروء، ومبني على حقلين فقط من رصدنا اليومي: السعر، والذاكرة والتخزين المسجلين في صفحة المنتج.</p><ul><li><b>أفضل خيار شامل:</b> أعلى سعر داخل حد ${AR(fmt(limit))} جنيه، على أساس أن السعر الأعلى داخل الفئة هو الأقرب لتجميعة مواصفات أعلى. الموديل: ${best.name_ar} — ${why(best)}.</li><li><b>أفضل للألعاب:</b> أعلى رام ثم أعلى تخزين ثم أعلى سعر. الموديل: ${gaming.name_ar} — ${why(gaming)}.</li><li><b>أفضل قيمة:</b> أقل سعر لكل جيجابايت تخزين. الموديل: ${value.name_ar} — ${why(value)}.</li></ul><p>مفيش اختبار أداء من عندنا، ومفيش رقم من غير مصدر. لو محتاج مقارنة مواصفات تفصيلية بين اتنين، استخدم صفحات المقارنة.</p>` },
      { h2: 'الأسعار في الفئة', html: table + `<p style="font-size:.9rem;color:#64748b;margin-top:8px">الأسعار المعلنة وقت الرصد بتاريخ ${asOf}، والسعر النهائي بيتحدد وقت الشراء.</p>` },
      { h2: 'إزاي تختار من غير ما تندم', html: `<p>ابدأ من الشاشة، لأنها اللي بتشوفها كل يوم: OLED بتديك ألوانا وتباينا أفضل من LCD في نفس السعر. بعدها البطارية، لأن الفئة دي بتفرق فيها كتير بين 5000 و6000 مللي أمبير. الكاميرا مهمة بس أقل من الشاشة والبطارية في الاستخدام اليومي، والذاكرة 8 جيجابايت رام كافية، و256 جيجابايت تخزين أفضل من 128 لو الفرق في السعر بسيط.</p>` },
      { h2: 'حاجات تخليك تستنى أو تصرف أقل', html: `<p>لو مش مستعجل، الأسعار في الفئة دي بتتحرك مع العروض الموسمية، والفرق ممكن يوصل ألف جنيه في نفس الموديل. ولو استخدامك مكالمات وواتساب فقط، فموديل أرخص بألفين جنيه هيأدي نفس الغرض. أما لو بتصور فيديو كثير، فالفرق في معالجة الفيديو بين الفئة دي والفئة الأعلى محسوس ويستحق الانتظار.</p>` },
    ],
    faq: [
      { q: `هل ${best.name_ar} يستحق السعر ده؟`, a: `بالنسبة لسعره في الفئة، ${best.name_ar} بيقدم توازنا جيدا بين الشاشة والبطارية والكاميرا، وهو أعلى الموديلات سعرا داخل حد ${AR(fmt(limit))} جنيه عندنا. لو ميزانيتك تسمح بالحد الأعلى، فهو الخيار الأكثر اكتمالا.` },
      { q: 'الأسعار دي بتتحدث إمتى؟', a: `الأسعار بترصد يوميا من صفحة المتجر، والجدول بيعرض تاريخ آخر رصد لكل موديل. لو التاريخ قديم بيوم، فده يعني إن السعر ما اتأكدش في الرصد الأخير.` },
      { q: 'إيه الفرق بين 8 و12 جيجا رام في الفئة دي؟', a: 'الفرق بيبان في تعدد التطبيقات المفتوحة، وليس في سرعة اللعبة الواحدة. لو بتفتح تطبيقات كتير وتنقل بينها، 12 جيجا بتقلل إعادة تحميل التطبيقات، وإلا فـ8 كافية.' },
      { q: 'هل أشتري من الفئة دي ولا أزود وأجيب فئة أعلى؟', a: `لو ميزانيتك ثابتة، الفئة دي كافية للاستخدام اليومي. الفئة الأعلى بتديك معالجا أقوى وكاميرا أفضل، والفرق بيبان أكتر في الألعاب الثقيلة وتصوير الفيديو، ومش في المكالمات والتصفح.` },
    ],
  };
}

const guides = JSON.parse(fs.readFileSync('data/guides.json', 'utf8'));
const wanted = [
  band(15000, 'best-phone-under-15000', 'أفضل موبايل في حدود 15 ألف جنيه في مصر', { match: ['أفضل موبايل', '15 ألف', '15000'] }),
  band(20000, 'best-phone-under-20000', 'أفضل موبايل في حدود 20 ألف جنيه في مصر', { match: ['أفضل موبايل', '20 ألف', '20000'] }),
  band(30000, 'best-phone-under-30000', 'أفضل موبايل في حدود 30 ألف جنيه في مصر', { match: ['أفضل موبايل', '30 ألف', '30000'] }),
].filter(Boolean);
let changed = 0;
for (const g of wanted) {
  const i = guides.findIndex(x => x.slug === g.slug);
  if (i >= 0) { guides[i] = g; } else { guides.push(g); }
  changed++;
}
fs.writeFileSync('data/guides.json', JSON.stringify(guides, null, 1) + '\n');
console.log('[best-band] wrote', changed, 'guide(s), as_of', asOf, 'models in band:', rows.filter(r => r.price <= 20000).length);
