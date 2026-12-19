// صفحة شركات الذكاء الاصطناعي: ترتيب بالقيمة السوقية.
// المدرجة في البورصة: القيمة السوقية من ياهو فاينانس (سعر السهم × عدد الأسهم اللي بيحدّثه)،
// والعملات الأجنبية بتتحوّل للدولار بسعر صرف لحظي من نفس المصدر. مفيش رقم مكتوب بالإيد.
// المقفولة (OpenAI، Databricks، Mistral): مفيش مصدر رسمي، فبتتحط بتقييم آخر جولة معلنة،
// مع تاريخه ولينك الخبر اللي نشره — والبلوك منفصل ومكتوب عليه كده.
// Usage: node scripts/ai-companies.mjs [--fetch] [--build] [--check]
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://td-arabi.com';
const DATA_DIR = 'data/ai';
const DATA = path.join(DATA_DIR, 'companies.json');
const AS_OF = new Date().toISOString().slice(0, 10);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const MIN_FRESH = 15;

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const ARD = d => { const [y, m, dd] = String(d).split('-').map(Number); return y ? `${AR(dd)} ${MONTHS[m - 1]} ${AR(y)}` : ''; };

// الشركات: الرمز عند ياهو، الاسم بالعربي، وموقعها في سوق الذكاء الاصطناعي.
const COMPANIES = [
  ['NVDA', 'إنفيديا', 'المعالجات اللي بتدرّب النماذج'],
  ['MSFT', 'مايكروسوفت', 'Azure وشريك أوبن إيه آي'],
  ['AAPL', 'أبل', 'أجهزة ومساعد ذكي'],
  ['GOOGL', 'ألفابت (جوجل)', 'جيميناي وشرائح TPU'],
  ['AMZN', 'أمازون', 'AWS ومستثمر في أنثروبيك'],
  ['META', 'ميتا', 'نماذج مفتوحة ومراكز بيانات'],
  ['SPCX', 'سبيس إكس', 'ستارلينك وبنية تحتية للحوسبة'],
  ['ANT', 'أنثروبيك', 'كلود والنماذج التجارية'],
  ['AVGO', 'برودكوم', 'شرائح مراكز البيانات'],
  ['TSM', 'TSMC', 'تصنيع شرائح الذكاء الاصطناعي'],
  ['ORCL', 'أوراكل', 'سحابة لتدريب النماذج'],
  ['AMD', 'إيه إم دي', 'معالجات منافسة'],
  ['PLTR', 'بالانتير', 'برمجيات ذكاء اصطناعي للمؤسسات'],
  ['ARM', 'أرم', 'تصميم معالجات'],
  ['MU', 'ميكرون', 'ذاكرة HBM'],
  ['QCOM', 'كوالكوم', 'شرائح الهواتف'],
  ['INTC', 'إنتل', 'معالجات وسحب'],
  ['IBM', 'آي بي إم', 'ذكاء اصطناعي للمؤسسات'],
  ['CRM', 'سيلزفورس', 'وكلاء للمبيعات'],
  ['NOW', 'سيرفس ناو', 'أتمتة العمليات'],
  ['SNOW', 'سنوفليك', 'منصات بيانات'],
  ['CRWD', 'كراود سترايك', 'أمن سيبراني بالذكاء الاصطناعي'],
  ['TSLA', 'تسلا', 'قيادة ذاتية وروبوت'],
  ['BABA', 'علي بابا', 'نماذج كوين وسحابة'],
  ['0700.HK', 'تينسنت', 'نماذج ونشر'],
  ['005930.KS', 'سامسونج', 'ذاكرة وشرائح'],
  ['1810.HK', 'شاومي', 'أجهزة ونماذج على الجهاز'],
  ['BMW.DE', 'بي إم دبليو', 'سيارات'],
  ['RIVN', 'ريفيان', 'سيارات كهربائية'],
  ['1211.HK', 'بي واي دي', 'سيارات كهربائية'],
  ['005380.KS', 'هيونداي', 'سيارات'],
  ['SONY', 'سوني', 'أجهزة وألعاب'],
  ['SPOT', 'سبوتيفاي', 'بث صوت'],
  ['COIN', 'كوين بيز', 'عملات رقمية'],
  ['NTDOY', 'نينتندو', 'ألعاب'],
  ['UBER', 'أوبر', 'نقل'],
  ['XYZ', 'بلوك', 'مدفوعات'],
  ['000270.KS', 'كيا', 'سيارات'],
  ['TM', 'تويوتا', 'سيارات'],
  ['T', 'إيه تي آند تي', 'اتصالات'],
  ['CSCO', 'سيسكو', 'شبكات'],
  ['NET', 'كلاودفلير', 'شبكات وأمن'],
  ['DTE.DE', 'دويتشه تيليكوم', 'اتصالات'],
  ['GRMN', 'جارمين', 'أجهزة قابلة للارتداء'],
  ['LCID', 'لوسيد', 'سيارات كهربائية'],
  ['TMUS', 'تي موبايل', 'اتصالات'],
  ['9697.T', 'كابكوم', 'ألعاب'],
  ['DELL', 'ديل', 'حواسيب'],
  ['DIS', 'ديزني', 'ترفيه'],
  ['2317.TW', 'فوكسكون', 'تصنيع تعاقدي'],
  ['INTU', 'إنتويت', 'برمجيات محاسبة'],
  ['066570.KS', 'إل جي', 'إلكترونيات'],
  ['MBG.DE', 'مرسيدس', 'سيارات'],
  ['TGT', 'تارجت', 'تجزئة'],
  ['VZ', 'فيرايزون', 'اتصالات'],
  ['VOW3.DE', 'فولكس فاجن', 'سيارات'],
  ['ACN', 'أكسنتشر', 'استشارات'],
  ['ABNB', 'إير بي إن بي', 'إقامة'],
  ['TEAM', 'أتلاسيان', 'أدوات فرق'],
  ['BLK', 'بلاك روك', 'إدارة أصول'],
  ['DDOG', 'داتادوج', 'مراقبة'],
  ['DASH', 'دورداش', 'توصيل طعام'],
  ['EXPE', 'إكسبيديا', 'حجوزات'],
  ['RACE', 'فيراري', 'سيارات'],
  ['GRAB', 'جراب', 'نقل وتوصيل'],
  ['HPQ', 'إتش بي', 'حواسيب'],
  ['CART', 'إنستاكارت', 'توصيل'],
  ['0992.HK', 'لينوفو', 'حواسيب'],
  ['LOGI', 'لوجيتك', 'ملحقات'],
  ['NBIS', 'نيبيوس', 'حوسبة سحابية'],
  ['RDDT', 'ريديت', 'شبكات'],
  ['SAP', 'إس إيه بي', 'برمجيات أعمال'],
  ['STLA', 'ستيلانتس', 'سيارات'],
  ['UBI.PA', 'يوبيسوفت', 'ألعاب'],
  ['VOLV-B.ST', 'فولفو', 'سيارات'],
];
const FX = { HKD: 'HKDUSD=X', KRW: 'KRWUSD=X', JPY: 'JPYUSD=X', TWD: 'TWDUSD=X', EUR: 'EURUSD=X', GBP: 'GBPUSD=X', SEK: 'SEKUSD=X' };

// المقفولة: آخر تقييم معلن، بتاريخه ولينك الخبر. مفيش تحديث تلقائي — بتتحدّث لما يطلع رقم جديد موثوق.
const PRIVATE = [
  { name: 'OpenAI', value: 1.25e12, as_of: '2026-12-01', source: 'Financial Times / CoinDesk', url: 'https://www.coindesk.com/markets/2026/12/01/openai-struggles-to-close-usd20-billion-round-after-cutting-valuation', note: 'جولة تمويل بـ٢٠ مليار دولار، والتقييم اتخفّض من ١٫٤ تريليون' },
  { name: 'Databricks', value: 1.9e11, as_of: '2026-08-13', source: 'Reuters', url: 'https://www.reuters.com/legal/transactional/databricks-raises-5-billion-financing-190-billion-valuation-2026-08-13/', note: 'جولة تمويل ٥ مليار دولار' },
  { name: 'Mistral AI', value: 2.4e10, as_of: '2026-09-30', source: 'MarketStory (نقلًا عن جولة سبتمبر)', url: 'https://marketstory.com/data/ai-startup-valuations', note: 'أكثر من ٢١ مليار يورو' },
];

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// ياهو بقت محتاجة كوكي + crumb قبل ما تقبل quoteSummary.
async function yahooSession() {
  let cookie = '';
  try {
    const r = await fetch('https://fc.yahoo.com/', { headers: { 'User-Agent': UA }, redirect: 'manual' });
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    cookie = sc.map(c => c.split(';')[0]).join('; ');
  } catch { /* the cookie is a bonus; the crumb call below still works without it */ }
  const cr = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } });
  const crumb = (await cr.text()).trim();
  if (!crumb || crumb.length > 24 || crumb.includes('<')) throw new Error('no crumb');
  return { cookie, crumb };
}

async function quote(sym, sess) {
  const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=price&crumb=${encodeURIComponent(sess.crumb)}`;
  const j = await getJson(url, { Cookie: sess.cookie });
  const p = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0] && j.quoteSummary.result[0].price;
  if (!p) throw new Error('no price module ' + sym);
  const raw = v => (v && typeof v === 'object' ? v.raw : v);
  return {
    symbol: p.symbol || sym,
    currency: p.currency,
    marketCap: raw(p.marketCap),
    price: raw(p.regularMarketPrice),
    prev: raw(p.regularMarketPreviousClose) || raw(p.previousClose),
    name: p.longName || p.shortName || sym,
  };
}

async function fxRate(cur) {
  if (cur === 'USD') return 1;
  const sym = FX[cur];
  if (!sym) return null;
  try {
    const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1d`);
    const r = j && j.chart && j.chart.result && j.chart.result[0];
    return r && r.meta ? Number(r.meta.regularMarketPrice) : null;
  } catch { return null; }
}

async function fetchAll() {
  const prev = rj(DATA, { companies: [] });
  const prevBy = new Map((prev.companies || []).map(c => [c.symbol, c]));
  const sess = await yahooSession();
  const rates = {};
  for (const cur of new Set(['HKD', 'KRW', 'JPY', 'TWD', 'EUR', 'GBP'])) { rates[cur] = await fxRate(cur); await sleep(200); }
  rates.USD = 1;
  const out = [];
  let fresh = 0;
  for (const [sym, ar, role] of COMPANIES) {
    let rec = null;
    try {
      const q = await quote(sym, sess);
      const rate = rates[q.currency] || 1;
      if (q.marketCap > 0) {
        rec = { symbol: q.symbol, name: ar, name_en: q.name, role, currency: q.currency, price: q.price, prev: q.prev, market_cap_usd: Math.round(q.marketCap * rate), date: AS_OF, fx: q.currency === 'USD' ? null : { code: q.currency, rate } };
        fresh++;
      }
    } catch (e) {
      console.error(`[companies] ${sym}: ${e.message}`);
    }
    if (!rec) {
      const old = prevBy.get(sym);
      if (old) { rec = { ...old, stale: true }; console.error(`[companies] ${sym}: keeping last good value from ${old.date}`); }
    }
    if (rec) out.push(rec);
    await sleep(350);
  }
  if (fresh < MIN_FRESH) throw new Error(`only ${fresh} fresh quotes (< ${MIN_FRESH}) - source looks broken, keeping last good data`);
  out.sort((a, b) => b.market_cap_usd - a.market_cap_usd);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA, JSON.stringify({ as_of: AS_OF, source: { quotes: 'Yahoo Finance quote API (price × shares outstanding)', fx: 'Yahoo Finance FX pairs', private: 'named reports, dated' }, companies: out, private: PRIVATE }, null, 1) + '\n');
  console.log(`[companies] ${out.length} companies, ${fresh} fresh quotes, top: ${out[0].name} $${(out[0].market_cap_usd / 1e12).toFixed(2)}T`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- page ----------
const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
const headPart = shell.slice(0, shell.indexOf('<main'));
const footPart = shell.slice(shell.indexOf('<footer'));
const CSS = `<style>
.ai-lead{font-size:1.05rem;line-height:1.9;color:#1e293b}
.ai-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:18px 0}
.ai-grid>div{border:1px solid #e5e7eb;border-radius:12px;padding:12px;background:#fff;text-align:center}
.ai-grid b{display:block;font-size:1.15rem;color:#0f172a}
.ai-grid span{font-size:.8rem;color:#64748b}
.ai-t{width:100%;border-collapse:collapse;margin:14px 0;font-size:.95rem;background:#fff}
.ai-t th,.ai-t td{border:1px solid #cbd5e1;padding:9px 11px;text-align:right;vertical-align:top}
.ai-t th{background:#0b1530;color:#fff;font-weight:700}
.ai-t tbody tr:nth-child(even){background:#f8fafc}
.ai-t td.num{white-space:nowrap;font-weight:700}
.ai-w{overflow-x:auto}
.ai-note{font-size:.85rem;color:#64748b;margin:8px 0 18px;line-height:1.8}
.ai-pill{display:inline-block;padding:2px 9px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:.78rem;font-weight:700;margin:0 0 0 4px}
.ai-src{margin-top:26px;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e5e7eb;font-size:.86rem;color:#475569;line-height:1.8}
.ai-up{color:#047857;font-weight:700}.ai-down{color:#b91c1c;font-weight:700}
@media(max-width:700px){.ai-grid{grid-template-columns:repeat(2,1fr)}.ai-t td:first-child{width:auto}.ai-hide-sm{display:none}}
</style>`;
function page({ title, desc, canonical, body, jsonld }) {
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${canonical}">`);
  if (!/href="\/ai\/"/.test(h)) h = h.replace('<a href="/guides/">أدلة</a>', '<a href="/ai/">ذكاء اصطناعي</a><a href="/guides/">أدلة</a>');
  if (!/js\/pwa\.js/.test(h)) h = h.replace('</head>', '<script src="/js/pwa.js" defer></script>\n</head>');
  if (!/rel="manifest"/.test(h)) h = h.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#ffffff">\n<meta name="color-scheme" content="light dark">\n</head>');
  const ld = jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : '';
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:980px;margin:0 auto">${CSS}${body}\n${ld}</div></div></main>\n` + footPart;
}
const big = n => {
  if (n >= 1e12) return `${AR((n / 1e12).toFixed(2).replace(/\.?0+$/, ''))} تريليون دولار`;
  if (n >= 1e9) return `${AR((n / 1e9).toFixed(n >= 1e11 ? 0 : 1).replace(/\.0$/, ''))} مليار دولار`;
  return `${AR(Math.round(n / 1e6))} مليون دولار`;
};
const pct = (p, q) => (!p || !q ? null : ((q - p) / p) * 100);

function companiesPage(d) {
  const rows = d.companies.map((c, i) => {
    const ch = pct(c.prev, c.price);
    const chHtml = ch == null ? '—' : `<span class="${ch >= 0 ? 'ai-up' : 'ai-down'}">${ch >= 0 ? '▲' : '▼'} ${AR(Math.abs(ch).toFixed(2))}%</span>`;
    return `<tr>
<td class="num">${AR(i + 1)}</td>
<td><b>${esc(c.name)}</b><br><span style="font-size:.8rem;color:#64748b">${esc(c.symbol)}${c.stale ? ' · قيمة قديمة' : ''}</span></td>
<td class="ai-hide-sm">${esc(c.role)}</td>
<td class="num">${big(c.market_cap_usd)}</td>
<td class="num ai-hide-sm">${AR(c.price != null ? Number(c.price).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—')} ${esc(c.currency)}</td>
<td class="num ai-hide-sm">${chHtml}</td></tr>`;
  }).join('');
  const top = d.companies[0];
  const total = d.companies.reduce((s, c) => s + c.market_cap_usd, 0);
  const priv = d.private.slice().sort((a, b) => b.value - a.value);
  const privRows = priv.map(p => `<tr><td><b>${esc(p.name)}</b></td><td class="num">${big(p.value)}</td><td>${ARD(p.as_of)}</td><td><a href="${esc(p.url)}" target="_blank" rel="noopener nofollow">${esc(p.source)}</a><br><span style="font-size:.8rem;color:#64748b">${esc(p.note || '')}</span></td></tr>`).join('');
  const stale = d.companies.filter(c => c.stale);
  const body = `<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/ai/">ذكاء اصطناعي</a> › شركات</nav>
<h1>أكبر شركات الذكاء الاصطناعي في العالم — بالقيمة السوقية</h1>
<p style="margin:0 0 10px"><span class="ai-pill">آخر تحديث: ${ARD(d.as_of)}</span><span class="ai-pill">${AR(d.companies.length)} شركة مدرجة</span></p>
<p class="ai-lead">ترتيب شركات الذكاء الاصطناعي بالقيمة السوقية الحقيقية من البورصة، مش بتقديرات: سعر السهم مضروب في عدد الأسهم المعلن، ومحدّث تلقائيًا كل يوم. تحته بلوك منفصل للشركات اللي لسه مقفولة زي OpenAI، بتقييم آخر جولة تمويل معلنة وتاريخها ومصدرها. SpaceX وأنثروبيك كانوا في البلوك ده، ودلوقتي بقوا في الجدول فوق بعد ما نزلوا البورصة (يونيو ونوفمبر ٢٠٢٦).</p>
<div class="ai-grid">
<div><b>${esc(top.name)}</b><span>الأكبر · ${big(top.market_cap_usd)}</span></div>
<div><b>${big(total)}</b><span>إجمالي القيمة السوقية</span></div>
<div><b>${AR(d.companies.length)}</b><span>شركة مدرجة</span></div>
<div><b>${esc(priv[0] ? priv[0].name : '—')}</b><span>أكبر شركة مقفولة${priv[0] ? ' · ' + big(priv[0].value) : ''}</span></div>
</div>
<h2>الترتيب بالقيمة السوقية</h2>
<div class="ai-w"><table class="ai-t"><thead><tr><th>#</th><th>الشركة</th><th class="ai-hide-sm">مكانها في الذكاء الاصطناعي</th><th>القيمة السوقية</th><th class="ai-hide-sm">السعر</th><th class="ai-hide-sm">اليوم</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="ai-note">القيمة السوقية بالدولار، محسوبة من سعر السهم وعدد الأسهم اللي بيحدّثه المزوّد، والأسواق اللي مش بالدولار (هونج كونج وكوريا) اتحوّلت بسعر الصرف في نفس اللحظة.${stale.length ? ` ${AR(stale.length)} شركة سعرها ما اتحدّثش في آخر تشغيل، وقيمتها معروضة من آخر قراءة سليمة ومكتوب جنبها «قيمة قديمة».` : ''}</p>
<h2>الشركات المقفولة: آخر تقييم معلن</h2>
<p>دي شركات مش مدرجة، فمفيش سعر سهم يحسب منه تقييمها. الرقم هنا آخر تقييم معلن في جولة تمويل أو بيع حصة، وكل رقم جنبه تاريخه ومصدره — وبيتحدّث لما يطلع رقم جديد موثوق، مش كل يوم.</p>
<div class="ai-w"><table class="ai-t"><thead><tr><th>الشركة</th><th>التقييم</th><th>تاريخه</th><th>المصدر</th></tr></thead><tbody>${privRows}</tbody></table></div>
<h2>القيمة السوقية مش نفس التقييم</h2>
<ul style="line-height:2;padding-inline-start:20px">
<li><b>القيمة السوقية</b> بتتحدد كل ثانية في البورصة: سعر السهم × عدد الأسهم. بتتحرك مع النتائج والتوقعات وأخبار السوق.</li>
<li><b>التقييم</b> بتاع شركة مقفولة هو رقم جولة تمويل: المستثمرين دفعوا مبلغ مقابل حصة، فالشركة «اتقيّمت» على أساسها. مش سعر بيع فعلي لأي سهم في البورصة، وبيتغيّر بس لما تيجي جولة جديدة.</li>
<li>عشان كده شركة مقفولة بتقييم تريليون ممكن تبقى أقل أو أعلى بكتير لو نزلت البورصة — زي ما حصل مع أنثروبيك وسبيس إكس.</li>
</ul>
<h2>اقرأ كمان</h2>
<ul style="line-height:2;padding-inline-start:20px">
<li><a href="/ai/">قسم الذكاء الاصطناعي</a> — النماذج وأسعارها وبنشماركها.</li>
<li><a href="/ai/models/">جدول كل النماذج</a> — سياق وسعر ودرجة كل نموذج.</li>
<li><a href="/ai/compare/">قارن بين نموذجين</a>.</li>
</ul>
<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.05rem">تابع أخبار الشركات والذكاء الاصطناعي على تيليجرام</b><br><span style="font-size:.9rem;opacity:.92">الأرقام والإطلاقات أول ما تطلع.</span><br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:9px 24px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div>
<div class="ai-src"><b>المصدر ومنهجية الأرقام:</b> أسعار الأسهم وعدد الأسهم من Yahoo Finance، والقيمة السوقية حاصل ضربهما، وأسعار الصرف من نفس المصدر، وآخر تحديث ${ARD(d.as_of)}. مفيش تقدير ولا رقم مكتوب بالإيد في الجدول. تقييمات الشركات المقفولة من التقارير المذكورة جنب كل رقم بتاريخها. الأرقام بتتغيّر مع السوق، والصفحة بتتحدّث تلقائيًا كل يوم.</div>`;
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'أكبر شركات الذكاء الاصطناعي بالقيمة السوقية',
    numberOfItems: d.companies.length,
    itemListElement: d.companies.slice(0, 20).map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name })),
  };
  return page({
    title: `أكبر شركات الذكاء الاصطناعي بالقيمة السوقية — محدّث ${ARD(d.as_of)} | TD بالعربي`,
    desc: `ترتيب ${AR(d.companies.length)} شركة ذكاء اصطناعي بالقيمة السوقية من البورصة، محدّث يوميًا، مع تقييمات الشركات المقفولة وتاريخها ومصدرها.`,
    canonical: BASE + '/ai/companies/', body, jsonld,
  });
}

// ---------- main ----------
const args = process.argv.slice(2);
const data = rj(DATA, { companies: [], private: [] });
if (args.includes('--check')) {
  console.log(JSON.stringify({ companies: data.companies.length, as_of: data.as_of, top: data.companies[0] && data.companies[0].name }));
  process.exit(0);
}
if (args.includes('--fetch')) await fetchAll();
const d = rj(DATA, { companies: [], private: [] });
if (!d.companies.length) { console.error('[companies] no data'); process.exit(1); }
if (args.includes('--build')) {
  fs.mkdirSync('ai/companies', { recursive: true });
  fs.writeFileSync('ai/companies/index.html', companiesPage(d));
  const pagesFile = path.join(DATA_DIR, 'pages.json');
  const existing = rj(pagesFile, []);
  const keep = (Array.isArray(existing) ? existing : []).filter(p => !String(p).startsWith('/ai/companies'));
  fs.writeFileSync(pagesFile, JSON.stringify([...keep, '/ai/companies/'], null, 1) + '\n');
  console.log(`[companies] built /ai/companies/ with ${d.companies.length} listed + ${d.private.length} private`);
}
