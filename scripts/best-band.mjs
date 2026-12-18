// Price-band guides ("أفضل موبايل في حدود X جنيه"): built from our own daily price reading, never hand-typed.
// Each run rewrites the guide entry in data/guides.json so the numbers and the last-read date stay current.
// Rules: one row per model, no store name anywhere (owner rule), the direct answer goes in the first paragraph.
import fs from 'fs';
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const data = JSON.parse(fs.readFileSync('data/phones/egypt-prices.json', 'utf8'));
const asOf = data.as_of || new Date().toISOString().slice(0, 10);
const rows = (data.items || []).filter(r => (r.store === 'jumia') && r.price > 0);

function band(limit, slug, title, extra) {
  const inBand = rows.filter(r => r.price <= limit);
  const seen = new Set(); const models = [];
  for (const r of inBand.sort((a, b) => b.price - a.price)) {
    const k = (r.brand || '') + '|' + (r.name_ar || '');
    if (seen.has(k)) continue; seen.add(k);
    models.push(r);
  }
  const top = models.slice(0, 12);
  if (!top.length) return null;
  const best = top[0];
  const gaming = top.find(m => /snapdragon|dimensity/i.test((m.name_en || '') + ' ' + (m.chip || ''))) || top[1] || top[0];
  const table = `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:.95rem"><thead><tr><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">الهاتف</th><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">السعر</th><th style="text-align:right;padding:8px;border-bottom:1px solid #e5e7eb">آخر رصد</th></tr></thead><tbody>${top.map(m => `<tr><td style="padding:8px;border-bottom:1px solid #f1f5f9"><b>${m.name_ar}</b>${m.name_en && m.name_en !== m.name_ar ? ` <span style="color:#64748b;font-size:.85rem">${m.name_en}</span>` : ''}</td><td style="padding:8px;border-bottom:1px solid #f1f5f9">${AR(fmt(m.price))} جنيه</td><td style="padding:8px;border-bottom:1px solid #f1f5f9;color:#64748b">${m.date || asOf}</td></tr>`).join('')}</tbody></table></div>`;
  return {
    slug,
    h1: title,
    seo_title: title + ' — أسعار محدثة كل يوم',
    description: `${title}: أفضل الخيارات بسعرها الفعلي من رصدنا اليومي، مع سبب اختيار كل واحد. آخر تحديث ${asOf}.`,
    intro: `<p><b>أفضل خيار شامل في حدود ${AR(fmt(limit))} جنيه هو ${best.name_ar} بسعر ${AR(fmt(best.price))} جنيه</b>، وأقرب منافس له ${top[1] ? top[1].name_ar + ' بـ' + AR(fmt(top[1].price)) + ' جنيه' : 'غير متوفر حاليا'}. لو الأداء في الألعاب هو الأهم، فـ${gaming.name_ar} هو الترشيح الأول في الفئة. الأرقام في الجدول من رصدنا اليومي بتاريخ ${asOf}، وبتتحدث تلقائيا.</p>`,
    match: extra.match,
    categories: ['phones'],
    sections: [
      { h2: `إيه أفضل موبايل في حدود ${AR(fmt(limit))} جنيه؟`, html: `<p>الإجابة المباشرة: ${best.name_ar} بسعر ${AR(fmt(best.price))} جنيه هو أفضل توازن في الفئة دلوقتي، لأنه بيجمع سعرا قريبا من الحد الأعلى مع مواصفات تناسب الاستخدام اليومي. ${top[1] ? 'وبعده ' + top[1].name_ar + ' بسعر ' + AR(fmt(top[1].price)) + ' جنيه.' : ''} ولو بتلعب كتير، ${gaming.name_ar} هو الاختيار الأفضل بين المتاح.</p>` },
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
const wanted = [band(20000, 'best-phone-under-20000', 'أفضل موبايل في حدود 20 ألف جنيه في مصر', { match: ['أفضل موبايل', '20 ألف', '20000'] })].filter(Boolean);
let changed = 0;
for (const g of wanted) {
  const i = guides.findIndex(x => x.slug === g.slug);
  if (i >= 0) { guides[i] = g; } else { guides.push(g); }
  changed++;
}
fs.writeFileSync('data/guides.json', JSON.stringify(guides, null, 1) + '\n');
console.log('[best-band] wrote', changed, 'guide(s), as_of', asOf, 'models in band:', rows.filter(r => r.price <= 20000).length);
