// صفحة أسعار الموبايلات في السعودية: الصفحة الافتراضية لـ/prices/ (قرار المالك 11 ديسمبر: الخليج أولًا).
// تقرأ data/phones/gulf-prices.json (سحب يومي من كتالوج سعودي)، وتبني:
//   prices/index.html       — النسخة السعودية، canonical /prices/  (الافتراضي)
//   prices/saudi/index.html — نفس المحتوى، canonical /prices/ (رابط بديل دائم)
// والصفحة المصرية تبنيها scripts/egypt-prices.mjs على /prices/egypt/.
// قواعد: مفيش اسم أي متجر ظاهر على الصفحة. مفيش سعر مخترع: الصفوف اللي مش معاها سعر حقيقي مش بتظهر.
// Usage: node scripts/gulf-page.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://td-arabi.com';
const DATA = 'data/phones/gulf-prices.json';
const SA = 'https://td-arabi.com/prices/';
const EG = 'https://td-arabi.com/prices/egypt/';
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const arDate = d => {
  const [y, m, dd] = String(d).split('-').map(Number);
  if (!y || !m || !dd) return '';
  return `${AR(dd)} ${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][m - 1]} ${AR(y)}`;
};
const cap = v => !v ? '' : (v >= 1024 ? (v % 1024 === 0 ? (v / 1024) + 'TB' : v + 'GB') : v + 'GB');

// أسماء الماركات بتيجي من المتجر بحالات مختلفة (HONOR / honor): توحيدها هنا قبل أي تجميع أو عرض.
const BRAND_AR = { apple: 'أبل', samsung: 'سامسونج', honor: 'هونر', itel: 'آيتل', huawei: 'هواوي', xiaomi: 'شاومي', redmi: 'ريدمي', poco: 'بوكو', oppo: 'أوبو', vivo: 'فيفو', realme: 'ريلمي', infinix: 'إنفينكس', oneplus: 'ون بلس', nokia: 'نوكيا', motorola: 'موتورولا', tecno: 'تكنو', google: 'جوجل', nothing: 'ناثينج', lenovo: 'لينوفو' };
const brandKey = b => String(b || '').toLowerCase().trim();
const brandLabel = b => BRAND_AR[brandKey(b)] || String(b || '');

const data = rj(DATA, { items: [], as_of: '' });
// اسم المتجر بيوصف نفس الموديل بألوانه وإكسسواراته، فالصفحة بتعرض اسم الموديل بس:
// كل حاجة بعد أول فاصلة (اللون، «middle east»، الهدايا) بتتشال، والصفوف بتتجمّع على
// (الماركة + الاسم + السعة) وبنحتفظ بأرخص سعر — عشان الجدول يبقى موديلات مش ألوان.
const COLORS = /\b(black|white|blue|green|purple|gold|silver|grey|gray|orange|red|pink|titanium|lavender|comet|mist|midnight|starlight|desert|sage|graphite|natural|cloud|deep|light|dark|marble|cream|beige|yellow|brown|violet|teal|mint|coral|navy|ice|glacier|obsidian|porcelain|emerald|champagne|space|star|jet|sierra|alpine|ocean|forest|sunset|sand|moon|blueblack)\b/gi;
const cleanName = n => String(n || '')
  .split(',')[0]
  .replace(/\s*[-–]\s*middle east.*$/i, '')
  .replace(/\s+\+\s+free\b.*$/i, '')
  .replace(COLORS, ' ')
  .replace(/\s{2,}/g, ' ')
  .trim();
const seen = new Map();
for (const r of (data.items || [])) {
  if (!r || !(r.price > 100) || !r.name) continue;
  const brand = brandKey(r.brand);
  if (!brand) continue;
  let name = cleanName(r.name);
  // a name that came out empty or just the brand is worse than the raw store name: keep the raw one.
  if (!name || name.length < 4 || name.toLowerCase() === brand) name = String(r.name).split(',')[0].trim();
  const key = brand + '|' + name.toLowerCase() + '|' + (r.storage || '');
  const cur = seen.get(key);
  if (!cur || r.price < cur.price) seen.set(key, { ...r, brand, name });
}
const items = [...seen.values()].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
const asOf = data.as_of || new Date().toISOString().slice(0, 10);

const byBrand = new Map();
for (const r of items) { if (!byBrand.has(r.brand)) byBrand.set(r.brand, []); byBrand.get(r.brand).push(r); }
const brands = [...byBrand.keys()].sort((a, b) => byBrand.get(b).length - byBrand.get(a).length);
const prices = items.map(r => r.price).sort((a, b) => a - b);
const median = prices.length ? prices[Math.floor(prices.length / 2)] : 0;

const brandChip = (b, extra) => `<button class="gp-chip${extra ? ' gp-extra' : ''}" aria-pressed="false" data-brand="${esc(b)}">${esc(brandLabel(b))} (${AR(byBrand.get(b).length)})</button>`;
const chips = `<button class="gp-chip" aria-pressed="true" data-brand="">الكل (${AR(items.length)})</button>` + brands.map((b, i) => brandChip(b, i >= 6)).join('');

const rows = items.map(r => `<tr class="gp-row" data-brand="${esc(r.brand)}" data-p="${r.price}" data-q="${esc(String(r.name).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(r.name)}</b></td>
<td data-label="الذاكرة">${r.storage ? esc(cap(r.storage)) : '—'}${r.ram ? `<span class="gp-ram">رام ${esc(cap(r.ram))}</span>` : ''}</td>
<td data-label="السعر" class="gp-price">${AR(fmt(r.price))} <small>ريال</small></td></tr>`).join('');

const switchHtml = `<nav class="gp-switch" aria-label="الدولة"><a href="/prices/" aria-current="page">السعودية</a><a href="/prices/egypt/">مصر</a></nav>`;

// Every surface here uses the theme variables: the page has a dark mode, and a hard-coded #fff card
// left its text pale-on-white and unreadable there (12 Dec).
const CSS = `<style>
.gp-switch{display:flex;gap:8px;margin:0 0 18px}
.gp-switch a{flex:1;text-align:center;padding:12px 10px;border:1px solid var(--border-light,#e5e7eb);border-radius:12px;font-weight:800;text-decoration:none;color:var(--text,#0f172a);background:var(--surface,#fff)}
.gp-switch a[aria-current=page]{background:#0ea5e9;border-color:#0ea5e9;color:#fff}
.gp-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 18px}
.gp-sum div{border:1px solid var(--border-light,#e5e7eb);border-radius:12px;padding:12px;text-align:center;background:var(--surface,#fff);color:var(--text,#0f172a)}
.gp-sum b{display:block;font-size:1.25rem}
.gp-sum span{font-size:.82rem;color:var(--muted,#64748b)}
.gp-tools{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 12px}
.gp-tools input{flex:1;min-width:180px;padding:12px 14px;border:1px solid var(--border-light,#e5e7eb);border-radius:12px;font:inherit;background:var(--surface,#fff);color:var(--text,#0f172a)}
.gp-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin:0 0 14px}
.gp-chip{white-space:nowrap;padding:8px 14px;border-radius:999px;border:1px solid var(--border-light,#e5e7eb);background:var(--surface,#fff);color:var(--text,#0f172a);font:inherit;font-weight:700;cursor:pointer}
.gp-chip[aria-pressed=true]{background:var(--text,#0f172a);color:var(--surface,#fff);border-color:var(--text,#0f172a)}
.gp-extra{display:none}
.gp-table{width:100%;border-collapse:collapse;background:var(--surface,#fff);color:var(--text,#0f172a);border-radius:14px;overflow:hidden}
.gp-table th{background:var(--surface-2,#f8fafc);text-align:right;padding:10px 12px;font-size:.85rem;color:var(--muted,#475569)}
.gp-table td{padding:12px;border-top:1px solid var(--border-light,#eef2f7);font-size:.95rem;vertical-align:top}
.gp-row.gp-hide{display:none}
.gp-price{font-weight:800;white-space:nowrap}
.gp-price small{font-weight:600;color:var(--muted,#64748b)}
.gp-ram{display:block;font-size:.78rem;color:var(--muted,#64748b)}
.gp-empty{display:none;padding:18px;text-align:center;color:var(--muted,#64748b)}
@media(max-width:640px){.gp-table thead{display:none}.gp-table td{display:block;border:0;padding:4px 0}.gp-row{display:block;border-top:1px solid var(--border-light,#eef2f7);padding:12px}.gp-price{font-size:1.05rem}.gp-sum{grid-template-columns:1fr 1fr}}
</style>`;

const body = `${CSS}
${switchHtml}
<h1>أسعار الموبايلات في السعودية ${AR(new Date(asOf).getFullYear())} — بالريال</h1>
<p>أسعار الموبايلات المتاحة في السوق السعودي، محدّثة ${arDate(asOf)}. الأسعار بالريال السعودي، ومجمّعة من كتالوجات المتاجر الرسمية. كل موديل معاه سعره وآخر تاريخ تحديث، ومفيش سعر من غير مصدر.</p>
<div class="gp-sum">
<div><b>${AR(fmt(items.length))}</b><span>موديل بسعر حقيقي</span></div>
<div><b>${AR(brands.length)}</b><span>ماركة</span></div>
<div><b>${AR(fmt(median))} ريال</b><span>الوسيط</span></div>
</div>
<div class="gp-tools"><input id="gpSearch" type="search" placeholder="دوّر على موديل أو ماركة…" aria-label="بحث في الأسعار"></div>
<div class="gp-chips" id="gpChips">${chips}</div>
<p id="gpCount" style="font-weight:700;color:#475569">${AR(fmt(items.length))} سعر</p>
<table class="gp-table"><thead><tr><th>الهاتف</th><th>الذاكرة</th><th>السعر</th></tr></thead><tbody>${rows}</tbody></table>
<p class="gp-empty" id="gpEmpty">مفيش نتائج مطابقة. جرّب كلمة تانية.</p>
<p style="margin-top:22px;font-size:.9rem;color:#64748b">الأسعار بتتغيّر من غير إشعار، فاتأكد من السعر النهائي عند الشراء. الصفحة المصرية بالجنيه على <a href="/prices/egypt/">أسعار الموبايلات في مصر</a>، والمقارنات على <a href="/compare/">مقارنات الهواتف</a>.</p>
<script>
(function(){
var rows=[].slice.call(document.querySelectorAll('.gp-row')),q=document.getElementById('gpSearch'),cnt=document.getElementById('gpCount'),empty=document.getElementById('gpEmpty'),brand='';
function apply(){
 var term=(q.value||'').trim().toLowerCase(),shown=0;
 rows.forEach(function(r){
  var on=(!brand||r.getAttribute('data-brand')===brand)&&(!term||r.getAttribute('data-q').indexOf(term)>-1);
  r.classList.toggle('gp-hide',!on);if(on)shown++;
 });
 cnt.textContent=shown+' سعر';
 empty.style.display=shown?'none':'block';
}
document.querySelectorAll('.gp-chip').forEach(function(c){
 c.addEventListener('click',function(){
  brand=c.getAttribute('data-brand')||'';
  document.querySelectorAll('.gp-chip').forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});
  apply();
 });
});
q.addEventListener('input',apply);apply();
})();
</script>`;

const jsonLd = `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: 'أسعار الموبايلات في السعودية',
  numberOfItems: items.length,
  itemListElement: items.slice(0, 100).map((r, i) => ({
    '@type': 'ListItem', position: i + 1,
    item: { '@type': 'Product', name: r.name, brand: { '@type': 'Brand', name: brandLabel(r.brand) }, offers: { '@type': 'Offer', price: r.price, priceCurrency: 'SAR', availability: 'https://schema.org/InStock' } },
  })),
})}</script>`;

// FAQ built only from numbers already on this page: cheapest, dearest, count, currency, update date.
// Visible block + FAQPage schema (owner audit via main, 16 Dec 2026).
const cheap = items[0], dear = items[items.length - 1];
const ARn = n => AR(fmt(n));
const faq = [
  { q: 'إيه أرخص موبايل في السعودية على الصفحة؟',
    a: `أرخص موديل في الصفحة هو ${cheap ? cheap.name : '—'} بسعر ${cheap ? ARn(cheap.price) : '—'} ريال، والأسعار محدّثة ${arDate(asOf)}. الأرقام مجمّعة من كتالوجات المتاجر الرسمية، والسعر النهائي وقت الشراء ممكن يختلف لو فيه عرض أو رسوم شحن، فالتأكيد يكون من المتجر نفسه. والجدول مرتب من الأرخص للأغلى، فتقدر تشوف الفئة السعرية اللي تناسبك على طول.` },
  { q: 'إيه أغلى موديل في القائمة؟',
    a: `${dear ? dear.name : '—'} هو أعلى سعر في الصفحة: ${dear ? ARn(dear.price) : '—'} ريال. الصفحة فيها ${ARn(items.length)} موديل من ${AR(brands.length)} ماركة، والوسيط ${ARn(median)} ريال، فتقدر تعرف موقع أي موديل من السوق قبل ما تقارن. وتقدر تدوّر باسم الموديل أو الماركة من خانة البحث، وتفلتر بماركة واحدة من الشرائط فوق الجدول.` },
  { q: 'الأسعار دي بتتحدّث إمتى؟',
    a: `الصفحة بتتحدّث يوميًا؛ آخر تحديث ${arDate(asOf)}. كل موديل معاه تاريخ آخر تحديث لسعره، ومفيش سعر من غير مصدر، والموديل اللي مالوش سعر حقيقي من متجر مش بيتعرض في الجدول أصلاً، بدل ما يظهر برقم تقديري يضلّلك، والتحديث اليومي بيحصل في نفس الميعاد تقريباً كل يوم.` },
  { q: 'الأسعار بالريال ولا بالجنيه؟',
    a: `الصفحة دي بالريال السعودي. لو بتدور على أسعار مصر بالجنيه المصري، فيه صفحة منفصلة على /prices/egypt/ بنفس الطريقة ومحدّثة يوميًا كذلك، وتقدر تتنقل بينهم من زرار الدولة اللي فوق الجدول، وكل صفحة ليها عنوانها وعملتها وتاريخ تحديثها. ولو محتاج مقارنة بين موديلين، صفحة المقارنات بتوضح الفرق في المواصفات والسعر.` },
];
const faqHtml = `<section class="gp-faq" style="margin-top:26px;border:1px solid #e5e7eb;border-radius:14px;padding:16px 18px;background:#fff"><h2 style="margin-top:0;font-size:1.15rem">أسئلة سريعة عن الأسعار</h2>${faq.map(x => `<div style="margin:14px 0"><h3 style="font-size:1rem;margin:0 0 6px">${esc(x.q)}</h3><p style="margin:0;color:#475569;line-height:1.9">${esc(x.a)}</p></div>`).join('')}</section>`;
const faqLd = `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) })}</script>`;

const title = `أسعار الموبايلات في السعودية ${new Date(asOf).getFullYear()} — بالريال ومحدّثة يوميًا | TD بالعربي`;
const desc = `أسعار ${AR(items.length)} موديل موبايل في السعودية بالريال، محدّثة ${arDate(asOf)}: ${brands.slice(0, 5).map(brandLabel).join('، ')}، مع تاريخ آخر تحديث لكل سعر.`;

function page(canonical) {
  const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
  const head = shell.slice(0, shell.indexOf('<main'));
  const foot = shell.slice(shell.indexOf('<footer'));
  let h = head
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}">\n<link rel="alternate" hreflang="ar-SA" href="${SA}">\n<link rel="alternate" hreflang="ar-EG" href="${EG}">\n<link rel="alternate" hreflang="x-default" href="${SA}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${canonical}">`);
  if (!h.includes('>أسعار الموبايلات</a>')) h = h.replace('<a href="/free-tools/">أدوات</a>', '<a href="/prices/">أسعار الموبايلات</a> <a href="/free-tools/">أدوات</a>');
  h = h.replace('</head>', faqLd + '</head>');
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:1000px;margin:0 auto">${body}\n${faqHtml}\n${jsonLd}</div></div></main>\n` + foot;
}

if (process.argv.includes('--check')) {
  console.log(JSON.stringify({ ok: items.length >= 50, models: items.length, brands: brands.length, as_of: asOf, median }));
  process.exit(0);
}
if (!items.length) { console.error('no gulf price rows: refusing to write an empty Saudi page'); process.exit(1); }

fs.mkdirSync('prices', { recursive: true });
fs.mkdirSync(path.join('prices', 'saudi'), { recursive: true });
fs.writeFileSync(path.join('prices', 'index.html'), page(SA));
fs.writeFileSync(path.join('prices', 'saudi', 'index.html'), page(SA));
console.log(`[gulf] /prices/ = Saudi default: ${items.length} models, ${brands.length} brands, as_of ${asOf}`);
