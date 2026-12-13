// قسم العملات الرقمية: جدول أسعار حي + ملخص السوق.
// المصدر: CoinGecko API العام (مجاني، بدون مفتاح). السكربت بيسحب لقطة ويبني الصفحة،
// والصفحة نفسها بتحدّث الأرقام من نفس المصدر كل دقيقة وهي مفتوحة عند الزائر.
// مفيش سعر مكتوب بالإيد ولا تحويل عملات.
// Usage: node scripts/crypto-prices.mjs [--fetch] [--build] [--check]
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://td-arabi.com';
const API = 'https://api.coingecko.com/api/v3';
const DATA_DIR = 'data/crypto';
const DATA = path.join(DATA_DIR, 'markets.json');
const UA = 'TDArabiBot/1.0 (+https://td-arabi.com)';
const AS_OF = new Date().toISOString().slice(0, 10);
const MIN_COINS = 50;

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const ARD = d => { const [y, m, dd] = String(d).split('-').map(Number); return y ? `${AR(dd)} ${MONTHS[m - 1]} ${AR(y)}` : ''; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// أسماء العملات المشهورة بالعربي؛ الباقي بيتعرض باسمه الإنجليزي زي ما المصدر بيسميه.
const NAMES_AR = {
  bitcoin: 'بيتكوين', ethereum: 'إيثريوم', tether: 'تيثر', 'usd-coin': 'يو إس دي كوين', binancecoin: 'بي إن بي',
  ripple: 'ريبل', solana: 'سولانا', 'usd1-wlfi': 'يو إس دي ١', dogecoin: 'دوجكوين', cardano: 'كاردانو', tron: 'ترون',
  'staked-ether': 'إيثريوم ستيكد', chainlink: 'تشين لينك', avalanche: 'أفالانش', sui: 'سوي', 'wrapped-bitcoin': 'بيتكوين مغلف',
  litecoin: 'لايتكوين', polkadot: 'بولكادوت', 'bitcoin-cash': 'بيتكوين كاش', uniswap: 'يونيسواب', stellar: 'ستيلر',
  'ethena-usde': 'إيثينا يو إس دي إي', 'hedera-hashgraph': 'هيديرا', 'shiba-inu': 'شيبا إينو', near: 'نير',
  monero: 'مونيرو', 'the-open-network': 'تون كوين', 'paypal-usd': 'باي بال يو إس دي', 'dai': 'داي', 'pepe': 'بيبي',
  'world-liberty-financial': 'دبليو إل إف آي', aptos: 'أبتوس', 'internet-computer': 'إنترنت كمبيوتر', bittensor: 'بيتنسور',
};
const STABLE = new Set(['tether', 'usd-coin', 'usd1-wlfi', 'dai', 'paypal-usd', 'ethena-usde', 'first-digital-usd', 'usds', 'true-usd', 'frax']);

async function getJson(url) {
  for (let i = 1; i <= 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 429) { await sleep(8000 * i); continue; }
    throw new Error(`HTTP ${r.status} ${url}`);
  }
  throw new Error('rate limited');
}

async function fetchAll() {
  const markets = await getJson(`${API}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h,7d&sparkline=false`);
  const glob = await getJson(`${API}/global`);
  if (!Array.isArray(markets) || markets.length < MIN_COINS) throw new Error(`only ${markets && markets.length} coins - source looks broken, keeping last good data`);
  const coins = markets.map(c => ({
    id: c.id,
    symbol: String(c.symbol || '').toUpperCase(),
    name: NAMES_AR[c.id] || c.name,
    name_en: c.name,
    rank: c.market_cap_rank,
    price: c.current_price,
    ch24: c.price_change_percentage_24h_in_currency != null ? c.price_change_percentage_24h_in_currency : c.price_change_percentage_24h,
    ch7: c.price_change_percentage_7d_in_currency,
    mcap: c.market_cap,
    vol: c.total_volume,
    ath: c.ath,
    ath_change: c.ath_change_percentage,
    stable: STABLE.has(c.id),
  })).filter(c => c.price > 0);
  if (coins.length < MIN_COINS) throw new Error('too few coins after filtering');
  const g = glob.data || {};
  const out = {
    as_of: AS_OF,
    fetched_at: new Date().toISOString(),
    global: {
      mcap: g.total_market_cap && g.total_market_cap.usd,
      vol: g.total_volume && g.total_volume.usd,
      btc_dom: g.market_cap_percentage && g.market_cap_percentage.btc,
      eth_dom: g.market_cap_percentage && g.market_cap_percentage.eth,
      coins: g.active_cryptocurrencies,
    },
    coins,
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA, JSON.stringify(out, null, 1) + '\n');
  console.log(`[crypto] ${coins.length} coins, BTC $${coins[0].price}, total cap $${(out.global.mcap / 1e12).toFixed(2)}T`);
}

// ---------- page ----------
const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
const headPart = shell.slice(0, shell.indexOf('<main'));
const footPart = shell.slice(shell.indexOf('<footer'));
const CSS = `<style>
.cr-lead{font-size:1.05rem;line-height:1.9;color:#1e293b}
.cr-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:18px 0}
.cr-grid>div{border:1px solid #e5e7eb;border-radius:12px;padding:12px;background:#fff;text-align:center}
.cr-grid b{display:block;font-size:1.12rem;color:#0f172a}
.cr-grid span{font-size:.8rem;color:#64748b}
.cr-t{width:100%;border-collapse:collapse;margin:14px 0;font-size:.95rem;background:#fff}
.cr-t th,.cr-t td{border:1px solid #cbd5e1;padding:9px 11px;text-align:right;vertical-align:top}
.cr-t th{background:#0b1530;color:#fff;font-weight:700}
.cr-t tbody tr:nth-child(even){background:#f8fafc}
.cr-t td.num{white-space:nowrap;font-weight:700;font-variant-numeric:tabular-nums}
.cr-w{overflow-x:auto}
.cr-up{color:#047857;font-weight:700}.cr-down{color:#b91c1c;font-weight:700}
.cr-note{font-size:.85rem;color:#64748b;margin:8px 0 18px;line-height:1.8}
.cr-pill{display:inline-block;padding:2px 9px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:.78rem;font-weight:700;margin:0 0 0 4px}
.cr-live{display:inline-flex;align-items:center;gap:6px;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0}
.cr-dot{width:7px;height:7px;border-radius:50%;background:#10b981;display:inline-block;animation:crpulse 1.8s infinite}
@keyframes crpulse{0%,100%{opacity:1}50%{opacity:.25}}
.cr-two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.cr-src{margin-top:26px;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e5e7eb;font-size:.86rem;color:#475569;line-height:1.8}
.cr-warn{padding:12px 14px;border-radius:12px;background:#fff7ed;border-right:4px solid #f97316;font-size:.9rem;line-height:1.8}
@media(max-width:700px){.cr-grid{grid-template-columns:repeat(2,1fr)}.cr-two{grid-template-columns:1fr}.cr-hide-sm{display:none}}
</style>`;
function page({ title, desc, canonical, body, jsonld }) {
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${canonical}">`);
  if (!/href="\/ai\/"/.test(h)) h = h.replace('<a href="/guides/">أدلة</a>', '<a href="/ai/">ذكاء اصطناعي</a><a href="/guides/">أدلة</a>');
  if (!/href="\/crypto\/"/.test(h)) h = h.replace('<a href="/guides/">أدلة</a>', '<a href="/crypto/">عملات رقمية</a><a href="/guides/">أدلة</a>');
  if (!/js\/pwa\.js/.test(h)) h = h.replace('</head>', '<script src="/js/pwa.js" defer></script>\n</head>');
  if (!/rel="manifest"/.test(h)) h = h.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#ffffff">\n<meta name="color-scheme" content="light dark">\n</head>');
  const ld = jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : '';
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:1000px;margin:0 auto">${CSS}${body}\n${ld}</div></div></main>\n` + footPart;
}

const fmtPrice = p => {
  if (p >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (p >= 1) return p.toFixed(2);
  if (p >= 0.01) return p.toFixed(4);
  if (p >= 0.0001) return p.toFixed(6);
  return p.toPrecision(4);
};
const money = n => {
  if (!n && n !== 0) return '—';
  if (n >= 1e12) return `${AR((n / 1e12).toFixed(2))} تريليون $`;
  if (n >= 1e9) return `${AR((n / 1e9).toFixed(n >= 1e11 ? 0 : 1))} مليار $`;
  if (n >= 1e6) return `${AR((n / 1e6).toFixed(0))} مليون $`;
  return `${AR(Math.round(n))} $`;
};
const chCell = (v) => v == null ? '<span style="color:#94a3b8">—</span>' : `<span class="${v >= 0 ? 'cr-up' : 'cr-down'}">${v >= 0 ? '▲' : '▼'} ${AR(Math.abs(v).toFixed(2))}%</span>`;
const row = (c) => `<tr>
<td class="num">${c.rank ? AR(c.rank) : '—'}</td>
<td><b>${esc(c.name)}</b> <span style="color:#64748b;font-size:.85rem">${esc(c.symbol)}</span></td>
<td class="num" id="p-${esc(c.id)}">${AR(fmtPrice(c.price))} $</td>
<td class="num" id="c24-${esc(c.id)}">${chCell(c.ch24)}</td>
<td class="num cr-hide-sm" id="c7-${esc(c.id)}">${chCell(c.ch7)}</td>
<td class="num cr-hide-sm">${money(c.mcap)}</td>
<td class="num cr-hide-sm">${money(c.vol)}</td></tr>`;

// آخر أخبار الكريبتو من نفس خط نشر الموقع (تصنيف crypto)، تظهر هنا كملخص والباقي في الفيد العادي.
function newsBlock(d) {
  let arts = [];
  try { arts = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8')); } catch { arts = []; }
  if (!Array.isArray(arts)) arts = arts.articles || [];
  const list = arts.filter(a => a && a.category === 'crypto' && a.status !== 'draft' && a.path).slice(0, 6);
  if (!list.length) return '<p class="cr-note">لسه مفيش أخبار عملات منشورة. الأخبار بتنزل في الفيد العادي بتصنيف «عملات رقمية» — من ٣ لـ٤ أخبار في اليوم، والباقي بيتلخص هنا.</p>';
  return `<ul style="line-height:2;padding-inline-start:20px">${list.map(a => `<li><a href="${esc(a.path)}">${esc(a.title)}</a> <span style="color:#64748b;font-size:.85rem">· ${ARD(String(a.date || '').slice(0, 10))}</span></li>`).join('')}</ul>`;
}

function cryptoPage(d) {
  const top = d.coins.slice(0, 25);
  const stables = d.coins.filter(c => c.stable).slice(0, 8);
  const movers = d.coins.filter(c => c.ch24 != null && c.rank && c.rank <= 100);
  const up = movers.slice().sort((a, b) => b.ch24 - a.ch24).slice(0, 5);
  const down = movers.slice().sort((a, b) => a.ch24 - b.ch24).slice(0, 5);
  const g = d.global || {};
  const btc = d.coins.find(c => c.id === 'bitcoin');
  const moversTable = (list, title) => `<div><h3 style="margin:14px 0 6px">${title}</h3><div class="cr-w"><table class="cr-t"><tbody>${list.map(c => `<tr><td><b>${esc(c.name)}</b> <span style="color:#64748b;font-size:.85rem">${esc(c.symbol)}</span></td><td class="num">${AR(fmtPrice(c.price))} $</td><td class="num">${chCell(c.ch24)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const body = `<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › عملات رقمية</nav>
<h1>أسعار العملات الرقمية اليوم — جدول حي</h1>
<p style="margin:0 0 10px"><span class="cr-pill cr-live"><span class="cr-dot"></span> مباشر</span><span class="cr-pill" id="crStamp">آخر قراءة: ${ARD(d.as_of)}</span></p>
<p class="cr-lead">جدول أسعار العملات الرقمية بالدولار، مرتب بالقيمة السوقية. الأرقام بتتحدّث لوحدها كل دقيقة طول ما الصفحة مفتوحة عندك، ولو النت قطع بتفضل آخر قراءة ظاهرة مع وقتها. المصدر بيانات CoinGecko المجانية، ومفيش سعر أو تحويل مكتوب بالإيد.</p>
<div class="cr-grid">
<div><b>${money(g.mcap)}</b><span>إجمالي القيمة السوقية</span></div>
<div><b>${money(g.vol)}</b><span>حجم التداول ٢٤ ساعة</span></div>
<div><b>${g.btc_dom ? AR(g.btc_dom.toFixed(1)) + '%' : '—'}</b><span>هيمنة بيتكوين</span></div>
<div><b>${btc ? AR(fmtPrice(btc.price)) + ' $' : '—'}</b><span>سعر بيتكوين</span></div>
</div>
<h2>أسعار العملات الرقمية دلوقتي</h2>
<div class="cr-w"><table class="cr-t" id="crTable"><thead><tr><th>#</th><th>العملة</th><th>السعر</th><th>٢٤ ساعة</th><th class="cr-hide-sm">٧ أيام</th><th class="cr-hide-sm">القيمة السوقية</th><th class="cr-hide-sm">حجم ٢٤ س</th></tr></thead><tbody>${top.map(row).join('')}</tbody></table></div>
<p class="cr-note" id="crState">الأسعار بالدولار الأمريكي، والتغيّر نسبة مئوية عن ٢٤ ساعة و٧ أيام. الأرقام بتتحدّث تلقائيًا كل دقيقة من CoinGecko.</p>
<h2>العملات المستقرة</h2>
<p>العملات المستقرة مربوطة بالدولار، فسعرها المفروض يفضل قريب من ١ $. أي انحراف ملحوظ معناه ضغط في السوق أو مشكلة في العملة نفسها.</p>
<div class="cr-w"><table class="cr-t"><thead><tr><th>#</th><th>العملة</th><th>السعر</th><th>٢٤ ساعة</th><th>القيمة السوقية</th></tr></thead><tbody>${stables.map(c => `<tr><td class="num">${c.rank ? AR(c.rank) : '—'}</td><td><b>${esc(c.name)}</b> <span style="color:#64748b;font-size:.85rem">${esc(c.symbol)}</span></td><td class="num">${AR(fmtPrice(c.price))} $</td><td class="num">${chCell(c.ch24)}</td><td class="num">${money(c.mcap)}</td></tr>`).join('')}</tbody></table></div>
<h2>الأكثر حركة في ٢٤ ساعة</h2>
<div class="cr-two">${moversTable(up, 'أعلى ارتفاع')}${moversTable(down, 'أعلى انخفاض')}</div>
<p class="cr-note">الحركة محسوبة بين أكبر ١٠٠ عملة بالقيمة السوقية بس، عشان العملات الصغيرة اللي بتتحرك ٣٠٠% في يوم متغطيش على السوق الحقيقي.</p>
<h2>إزاي تقرا الجدول</h2>
<ul style="line-height:2;padding-inline-start:20px">
<li><b>القيمة السوقية</b> = سعر العملة × عدد الوحدات المتداولة. هي المقياس اللي بيحدد ترتيب العملات.</li>
<li><b>حجم التداول</b> هو قيمة اللي اتداول في ٢٤ ساعة. حجم كبير مقارنة بالقيمة السوقية معناه سيولة عالية وحركة سريعة.</li>
<li><b>هيمنة بيتكوين</b> نسبة قيمة بيتكوين من إجمالي السوق. لما تزيد، الفلوس بتميل لبيتكوين وبتبعد عن العملات الأصغر.</li>
<li>سعر العملة لحظة بلحظة مش مؤشر على قيمتها: العملة اللي نزلت ٩٠% من أعلى سعر ليها ممكن تكون مشروع شغال، وممكن تكون مشروع ميت. راجع المشروع قبل أي قرار.</li>
</ul>
<p class="cr-warn"><b>تنويه:</b> الصفحة دي معلومات وأسعار بس، مش نصيحة استثمارية. العملات الرقمية عالية المخاطر وممكن تفقد قيمتها كلها، والأسعار بتتغيّر في ثواني.</p>
<h2>آخر أخبار العملات الرقمية</h2>
${newsBlock(d)}
<h2>اقرأ كمان</h2>
<ul style="line-height:2;padding-inline-start:20px">
<li><a href="/ai/">قسم الذكاء الاصطناعي</a> — النماذج وأسعارها وبنشماركها.</li>
<li><a href="/ai/companies/">أكبر شركات الذكاء الاصطناعي بالقيمة السوقية</a>.</li>
<li><a href="/news/">آخر الأخبار</a>.</li>
</ul>
<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.05rem">تابع أخبار التقنية والعملات الرقمية على تيليجرام</b><br><span style="font-size:.9rem;opacity:.92">أول ما يحصل حاجة في السوق.</span><br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:9px 24px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div>
<div class="cr-src"><b>المصدر:</b> بيانات CoinGecko API المجانية (أسعار وقيمة سوقية وحجم تداول)، وآخر قراءة على السيرفر ${ARD(d.as_of)}. التحديث التلقائي في المتصفح من نفس المصدر كل ٦٠ ثانية. الأسعار استرشادية وقد تختلف عن أسعار منصات التداول بلحظات.</div>
<script>
(function(){
var API='https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h,7d&sparkline=false';
var AR=function(n){return String(n).replace(/[0-9]/g,function(d){return '٠١٢٣٤٥٦٧٨٩'[d]})};
function fmt(p){if(p>=1000)return p.toLocaleString('en-US',{maximumFractionDigits:2});if(p>=1)return p.toFixed(2);if(p>=0.01)return p.toFixed(4);if(p>=0.0001)return p.toFixed(6);return p.toPrecision(4)}
function ch(v){if(v==null)return '<span style="color:#94a3b8">—</span>';return '<span class="'+(v>=0?'cr-up':'cr-down')+'">'+(v>=0?'▲':'▼')+' '+AR(Math.abs(v).toFixed(2))+'%</span>'}
var stamp=document.getElementById('crStamp'),state=document.getElementById('crState');
function tick(){
 fetch(API,{headers:{Accept:'application/json'}}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(list){
  var n=0;
  list.forEach(function(c){
   var p=document.getElementById('p-'+c.id),c24=document.getElementById('c24-'+c.id),c7=document.getElementById('c7-'+c.id);
   if(p){p.textContent=AR(fmt(c.current_price))+' $';n++;}
   if(c24)c24.innerHTML=ch(c.price_change_percentage_24h_in_currency!=null?c.price_change_percentage_24h_in_currency:c.price_change_percentage_24h);
   if(c7)c7.innerHTML=ch(c.price_change_percentage_7d_in_currency);
  });
  var t=new Date().toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'});
  stamp.textContent='آخر تحديث: '+t;state.textContent='الأرقام محدّثة لحظيًا من CoinGecko — '+n+' عملة.';
 }).catch(function(){state.textContent='تعذّر التحديث اللحظي دلوقتي، والأرقام المعروضة من آخر قراءة سليمة.';});
}
setInterval(function(){if(!document.hidden)tick()},60000);
setTimeout(tick,2500);
document.addEventListener('visibilitychange',function(){if(!document.hidden)tick()});
})();
</script>`;
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'WebPage', name: 'أسعار العملات الرقمية اليوم',
    url: BASE + '/crypto/', dateModified: d.fetched_at || d.as_of,
  };
  return page({
    title: 'أسعار العملات الرقمية اليوم — جدول حي بالدولار | TD بالعربي',
    desc: 'أسعار بيتكوين وإيثريوم وأكبر العملات الرقمية بالدولار مع التغيّر في ٢٤ ساعة و٧ أيام والقيمة السوقية، جدول بيتحدّث كل دقيقة.',
    canonical: BASE + '/crypto/', body, jsonld,
  });
}

// ---------- main ----------
const args = process.argv.slice(2);
if (args.includes('--fetch')) await fetchAll();
const d = rj(DATA, { coins: [] });
if (args.includes('--check')) { console.log(JSON.stringify({ coins: d.coins.length, as_of: d.as_of, btc: d.coins[0] && d.coins[0].price })); process.exit(0); }
if (!d.coins || d.coins.length < MIN_COINS) { console.error('[crypto] no data'); process.exit(1); }
if (args.includes('--build')) {
  fs.mkdirSync('crypto', { recursive: true });
  fs.writeFileSync('crypto/index.html', cryptoPage(d));
  fs.writeFileSync(path.join(DATA_DIR, 'pages.json'), JSON.stringify(['/crypto/'], null, 1) + '\n');
  console.log(`[crypto] built /crypto/ with ${d.coins.length} coins`);
}
