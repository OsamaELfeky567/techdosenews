// Phone pages: price ranges (Egypt/Saudi/UAE) from retailer data + official specs. Usage: node scripts/phones.mjs --prices | --build
// Prices: light requests (1 s pause), identified bot UA, robots-allowed URLs only (product pages / public product JSON / sitemaps). Retailer names stay in data/phones/prices.json (internal), never on pages.
import fs from 'fs';
const UA = 'Mozilla/5.0 (compatible; TDArabi Bot/2.0; +https://td-arabi.com)';
const BASE = 'https://td-arabi.com';
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
// Sanity: drop repeated-digit sentinel prices (e.g. 111111) and outliers far from the median of the same product's variants.
const sane = arr => { let v = arr.filter(x => !/^(\d)\1{3,}$/.test(String(Math.round(x)))); if (v.length >= 3) { const s = [...v].sort((a, b) => a - b), med = s[Math.floor(s.length / 2)]; v = v.filter(x => x <= med * 2.2 && x >= med / 2.2); } return v; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
const site = rj('data/site.json', {});
const models = rj('data/phones/models.json', []);
// Cellular network (4G/5G) per model, copied from the maker's own product page (main, 20 Dec 2026). A model that is
// not in this file has no verified network: nothing is inferred to fill the gap, and no page shows a network row or a
// network question for it. Each entry keeps the exact page it came from and the line that proves it.
const NET = rj('data/phones/network.json', {});
const netRec = m => ((NET.models || {})[m.slug]) || null;
const netVerified = m => { const r = netRec(m); return r && r.net ? r.net : ''; };
const today = new Date(Date.now() + 2 * 36e5).toISOString().slice(0, 10); // Cairo date (approx, UTC+2)

async function priceOne(spec) {
  if (spec.type === 'dream2000') {
    const j = JSON.parse(await get(`https://dream2000.com/products/${spec.handle}.js`));
    const v = sane((j.variants || []).filter(x => x.available).map(x => x.price / 100).filter(x => x > 1000));
    if (!v.length) return null;
    return { currency: 'EGP', min: Math.min(...v), max: Math.max(...v), n: v.length, source: 'dream2000.com' };
  }
  if (spec.type === 'dubaiphone') {
    const h = await get(`https://dubaiphone.ae/phones/${spec.path}`);
    for (const m of h.matchAll(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
      let d; try { d = JSON.parse(m[1]); } catch { continue; }
      for (const g of (d['@graph'] || [d])) if (g['@type'] === 'Product' && g.offers && /InStock/.test(g.offers.availability || '')) {
        const o = g.offers, lo = +(o.lowPrice ?? o.price), hi = +(o.highPrice ?? o.price);
        if (lo > 0 && hi >= lo) return { currency: 'AED', min: lo, max: hi, n: o.offerCount || 1, source: 'dubaiphone.ae' };
      }
    }
    return null;
  }
  if (spec.type === 'extra') {
    const v = [];
    for (const u of spec.urls) {
      try {
        const h = await get(u);
        for (const m of h.matchAll(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
          let d; try { d = JSON.parse(m[1]); } catch { continue; }
          const o = d.offers; if (d['@type'] === 'Product' && o && /InStock/.test(o.availability || '') && +o.price > 0) { v.push(+o.price); break; }
        }
      } catch {}
      await sleep(1000);
    }
    if (!v.length) return null;
    v.splice(0, v.length, ...sane(v)); if (!v.length) return null;
    return { currency: 'SAR', min: Math.min(...v), max: Math.max(...v), n: v.length, source: 'extra.com' };
  }
  return null;
}

async function prices() {
  const out = rj('data/phones/prices.json', { as_of: today, models: {} });
  out.as_of = today;
  for (const m of models) {
    out.models[m.slug] = out.models[m.slug] || {};
    for (const [cc, spec] of Object.entries(m.prices || {})) {
      let r = null;
      try { r = await priceOne(spec); } catch (e) { console.error('price fail', m.slug, cc, e.message); r = undefined; }
      if (r === undefined) continue; // fetch error: keep previous record (its own date shows its age)
      if (r) out.models[m.slug][cc] = { ...r, date: today }; else delete out.models[m.slug][cc]; // no in-stock data: country skipped
      await sleep(1000);
    }
  }
  fs.writeFileSync('data/phones/prices.json', JSON.stringify(out, null, 1) + '\n');
  console.log(JSON.stringify(out.models));
}

// ---------- pages ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const CT = { EG: ['مصر', 'جنيه مصري'], SA: ['السعودية', 'ريال سعودي'], AE: ['الإمارات', 'درهم إماراتي'] };
const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
const headPart = shell.slice(0, shell.indexOf('<main'));
const footPart = shell.slice(shell.indexOf('<footer'));
function page({ title, desc, path, body, head = '', dropShellSchema = false }) {
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${BASE}${path}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${BASE}${path}">`);
  // PWA + dark-mode bootstrap, kept here so a shell change can never drop it from phone pages
  if (!/js\/pwa\.js/.test(h)) h = h.replace('</head>', '<script src="/js/pwa.js" defer></script>\n</head>');
  if (!/rel="manifest"/.test(h)) h = h.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#ffffff">\n<meta name="color-scheme" content="light dark">\n</head>');
  // the shell carries a CollectionPage schema written for the news category pages ("أخبار ألعاب"); on a phone
  // comparison it describes the wrong thing, so the answer pages drop it before adding their own
  if (dropShellSchema) h = h.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  if (head) h = h.replace('</head>', `${head}\n</head>`);
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:900px;margin:0 auto">${body}<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.1rem">📲 تابع أسعار الهواتف وأخبارها على تيليجرام</b><br><span style="font-size:.92rem;opacity:.92">أسعار محدثة وأحدث الإطلاقات في قناة واحدة.</span><br><a href="${(site.telegram_links && site.telegram_links.phones) || 'https://t.me/TDArabi_News'}" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:10px 26px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div></div></div></main>\n` + footPart;
}
const CSS = `<style>.pt{width:100%;border-collapse:collapse;margin:14px 0;font-size:1rem}.pt th,.pt td{border:1px solid #cbd5e1;padding:10px;text-align:right;vertical-align:top}.pt th{background:#0b1530;color:#fff}.pt td:first-child{font-weight:700;background:rgba(14,165,233,.08);width:26%}.pn{font-size:.85rem;color:#64748b;margin:6px 0 18px}.pw{overflow-x:auto}</style>`;
// 19 Dec 2026 (owner via main): a model page and a price article were answering the same query with the same
// words. The page keeps the price-table framing and points at the article, so one query has one main answer
// and the richer page is still the one people land on from here.
const priceArticleFor = (() => {
  let idx = [];
  try { idx = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8')) || []; } catch { idx = []; }
  const map = new Map();
  for (const a of (Array.isArray(idx) ? idx : [])) {
    const m0 = String(a.facts_source || '').match(/\/phones\/([a-z0-9-]+)\/$/i);
    if (!m0 || !a.path) continue;
    const prev = map.get(m0[1]);
    if (!prev || String(a.date || '') > String(prev.date || '')) map.set(m0[1], { title: a.title, path: a.path, date: a.date });
  }
  return (slug) => map.get(slug) || null;
})();
const SPEC_ROWS = [['screen', 'الشاشة'], ['chip', 'المعالج'], ['ram', 'الرام'], ['storage', 'السعات'], ['network', 'الشبكة'], ['camera', 'الكاميرا الخلفية'], ['front', 'الكاميرا الأمامية'], ['battery', 'البطارية'], ['charging', 'الشحن'], ['weight', 'الوزن'], ['thickness', 'السماكة'], ['water', 'مقاومة الماء'], ['os', 'النظام']];
// Storage only (owner via main, 19 Dec 2026): best-sellers.json takes its RAM from store listing rows, not from
// the manufacturer, so A37 is filed as 12 GB while Samsung lists 6 or 8. RAM and every other spec come from the
// company's own page in the specs table below; the price line only names the capacity it is quoting.
const variantOf = p => {
  if (!p) return '';
  const cap = p.storage ? ` — نسخة ${AR(p.storage)} جيجا` : '';
  // owner via main, 19 Dec 2026: a price is never a bare number - it says how many offers it stands on
  const n = (p.offers && p.offers > 1) ? ` — بين ${AR(p.offers)} عروض` : '';
  return cap + n;
};
const priceCell = (p, cc) => !p ? '<span style="color:#64748b">لا توجد بيانات موثوقة حاليًا</span>' : ((p.min === p.max ? `${AR(fmt(p.min))} ${CT[cc][1]}` : `يتراوح من ${AR(fmt(p.min))} إلى ${AR(fmt(p.max))} ${CT[cc][1]}${p.avg ? ` (المتوسط ${AR(fmt(p.avg))})` : ''}`) + `<span style="font-size:.85rem;color:#475569">${variantOf(p)}</span>`);
const ARD = d => { const [y, m, dd] = d.split('-').map(Number); return AR(dd) + ' ' + ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'][m - 1] + ' ' + AR(y); };
const NOTE = d => `<p class="pn">الأسعار من متاجر رئيسية في كل بلد (في مصر: أعلى وأقل سعر بين المتاجر المصرية ومتوسطهما)، بتاريخ ${ARD(d)}، وهي تتغير حسب السعة واللون والعروض. تحقق من سعر الشراء النهائي قبل الدفع. المواصفات من الصفحة الرسمية للشركة المصنعة وقد تختلف بين الأسواق.</p>`;
// ---------- best sellers: which models are selling, and which comparison covers them ----------
const BS = rj('data/phones/best-sellers.json', { as_of: today, items: [] });
const bsItems = Array.isArray(BS.items) ? BS.items : [];
const bsIndex = new Map(bsItems.map((r, i) => [r.key, { rank: i + 1, ...r }]));
const VERDICTS = rj('data/phones/verdicts.json', {});
const PRICES = rj('data/phones/prices.json', { as_of: today, models: {} });
// 19 Dec 2026: models.json and the daily best-seller scrape key the same phone differently
// ("samsung|galaxy a07|128" against "samsung|galaxy a07 4g|128"), so 31 of 38 models missed the exact key and
// their page said "no trusted price in Egypt" under a headline promising Egyptian prices. The exact key still
// wins; when it misses, the English name decides (all its words must be in the row's name).
const bsByTokens = m => {
  if (!m || !m.name_en) return null;
  const want = normName(m.name_en).split(' ').filter(w => w.length > 1);
  if (want.length < 2) return null;
  const exact = bsItems.find(r => normName(r.name_en) === normName(m.name_en));
  if (exact) return exact;
  // A row may carry extra words only when they are a connectivity marker ("4G", "5G"), never a model word:
  // without this, "iPhone 17 Pro" took the "iPhone 17 Pro Max" price.
  // Extra words are allowed only when they cannot change which phone it is: a connectivity marker or a
  // brand prefix. "Pro", "Max", "Ultra" or a storage size are not in this list on purpose.
  const VARIANT = new Set(['4g', '5g', 'lte', '4', '5', 'apple', 'samsung', 'honor', 'xiaomi', 'redmi', 'oppo', 'vivo', 'realme', 'infinix', 'tecno', 'google', 'oneplus', 'motorola', 'nokia', 'huawei', 'lenovo']);
  const hit = bsItems.find(r => {
    const have = normName(r.name_en).split(' ');
    return want.every(w => have.includes(w)) && have.filter(w => !want.includes(w)).every(w => VARIANT.has(w));
  });
  // go back through the index so the row carries its rank: the badge reads it, and an unranked row would
  // print "best seller number undefined"
  return hit ? (bsIndex.get(hit.key) || hit) : null;
};
// 19 Dec 2026: the best-seller keys lost the "galaxy" token (one row per phone now), so models.json's stored
// bs_key no longer matches and the exact lookup misses. The core tokens - brand and line words removed - are
// what identify the phone, and they survive either spelling.
const BS_CORE_DROP = new Set(['samsung', 'galaxy', 'apple', 'iphone', 'xiaomi', 'redmi', 'oppo', 'vivo', 'realme', 'honor', 'infinix', 'tecno', 'google', 'pixel', 'oneplus', 'huawei', 'nokia', 'motorola', 'lenovo', '4g', '5g', 'lte', '4', '5']);
const RAM_TOKEN = /^(2|3|4|6|8|12|16|18|24)g$/;   // "8G" in a listing name is RAM, not the model
const coreTokens = s => normName(s).split(' ').filter(w => w.length > 1 && !BS_CORE_DROP.has(w) && !RAM_TOKEN.test(w)).join(' ');
// brand family and connectivity are dropped from the core tokens, so they have to be checked separately:
// without this, "OnePlus 16" took an iPhone row and "A17 5G" took the 4G price.
const brandFam = b => { const x = String(b || '').toLowerCase().trim(); return ({ redmi: 'xiaomi', poco: 'xiaomi', mi: 'xiaomi' })[x] || x; };
const connOf = s => { const n = normName(s); return / 5g/.test(n) ? '5g' : (/ 4g/.test(n) ? '4g' : ''); };
const sameVariant = (m, r) => {
  const mb = brandFam(m.brand), rb = brandFam(r.brand);
  if (mb && rb && mb !== rb) return false;
  const mc = connOf(m.name_en || ''), rc = connOf(r.name_en || '');
  return !mc || mc === rc;
};
const bsByCore = m => {
  if (!m || !m.name_en) return null;
  const want = coreTokens(m.name_en);
  if (!want) return null;
  const hit = bsItems.find(r => coreTokens(r.name_en) === want);
  return hit ? (bsIndex.get(hit.key) || hit) : null;
};
const bsFor = m => (m && m.bs_key && bsIndex.get(m.bs_key)) || bsByTokens(m) || bsByCore(m);

// 19 Dec 2026 (owner via main): the build now owns bs_key. It used to be written by the price pipeline, which
// keys rows without the line name ("samsung|a37 5g|256"), so every stored key went stale and the pages lost
// their Egypt price. The build picks the row for each model: same core name, and a storage variant the model
// actually ships; among those, the row with the most offers (the most representative price).
// 19 Dec 2026: the best-seller list is capped at 40 models, so 25 of our 39 pages had no row at all and said
// "no trusted price" under a headline promising one. The daily Egypt scrape holds every offer, so when no
// best-seller row matches, the page is built from those offers - same rule: one storage variant, min-max-mean,
// and the number of offers it stands on.
// lazy on purpose: normName is declared further down, so reading the file at module load hit a TDZ error
// that the try/catch swallowed, and the fallback silently returned nothing.
let _egOffers = null;
function egOffers() {
  if (_egOffers) return _egOffers;
  try {
    const j = JSON.parse(fs.readFileSync('data/phones/egypt-prices.json', 'utf8'));
    _egOffers = { as_of: j.as_of || null, rows: (j.items || []).map(r => ({ ...r, _core: coreTokens(r.name_en || r.name_ar || '') })) };
  } catch { _egOffers = { as_of: null, rows: [] }; }
  return _egOffers;
}
function egFromOffers(m) {
  const OFFERS = egOffers();
  if (!m || !m.name_en || !OFFERS.rows.length) return null;
  const want = coreTokens(m.name_en);
  if (!want) return null;
  let rows = OFFERS.rows.filter(r => r._core === want && r.price > 0 && sameVariant(m, r));
  if (!rows.length) return null;
  const caps = (String((m.specs && m.specs.storage) || '').match(/\d+/g) || []).map(Number);
  const withCap = caps.length ? rows.filter(r => r.storage && caps.includes(+r.storage)) : [];
  if (withCap.length) rows = withCap;
  const byCap = new Map();
  for (const r of rows) { const c = r.storage || 0; if (!byCap.has(c)) byCap.set(c, []); byCap.get(c).push(r); }
  const group = [...byCap.values()].sort((a, b) => b.length - a.length)[0];
  const prices = group.map(r => +r.price).sort((a, b) => a - b);
  const sum = prices.reduce((a, b) => a + b, 0);
  return {
    currency: 'EGP', min: prices[0], max: prices[prices.length - 1],
    avg: Math.round(sum / prices.length), n: new Set(group.map(r => r.store)).size,
    offers: prices.length, date: OFFERS.as_of, source: 'offers',
    storage: group[0].storage || null,
  };
}
function bsKeyFor(m) {
  if (!m || !m.name_en) return null;
  const want = coreTokens(m.name_en);
  if (!want) return null;
  const cands = bsItems.filter(r => coreTokens(r.name_en) === want && sameVariant(m, r));
  if (!cands.length) return null;
  const caps = (String((m.specs && m.specs.storage) || '').match(/\d+/g) || []).map(Number);
  const allowed = cands.filter(r => !r.storage || !caps.length || caps.includes(+r.storage));
  const pool = allowed.length ? allowed : cands;
  const best = pool.slice().sort((a, b) => (b.offers || 0) - (a.offers || 0) || (b.stores || 0) - (a.stores || 0))[0];
  return best ? best.key : null;
}
// Egypt price: our own store scrape when we have it, otherwise the best-seller row (high/low/average across stores)
function egPrice(m, prices) {
  const own = (((prices || {}).models || {})[m.slug] || {}).EG;
  if (own) return own;
  const fromOffers = egFromOffers(m);
  if (fromOffers) return fromOffers;
  const b = bsFor(m);
  // 19 Dec 2026 (owner via main): the same model is sold as 128 and 256 GB at prices that differ by a quarter,
  // so a bare number reads as a wrong price. The row's storage travels with the price and is printed next to it.
  return b ? { currency: 'EGP', min: b.low, max: b.high, avg: b.avg, n: b.stores, offers: b.offers || b.stores || 1, date: BS.as_of, source: 'stores', storage: b.storage || null } : null;
}
// Saudi price for a phone page: read the daily Gulf scrape (data/phones/gulf-prices.json) and match the model
// by its English name tokens, so the Saudi row is real market data instead of an empty cell. The store name
// never leaves this file. When several variants match, the page shows the range and the average.
const GULF = (() => { try { return JSON.parse(fs.readFileSync('data/phones/gulf-prices.json', 'utf8')); } catch { return { items: [] }; } })();
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const GULF_ROWS = (GULF.items || []).map(r => ({ ...r, _n: normName(r.name) })).filter(r => r.price > 100);
function saFromGulf(m) {
  const want = normName(m.name_en).split(' ').filter(w => w.length > 1);
  if (want.length < 2) return null;
  const hits = GULF_ROWS.filter(r => want.every(w => r._n.split(' ').includes(w)));
  if (!hits.length) return null;
  const ps = hits.map(r => r.price).sort((a, b) => a - b);
  const sum = ps.reduce((a, b) => a + b, 0);
  return { currency: 'SAR', min: ps[0], max: ps[ps.length - 1], avg: Math.round(sum / ps.length), n: ps.length, date: GULF.as_of, source: 'gulf-daily' };
}
// owner via main, 19 Dec 2026: two numbers for the same phone on one page is worse than none. The badge carries
// the rank only; every price on the page comes from egPrice, so there is one price and one calculation.
const bsBadge = m => { const b = bsFor(m); return b ? `<p style="margin:0 0 16px;padding:12px 14px;border-radius:12px;background:#fff7ed;border-right:4px solid #f97316;font-size:.95rem">🔥 <b>الأكثر مبيعًا في مصر دلوقتي — رقم ${AR(b.rank)}</b> في ترتيب المتاجر. <a href="/prices/">شوف جدول الأسعار كامل</a></p>` : ''; };
const priceTable = (pr) => `<div class="pw"><table class="pt"><thead><tr><th>البلد</th><th>السعر</th></tr></thead><tbody>${['SA', 'EG', 'AE'].map(cc => `<tr><td>${CT[cc][0]}</td><td>${priceCell(pr?.[cc], cc)}</td></tr>`).join('')}</tbody></table></div>`;

function phonePage(m, prices, related) {
  const pr = prices.models[m.slug] || {};
  const eg = egPrice(m, prices);
  // the daily Gulf scrape is fresher than the stored SA spec row, so it wins when it has a match
  const sa = saFromGulf(m) || pr.SA || null;
  const all = { ...pr, ...(eg ? { EG: eg } : {}), ...(sa ? { SA: sa } : {}) };
  const n = m.name_ar;
  const ranges = ['SA', 'EG', 'AE'].filter(c => all[c]).map(c => `${CT[c][0]}: ${priceCell(all[c], c).replace(/<[^>]+>/g, '')}`).join('، ');
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › ${esc(n)}</nav>
<h1>أسعار ${esc(n)} في مصر والسعودية — محدثة يوميًا</h1>
${related.priceArticle ? `<p class="td-phone-more" style="margin:0 0 14px;padding:12px 14px;border-radius:12px;background:#eff6ff;border-right:4px solid #2563eb"><a href="${esc(related.priceArticle.path)}" style="font-weight:800;text-decoration:none">التفاصيل والتحليل الكامل عن ${esc(n)}</a> — السعر والمواصفات والتعليق التحريري.</p>` : ''}
${bsBadge(m)}
<p>${esc(n)} (${esc(m.name_en)}) من ${esc(m.brand)}${m.launch ? `، أُطلق في ${esc(m.launch)}` : ''}. ${ranges ? `أسعاره الحالية: ${esc(ranges)}.` : ''}</p>
<h2>السعر في السعودية ومصر والإمارات</h2>${priceTable(all)}${NOTE(prices.as_of)}
<h2>المواصفات</h2><div class="pw"><table class="pt"><tbody>${SPEC_ROWS.filter(([k]) => k !== 'network' || netVerified(m)).map(([k, l]) => `<tr><td>${l}</td><td>${specCell(m, k)}</td></tr>`).join('')}</tbody></table></div>
<p class="pn">المصدر: <a href="${esc(m.specs_source)}" rel="nofollow noopener" target="_blank">${esc(m.specs_source_name)}</a>، تمت المراجعة ${ARD(m.specs_checked)}.</p>
${related.cmp.length ? `<h2>مقارنات</h2><ul>${related.cmp.map(c => `<li><a href="${c.path}">${esc(c.title)}</a></li>`).join('')}</ul>` : ''}
${related.news.length ? `<h2>آخر الأخبار</h2><ul>${related.news.map(a => `<li><a href="${esc(a.url)}">${esc(a.title)}</a></li>`).join('')}</ul>` : ''}`;
  return page({ title: `أسعار ${n} في مصر والسعودية — محدثة يوميًا | TD بالعربي`, desc: `أسعار ${n} في مصر والسعودية بتاريخ ${ARD(prices.as_of)}، محدثة يوميًا من رصد أسعارنا، مع المواصفات الرسمية من الشركة المصنعة.`, path: `/phones/${m.slug}/`, body });
}

function verdict(a, b) {
  const num = (s, re) => { const x = String(s || '').match(re); return x ? +x[1] : null; };
  const out = [];
  const wa = num(a.specs.weight, /(\d+)/), wb = num(b.specs.weight, /(\d+)/);
  if (wa && wb && wa !== wb) out.push(`الأخف وزنًا: ${(wa < wb ? a : b).name_ar} (${wa < wb ? wa : wb} جرام مقابل ${wa < wb ? wb : wa} جرام).`);
  const ta = num(a.specs.thickness, /([\d.]+)/), tb = num(b.specs.thickness, /([\d.]+)/);
  if (ta && tb && ta !== tb) out.push(`الأنحف: ${(ta < tb ? a : b).name_ar} (${ta < tb ? ta : tb} مم مقابل ${ta < tb ? tb : ta} مم).`);
  return out;
}
// ── Answer-first block (owner via main, 19 Dec 2026): our pages answer the buying question in the first
// sentence, carry Product + FAQPage schema, and lead the table with the difference that decides the choice.
// Every number here is read from the same price and spec data the page already prints, so it moves with each
// rebuild instead of being typed by hand. Rolling out on five pages first.
const ANSWER_PAGES = new Set([
  'galaxy-a17-vs-oppo-a6x',
  'galaxy-a26-5g-vs-vivo-y31d',
  'galaxy-a27-5g-vs-vivo-y31d',
  'redmi-15c-vs-oppo-a6x',
  'honor-x7e-vs-galaxy-a17',
]);
const egAvg = p => (p ? (p.avg || (p.min && p.max ? Math.round((p.min + p.max) / 2) : p.min)) : null);
const mAh = s => { const x = String(s || '').match(/(\d{4})/); return x ? +x[1] : null; };
const bandOf = n => Math.round(n / 5000) * 5000;
const bandWords = b => `${AR(b / 1000)} ألف`;
const egText = p => (p.min === p.max ? `${AR(fmt(p.min))} جنيه` : `من ${AR(fmt(p.min))} إلى ${AR(fmt(p.max))} جنيه (المتوسط ${AR(fmt(egAvg(p)))})`);
function answerPick(a, b, ea, eb) {
  const pa = egAvg(ea), pb = egAvg(eb);
  if (!pa || !pb) return null;
  const ma = mAh(a.specs.battery), mb = mAh(b.specs.battery);
  const cheap = pa <= pb ? a : b;
  const cheapP = Math.min(pa, pb), dearP = Math.max(pa, pb);
  const gap = dearP - cheapP, pct = Math.round((gap / dearP) * 100);
  const cheapM = pa <= pb ? ma : mb, dearM = pa <= pb ? mb : ma;
  // the cheaper phone keeps the answer only when it is not giving away much battery; otherwise the answer
  // names the battery winner and says what it costs, because "أفضل" has to survive being quoted
  const batteryWin = (cheapM && dearM && dearM > cheapM * 1.1) ? (pa <= pb ? b : a) : cheap;
  return { cheap, cheapP, dearP, gap, pct, cheapM, dearM, batteryWin, ma, mb, pa, pb };
}
function answerSentence(a, b, ea, eb) {
  const k = answerPick(a, b, ea, eb);
  if (!k) return null;
  const band = bandWords(bandOf(k.dearP));
  const other = k.cheap === a ? b : a;
  const win = k.batteryWin;
  const winP = win === a ? k.pa : k.pb;
  const winM = win === a ? k.ma : k.mb;
  const loseM = win === a ? k.mb : k.ma;
  const lose = win === a ? b : a;
  // owner via main, 19 Dec 2026: the claim is scoped to the two phones on the page. "أفضل موبايل في حدود ٢٠ ألف"
  // from a page holding two models is a claim about the whole market, and it is not one this page can support.
  const parts = [];
  parts.push(`بين الاثنين، ${win.name_ar} أفضل قيمة في حدود ${band} جنيه في مصر`);
  if (win !== k.cheap) parts.push(`بطاريته أكبر (${AR(fmt(winM))} مقابل ${AR(fmt(loseM))} مللي أمبير) مقابل ${AR(fmt(k.gap))} جنيه زيادة في السعر`);
  else if (winM && loseM && winM >= loseM) parts.push(`أرخص من ${lose.name_ar} بـ${AR(fmt(k.gap))} جنيه (${AR(k.pct)}%) وبطارية أكبر: ${AR(fmt(winM))} مقابل ${AR(fmt(loseM))} مللي أمبير`);
  else parts.push(`أرخص من ${lose.name_ar} بـ${AR(fmt(k.gap))} جنيه (${AR(k.pct)}%)، وبطارية ${AR(fmt(winM || 0))} مقابل ${AR(fmt(loseM || 0))} مللي أمبير`);
  return { text: parts.join(': ') + '.', win, lose, k };
}
const faqPriceAnswer = (m, p) => (p
  ? `${m.name_ar} سعره في مصر ${egText(p)}${p.storage ? ` — نسخة ${AR(p.storage)} جيجا` : ''}${p.offers && p.offers > 1 ? ` — بين ${AR(p.offers)} عروض` : ''}، بتاريخ ${p.date ? ARD(p.date) : 'آخر تحديث'}.`
  : `${m.name_ar} مالوش سعر مرصود في مصر في آخر تحديث لجدول الأسعار.`);
function productSchema(m, p) {
  const price = egAvg(p);
  const o = { '@context': 'https://schema.org', '@type': 'Product', name: m.name_en, brand: { '@type': 'Brand', name: brandLabel(m.brand) }, url: `${BASE}/phones/${m.slug}/` };
  if (price) o.offers = { '@type': 'Offer', price, priceCurrency: 'EGP', availability: 'https://schema.org/InStock', url: `${BASE}/phones/${m.slug}/` };
  return o;
}
const schemaTag = o => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
// Network answers: a verified row names the maker's own page; a value that only comes from the model name says so,
// because those two claims are not the same thing to the person reading the page.
const nameNet = (m) => {
  const t = [m.name_en, m.name_ar, (m.keywords || []).join(' ')].filter(Boolean).join(' ');
  if (/\b5G\b/i.test(t)) return '5G';
  if (/\b4G\b/i.test(t)) return '4G';
  return '';
};
const netAnswer = (m, n) => {
  const what = n === '5G' ? 'بيدعم شبكات الجيل الخامس 5G' : 'بيدعم شبكات الجيل الرابع 4G، ومش بيدعم 5G';
  const src = netVerified(m) ? `حسب ${m.specs_source_name || 'صفحة الشركة المصنعة'}` : 'زي ما هو مكتوب في اسم الموديل';
  return `${m.name_ar} ${what}، ${src}.`;
};
const specCell = (m, k) => {
  if (k === 'network') { const n = netVerified(m); return n ? `${n}${n === '5G' ? ' — شبكات الجيل الخامس' : ' LTE — شبكات الجيل الرابع'}` : '—'; }
  return esc(m.specs[k] || '—');
};
const faqSchema = items => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) });
function comparePage(a, b, prices) {
  const ea = egPrice(a, prices), eb = egPrice(b, prices);
  const pa = { ...(prices.models[a.slug] || {}), ...(ea ? { EG: ea } : {}) };
  const pb = { ...(prices.models[b.slug] || {}), ...(eb ? { EG: eb } : {}) };
  const v = verdict(a, b);
  const vd = VERDICTS[`${a.slug}-vs-${b.slug}`] || null;
  const path = `/compare/${a.slug}-vs-${b.slug}/`;
  const key = `${a.slug}-vs-${b.slug}`;
  const ans = ANSWER_PAGES.has(key) ? answerSentence(a, b, ea, eb) : null;
  // FAQ on every comparison that has both Egyptian prices (main, 20 Dec 2026): the two questions people actually
  // ask, answered only from this page's own rows, visible in the page and mirrored in FAQPage schema. A model with
  // no Egyptian price row gets no price question - no question is invented to fill a schema. The network question
  // stands on its own row: it is asked whenever the model has a network value, whether or not a price row exists.
  const netOf = (m) => netVerified(m) || nameNet(m);
  const priceFaq = [];
  if (ea && eb) {
    const va = egAvg(ea), vb = egAvg(eb);
    const asOfTxt = ea.date ? ARD(ea.date) : (prices.as_of ? ARD(prices.as_of) : 'آخر تحديث');
    if (va && vb) {
      priceFaq.push([`إيه فرق السعر بين ${a.name_ar} و${b.name_ar} في مصر؟`,
        `${a.name_ar} ${egText(ea)}، و${b.name_ar} ${egText(eb)}. الفرق بينهم ${AR(fmt(Math.abs(va - vb)))} جنيه، والأرخص فيهم ${(va <= vb ? a : b).name_ar}، والأسعار من المتاجر المصرية بتاريخ ${asOfTxt}.`]);
    }
    // the network row is real data on its own, but it rides on the same price gate main set on 20 Dec: a page where
    // one model has no Egyptian price row still gets no FAQ block
    for (const m of [a, b]) {
      const n = netOf(m);
      if (n) priceFaq.push([`${m.name_ar} 4G ولا 5G؟`, netAnswer(m, n)]);
    }
  }
  // the row that decides the choice goes first: price gap and battery gap, the two things people actually pick on
  const decideRow = ans ? (() => {
    const k = ans.k;
    const aIsWin = ans.win.slug === a.slug;
    const cell = m => {
      const isWin = m.slug === ans.win.slug;
      const bits = [];
      if (m.slug === k.cheap.slug) bits.push(`أرخص بـ${AR(fmt(k.gap))} جنيه (${AR(k.pct)}%)`);
      else bits.push(`أغلى بـ${AR(fmt(k.gap))} جنيه`);
      const mm = mAh(m.specs.battery);
      if (mm) bits.push(`بطارية ${AR(fmt(mm))} مللي أمبير`);
      return `${bits.join(' · ')}${isWin ? ' <b style="color:#c62828">← الاختيار</b>' : ''}`;
    };
    return `<tr><td>الفرق اللي يحسم الاختيار</td><td>${cell(a)}</td><td>${cell(b)}</td></tr>`;
  })() : '';
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › <a href="/compare/">مقارنات</a> › مقارنة</nav>
<h1>مقارنة ${esc(a.name_ar)} مع ${esc(b.name_ar)}: المواصفات والسعر</h1>
${ans ? `<p style="margin:0 0 16px;padding:14px 16px;border-radius:12px;background:#f1f5f9;border-right:4px solid #c62828;font-size:1.06rem"><b>الإجابة باختصار:</b> ${esc(ans.text)}</p>` : ''}
<p>مقارنة بين <a href="/phones/${a.slug}/">${esc(a.name_ar)}</a> و<a href="/phones/${b.slug}/">${esc(b.name_ar)}</a> من حيث الشاشة والمعالج والكاميرا والبطارية والسعر في مصر والسعودية والإمارات. المواصفات من الصفحات الرسمية للشركتين.</p>
${bsBadge(a)}${bsBadge(b)}
<h2>جدول المقارنة</h2><div class="pw"><table class="pt"><thead><tr><th></th><th>${esc(a.name_ar)}</th><th>${esc(b.name_ar)}</th></tr></thead><tbody>${decideRow}${SPEC_ROWS.filter(([k]) => k !== 'network' || netVerified(a) || netVerified(b)).map(([k, l]) => `<tr><td>${l}</td><td>${specCell(a, k)}</td><td>${specCell(b, k)}</td></tr>`).join('')}${['EG', 'SA', 'AE'].map(cc => `<tr><td>السعر في ${CT[cc][0]}</td><td>${priceCell(pa[cc], cc)}</td><td>${priceCell(pb[cc], cc)}</td></tr>`).join('')}</tbody></table></div>${NOTE(prices.as_of)}
${vd ? `<h2>مين يكسب في إيه؟</h2>${vd.lead ? `<p>${esc(vd.lead)}</p>` : ''}<div class="pw"><table class="pt"><thead><tr><th>الفئة</th><th>الأفضل</th><th>ليه</th></tr></thead><tbody>${vd.rows.map(r => `<tr><td>${esc(r.label)}</td><td><b>${esc(r.winner === 'a' ? a.name_ar : r.winner === 'b' ? b.name_ar : 'متقارب')}</b></td><td>${esc(r.text)}</td></tr>`).join('')}</tbody></table></div><h2>الخلاصة</h2><p>${esc(vd.bottom)}</p>` : ''}
${v.length ? `<h2>أبرز الفروق</h2><ul>${v.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<p class="pn">المصادر: <a href="${esc(a.specs_source)}" rel="nofollow noopener" target="_blank">${esc(a.specs_source_name)}</a> · <a href="${esc(b.specs_source)}" rel="nofollow noopener" target="_blank">${esc(b.specs_source_name)}</a></p>`;
  // FAQ in the page and in schema, both generated from the same numbers; questions are phrased the way people
  // actually search them in Egypt, not as marketing headings
  const faq = ans ? [
    [`إيه أفضل موبايل في حدود ${bandWords(bandOf(ans.k.dearP))} جنيه في مصر؟`, ans.text],
    [`كام سعر ${a.name_ar} في مصر؟`, faqPriceAnswer(a, ea)],
    [`كام سعر ${b.name_ar} في مصر؟`, faqPriceAnswer(b, eb)],
    [`${a.name_ar} ولا ${b.name_ar}: أيهما أفضل؟`, `${ans.text} ${ans.k.cheapM && ans.k.dearM ? `البطارية: ${AR(fmt(ans.k.ma || 0))} مقابل ${AR(fmt(ans.k.mb || 0))} مللي أمبير.` : ''}`.trim()],
  ].concat(priceFaq) : priceFaq;
  const faqHtml = faq.length ? `<h2>أسئلة شائعة</h2>${faq.map(([q, t]) => `<h3 style="font-size:1.02rem;margin:16px 0 6px">${esc(q)}</h3><p>${esc(t)}</p>`).join('')}` : '';
  const head = (ea ? schemaTag(productSchema(a, ea)) : '') + (eb ? schemaTag(productSchema(b, eb)) : '') + (faq.length ? schemaTag(faqSchema(faq)) : '');
  return { path, title: `مقارنة ${a.name_ar} مع ${b.name_ar}: المواصفات والسعر`, html: page({ title: `مقارنة ${a.name_ar} مع ${b.name_ar}: المواصفات والسعر | TD بالعربي`, desc: ans ? ans.text.slice(0, 300) : `مقارنة ${a.name_en} و${b.name_en}: الشاشة والمعالج والكاميرا والبطارية والسعر في مصر والسعودية والإمارات.`, path, body: body + faqHtml, head, dropShellSchema: !!ans || faq.length > 0 }) };
}

const priceSummary = (pr) => ['EG', 'SA', 'AE'].filter(c => pr && pr[c])
  .map(c => `${CT[c][0]}: ${pr[c].min === pr[c].max ? AR(fmt(pr[c].min)) : 'من ' + AR(fmt(pr[c].min)) + ' إلى ' + AR(fmt(pr[c].max))} ${CT[c][1]}`).join(' · ');

function hubPhonesPage(prices, cmps) {
  const rows = models.map(m => {
    const pr = prices.models[m.slug] || {};
    const sum = priceSummary(pr);
    return `<tr><td><a href="/phones/${m.slug}/"><strong>${esc(m.name_ar)}</strong></a><div class="pn" style="margin:2px 0 0">${esc(m.name_en)}${m.launch ? ' · ' + esc(m.launch) : ''}</div></td><td>${sum ? esc(sum) : '<span style="color:#64748b">لا توجد بيانات موثوقة حاليًا</span>'}</td></tr>`;
  }).join('');
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/category/phones/">هواتف ذكية</a> › دليل الهواتف</nav>
<h1>دليل الهواتف الذكية: الأسعار والمواصفات في مصر والسعودية والإمارات</h1>
<p>صفحات مخصصة لكل هاتف: المواصفات الكاملة من الصفحة الرسمية للشركة المصنعة، ونطاق السعر الحالي في مصر والسعودية والإمارات، ومقارنات مباشرة بين الهواتف المتقاربة في الفئة.</p>
<p style="margin:14px 0;padding:14px 16px;border-radius:12px;background:#f1f5f9;border-right:4px solid #c62828"><b>أسعار الموبايلات في مصر:</b> جدول يومي بأسعار كل موديل وسعته في المتاجر الرسمية — <a href="/prices/">افتح جدول الأسعار</a></p>
<h2>الهواتف في الدليل</h2><div class="pw"><table class="pt"><thead><tr><th>الهاتف</th><th>نطاق السعر</th></tr></thead><tbody>${rows}</tbody></table></div>${NOTE(prices.as_of)}
${cmps.length ? `<h2>مقارنات مباشرة</h2><ul>${cmps.map(c => `<li><a href="${c.path}">${esc(c.title)}</a></li>`).join('')}</ul>` : ''}`;
  return page({ title: 'أسعار ومواصفات الهواتف في مصر والسعودية والإمارات | TD بالعربي', desc: `دليل هواتف TD بالعربي: مواصفات كاملة وأسعار في مصر والسعودية والإمارات بتاريخ ${ARD(prices.as_of)}، ومقارنات بين الهواتف.`, path: '/phones/', body });
}

const BRAND_AR_P = { apple: 'أبل', samsung: 'سامسونج', honor: 'هونر', huawei: 'هواوي', xiaomi: 'شاومي', redmi: 'ريدمي', poco: 'بوكو', oppo: 'أوبو', vivo: 'فيفو', realme: 'ريلمي', infinix: 'إنفينكس', oneplus: 'ون بلس', nokia: 'نوكيا', motorola: 'موتورولا', tecno: 'تكنو', google: 'جوجل', nothing: 'ناثينج', lenovo: 'لينوفو', itel: 'آيتل' };
const brandLabel = b => BRAND_AR_P[String(b || '').toLowerCase()] || String(b || '');
function hubComparePage(cmps) {
  const rank = c => Math.min((bsFor(c.a) || {}).rank || 999, (bsFor(c.b) || {}).rank || 999);
  const sorted = [...cmps].sort((x, y) => rank(x) - rank(y));
  const row = c => {
    const ea = egPrice(c.a, PRICES), eb = egPrice(c.b, PRICES);
    const money = p => p ? `${AR(fmt(p.avg || p.min))} جنيه` : '<span style="color:#64748b">لا يوجد سعر</span>';
    const b1 = bsFor(c.a), b2 = bsFor(c.b);
    const tag = (m, b) => b ? `${esc(m.name_ar)} <span style="font-size:.8rem;color:#c2410c;font-weight:700">(الأكثر مبيعًا #${AR(b.rank)})</span>` : esc(m.name_ar);
    return `<tr><td><a href="${c.path}"><strong>${tag(c.a, b1)}</strong> ضد <strong>${tag(c.b, b2)}</strong></a></td><td>${esc(money(ea))} / ${esc(money(eb))}</td></tr>`;
  };
  // أداة «قارن أي هاتفين»: بتشتغل من غير صفحة جديدة، والبيانات نفس اللي بتبني منها صفحات المقارنة.
  const toolData = models.map(m => {
    const ea = egPrice(m, PRICES);
    const sa = (PRICES.models[m.slug] || {}).SA;
    return { s: m.slug, n: m.name_ar, b: brandLabel(m.brand), sp: SPEC_ROWS.map(([k]) => m.specs[k] || '—'), eg: ea ? (ea.avg || ea.min) : null, sa: sa ? (sa.avg || sa.min) : null };
  });
  const pairPath = {};
  for (const c of cmps) { pairPath[c.a.slug + '-' + c.b.slug] = c.path; pairPath[c.b.slug + '-' + c.a.slug] = c.path; }
  const brands = [...new Set(models.map(m => m.brand))];
  const opts = brands.map(b => `<optgroup label="${esc(brandLabel(b))}">${models.filter(m => m.brand === b).sort((x, y) => x.name_ar.localeCompare(y.name_ar, 'ar')).map(m => `<option value="${esc(m.slug)}">${esc(m.name_ar)}</option>`).join('')}</optgroup>`).join('');
  const tool = `<h2>قارن أي هاتفين بنفسك</h2>
<p>اختار أي هاتفين من الدليل (${AR(models.length)} موديل) وشوف المواصفات والسعر جنب بعض على طول.</p>
<div class="cp-pick-row"><select id="cpA" class="cp-pick" aria-label="الهاتف الأول">${opts}</select><select id="cpB" class="cp-pick" aria-label="الهاتف التاني">${opts}</select></div>
<div id="cpOut"></div>
<script>
var CP=${JSON.stringify(toolData)},PATHS=${JSON.stringify(pairPath)},LAB=${JSON.stringify(Object.fromEntries(SPEC_ROWS))};
var AR=function(n){return String(n).replace(/[0-9]/g,function(d){return '٠١٢٣٤٥٦٧٨٩'[d]})};
var NF=function(n){return AR(Number(n).toLocaleString('en-US'))};
(function(){
var A=document.getElementById('cpA'),B=document.getElementById('cpB'),O=document.getElementById('cpOut');
function find(s){for(var i=0;i<CP.length;i++)if(CP[i].s===s)return CP[i];return null}
function render(){
 var a=find(A.value),b=find(B.value);if(!a||!b){O.innerHTML='';return}
 if(a.s===b.s){O.innerHTML='<p class="pn">اختار هاتفين مختلفين.</p>';return}
 var h='<div class="pw"><table class="pt"><thead><tr><th></th><th>'+a.n+'</th><th>'+b.n+'</th></tr></thead><tbody>';
 h+='<tr><td>الشركة</td><td>'+a.b+'</td><td>'+b.b+'</td></tr>';
 Object.keys(LAB).forEach(function(k,i){h+='<tr><td>'+LAB[k]+'</td><td>'+a.sp[i]+'</td><td>'+b.sp[i]+'</td></tr>'});
 h+='<tr><td>السعر في مصر</td><td>'+(a.eg?NF(a.eg)+' جنيه':'لا يوجد سعر')+'</td><td>'+(b.eg?NF(b.eg)+' جنيه':'لا يوجد سعر')+'</td></tr>';
 h+='<tr><td>السعر في السعودية</td><td>'+(a.sa?NF(a.sa)+' ريال':'لا يوجد سعر')+'</td><td>'+(b.sa?NF(b.sa)+' ريال':'لا يوجد سعر')+'</td></tr>';
 h+='</tbody></table></div>';
 var p=PATHS[a.s+'-'+b.s];
 h+='<p class="pn">'+(p?'<a href="'+p+'">المقارنة الكاملة بينهم: مين يكسب في إيه</a> · ':'')+'<a href="/phones/'+a.s+'/">صفحة '+a.n+'</a> · <a href="/phones/'+b.s+'/">صفحة '+b.n+'</a></p>';
 O.innerHTML=h;
 var u=new URL(location.href);u.searchParams.set('a',a.s);u.searchParams.set('b',b.s);history.replaceState(null,'',u);
}
A.addEventListener('change',render);B.addEventListener('change',render);
var q=new URL(location.href).searchParams;
if(q.get('a'))A.value=q.get('a');if(q.get('b'))B.value=q.get('b');
if(A.value===B.value&&CP.length>1){var other=CP.filter(function(x){return x.s!==A.value})[0];if(other)B.value=other.s;}
render();
})();
</script>`;
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › مقارنات</nav>
<h1>مقارنات الهواتف: المواصفات والسعر في مصر</h1>
<p>كل مقارنة هنا بين هاتفين <b>من شركتين مختلفتين</b> في نفس الفئة السعرية، والاختيار بيبدأ من قايمة <a href="/prices/">الأكثر مبيعًا في مصر</a>: بناخد الموبايلات اللي الناس بتشتريها فعلًا ونقارن كل واحد بأقرب منافس ليه. المواصفات من الصفحات الرسمية للشركات المصنعة، والأسعار من المتاجر المصرية.</p>
<p>في كل صفحة هتلاقي جدول مواصفات كامل، و<b>مين يكسب في إيه</b> (الشاشة، الكاميرا، الأداء، البطارية، المتانة، السعر)، وخلاصة تقولك تختار مين على حسب أولويتك.</p>
${tool}
<h2>مقارنات جاهزة</h2>
<div class="pw"><table class="pt"><thead><tr><th>المقارنة</th><th>متوسط السعر في مصر</th></tr></thead><tbody>${sorted.map(row).join('')}</tbody></table></div>
<p class="pn">ترتيب «الأكثر مبيعًا» محسوب من ترتيب الشعبية في المتاجر المصرية، ومتوسط السعر = متوسط أعلى وأقل سعر للموديل بين المتاجر يوم التحديث. الأسعار بتتغير باستمرار — راجع السعر النهائي وقت الشراء.</p>
<ul><li><a href="/prices/">أسعار الموبايلات في مصر — الأكثر مبيعًا</a></li><li><a href="/phones/">دليل الهواتف: المواصفات والأسعار</a></li></ul>`;
  return page({ title: 'مقارنات الهواتف: المواصفات والسعر | TD بالعربي', desc: 'مقارنات بين الهواتف الأكثر مبيعًا في مصر وأقرب منافس لكل واحد: الشاشة والمعالج والكاميرا والبطارية والسعر.', path: '/compare/', body });
}

// Two answer pages the site was missing (main, 20 Dec 2026). People ask these on search engines and we had no page
// for them. Every number here comes from a verified row in data/phones/prices.json or a spec string copied from the
// maker's page - nothing is estimated and nothing recommends a purchase. A model with no Egyptian price row does not
// appear at all.
function answerPages(prices) {
  const netOf = (m) => netVerified(m) || nameNet(m);
  const priced = models.map(m => ({ m, eg: egPrice(m, prices) })).filter(x => x.eg && egAvg(x.eg));
  const asOf = prices.as_of ? ARD(prices.as_of) : 'آخر تحديث';
  const money = n => AR(fmt(n)) + ' جنيه';
  const spec = (m, k) => esc(String((m.specs || {})[k] || '—'));
  const rowHtml = (x) => `<tr><td><a href="/phones/${x.m.slug}/">${esc(x.m.name_ar)}</a></td><td>${esc(egText(x.eg))}</td><td>${spec(x.m, 'screen')}</td><td>${spec(x.m, 'chip')}</td><td>${spec(x.m, 'camera')}</td></tr>`;
  const table = (list) => `<div class="pw"><table class="pt"><thead><tr><th>الموبايل</th><th>السعر في مصر</th><th>الشاشة</th><th>المعالج</th><th>الكاميرا</th></tr></thead><tbody>${list.map(rowHtml).join('')}</tbody></table></div>`;
  const out = [];

  // 1) cheapest 5G phone in Egypt
  {
    const list = priced.filter(x => netOf(x.m) === '5G').sort((a, b) => egAvg(a.eg) - egAvg(b.eg)).slice(0, 10);
    const top = list[0];
    const path = '/prices/cheapest-5g-egypt/';
    const title = 'أرخص موبايل 5G في مصر';
    if (!top) {
      out.push({ path, html: page({ title: title + ' | TD بالعربي', desc: 'قائمة موبايلات 5G بأسعار مرصودة من المتاجر المصرية.', path, body: `${CSS}<h1>${title}</h1><p>مفيش موديل 5G بسعر مرصود في جدول الأسعار دلوقتي. <a href="/prices/">شوف كل الأسعار المرصودة</a>.</p>` }) });
    } else {
      const answer = `أرخص موبايل 5G في مصر دلوقتي هو ${top.m.name_ar}، وسعره المرصود ${egText(top.eg)}، بتاريخ ${top.eg.date ? ARD(top.eg.date) : asOf}.`;
      const second = list[1];
      const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/prices/">أسعار الموبايلات</a> › أرخص موبايل 5G</nav>
<h1>${title}</h1>
<p style="margin:0 0 16px;padding:14px 16px;border-radius:12px;background:#f1f5f9;border-right:4px solid #c62828;font-size:1.06rem"><b>الإجابة باختصار:</b> ${esc(answer)}</p>
<p>القايمة دي مبنية على صفوف الأسعار المرصودة من المتاجر المصرية في <a href="/prices/">جدول أسعار td-arabi</a>، مش على أسعار مكتوبة في خبر. الموديلات مرتبة من الأرخص للأغلى، وكل سعر هنا هو أقل وأعلى سعر اتسجل للموديل في نفس يوم التحديث (${esc(asOf)}). الأسعار بتتغير، راجع السعر النهائي عند المتجر قبل الشراء.</p>
<h2>موبايلات 5G مرتبة بالسعر في مصر</h2>
${table(list)}
${second ? `<p>الفرق بين أرخص موديل وتاليه (${esc(second.m.name_ar)}) هو ${money(egAvg(second.eg) - egAvg(top.eg))}، ومتوسط سعر ${esc(second.m.name_ar)} ${esc(egText(second.eg))}.</p>` : ''}
<p class="pn">المصادر: صفوف أسعار td-arabi من المتاجر المصرية (${esc(asOf)})، والمواصفات من الصفحات الرسمية للشركات المصنعة. مفيش ترشيح شراء هنا — الاختيار بيتوقف على أولويتك إنت.</p>
<p>اقرا كمان: <a href="/compare/">مقارنات الهواتف</a> · <a href="/prices/egypt/">أسعار الموبايلات في مصر</a> · <a href="/phones/">دليل الهواتف</a></p>`;
      const faq = [
        ['إيه أرخص موبايل 5G في مصر؟', answer],
        ['كام سعر ' + top.m.name_ar + ' في مصر؟', faqPriceAnswer(top.m, top.eg)],
      ];
      const faqHtml = `<h2>أسئلة شائعة</h2>${faq.map(([q, t]) => `<h3 style="font-size:1.02rem;margin:16px 0 6px">${esc(q)}</h3><p>${esc(t)}</p>`).join('')}`;
      const head = schemaTag(faqSchema(faq)) + schemaTag({ '@context': 'https://schema.org', '@type': 'ItemList', name: title, itemListElement: list.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x.m.name_ar, url: `${BASE}/phones/${x.m.slug}/` })) });
      out.push({ path, html: page({ title: title + ': أسعار مرصودة من المتاجر المصرية | TD بالعربي', desc: answer.slice(0, 200), path, body: body + faqHtml, head }) });
    }
  }

  // 2) a phone with a good camera under 15,000 EGP
  {
    const LIMIT = 15000;
    const allUnder = priced.filter(x => egAvg(x.eg) <= LIMIT && (x.m.specs || {}).camera).sort((a, b) => egAvg(a.eg) - egAvg(b.eg));
    const list = allUnder.slice(0, 12);
    const top = list[0];
    const path = '/prices/camera-under-15000-egypt/';
    const title = 'موبايل بكاميرا كويسة تحت 15 ألف جنيه';
    if (!top) {
      out.push({ path, html: page({ title: title + ' | TD بالعربي', desc: 'موبايلات بأسعار مرصودة تحت 15 ألف جنيه في مصر.', path, body: `${CSS}<h1>${title}</h1><p>مفيش موديل بسعر مرصود تحت 15 ألف جنيه في جدول الأسعار دلوقتي. <a href="/prices/">شوف كل الأسعار المرصودة</a>.</p>` }) });
    } else {
      const answer = `تحت 15 ألف جنيه فيه ${AR(allUnder.length)} موبايل بكاميرا مواصفاتها متسجلة من الصفحة الرسمية، وأرخصهم ${top.m.name_ar} بسعر ${egText(top.eg)} بكاميرا ${String((top.m.specs || {}).camera || '').slice(0, 120)}.`;
      const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/prices/">أسعار الموبايلات</a> › كاميرا تحت 15 ألف</nav>
<h1>${title}</h1>
<p style="margin:0 0 16px;padding:14px 16px;border-radius:12px;background:#f1f5f9;border-right:4px solid #c62828;font-size:1.06rem"><b>الإجابة باختصار:</b> ${esc(answer)}</p>
<p>القايمة دي فيها كل موبايل متوسط سعره المرصود في مصر 15 ألف جنيه أو أقل، وله مواصفات كاميرا مكتوبة في صفحته الرسمية. مفيش ترشيح لموديل معين ومفيش رقم مش مرصود: السعر من <a href="/prices/">جدول أسعار td-arabi</a> بتاريخ ${esc(asOf)}، والكاميرا منسوخة من الصفحة الرسمية للشركة المصنعة. «كاميرا كويسة» بتتوقف على استخدامك — الأرقام والمواصفات هنا عشان تقارن بنفسك.</p>
<h2>موبايلات تحت 15 ألف جنيه في مصر</h2>
${table(list)}
<p class="pn">المصادر: صفوف أسعار td-arabi من المتاجر المصرية (${esc(asOf)})، والمواصفات من الصفحات الرسمية. متوسط السعر = متوسط أعلى وأقل سعر للموديل بين المتاجر يوم التحديث.</p>
<p>اقرا كمان: <a href="/compare/">مقارنات الهواتف</a> · <a href="/prices/cheapest-5g-egypt/">أرخص موبايل 5G في مصر</a> · <a href="/phones/">دليل الهواتف</a></p>`;
      const faq = [
        ['إيه أرخص موبايل بكاميرا كويسة تحت 15 ألف جنيه في مصر؟', answer],
        ['كام موبايل تحت 15 ألف جنيه عندنا بمواصفات كاميرا مسجلة؟', `${AR(allUnder.length)} موديل، من ${esc(top.m.name_ar)} بسعر ${egText(top.eg)} لحد ${esc(list[list.length - 1].m.name_ar)} بسعر ${egText(list[list.length - 1].eg)}، والأسعار مرصودة بتاريخ ${esc(asOf)}.`],
      ];
      const faqHtml = `<h2>أسئلة شائعة</h2>${faq.map(([q, t]) => `<h3 style="font-size:1.02rem;margin:16px 0 6px">${esc(q)}</h3><p>${esc(t)}</p>`).join('')}`;
      const head = schemaTag(faqSchema(faq));
      out.push({ path, html: page({ title: title + ' في مصر: أسعار ومواصفات | TD بالعربي', desc: answer.slice(0, 200), path, body: body + faqHtml, head }) });
    }
  }
  return out;
}

function build() {
  const prices = PRICES;
  const bySlug = Object.fromEntries(models.map(m => [m.slug, m]));
  const pairs = rj('data/phones/compare.json', []);
  const list = rj('data/articles/list.json', []); const arts = Array.isArray(list) ? list : (list.articles || []);
  const cmps = pairs.filter(([x, y]) => bySlug[x] && bySlug[y]).map(([x, y]) => ({ ...comparePage(bySlug[x], bySlug[y], prices), a: bySlug[x], b: bySlug[y] }));
  // bs_key first: the page reads it, so it has to be right before anything is rendered
  // a key that no longer resolves is cleared, not left behind: a stale key pointed the iPhone 17 page at a
  // Xiaomi row, which is worse than showing no best-seller badge at all
  let bsFixed = 0;
  for (const m of models) {
    const k = bsKeyFor(m) || null;
    if (k !== (m.bs_key || null)) { m.bs_key = k; bsFixed++; }
  }
  if (bsFixed) {
    fs.writeFileSync('data/phones/models.json', JSON.stringify(models, null, 1) + '\n');
    console.log(`phones: bs_key written for ${bsFixed} model(s) from the best-seller rows`);
  }
  const urls = [];
  for (const m of models) {
    const cm = cmps.filter(c => c.path.includes(m.slug)).map(c => ({ path: c.path, title: c.title }));
    const news = arts.filter(a => m.keywords.some(k => (a.title || '').toLowerCase().includes(k.toLowerCase()))).slice(0, 5).map(a => ({ title: a.title, url: a.path }));
    fs.mkdirSync(`phones/${m.slug}`, { recursive: true });
    fs.writeFileSync(`phones/${m.slug}/index.html`, phonePage(m, prices, { cmp: cm, news, priceArticle: priceArticleFor(m.slug) }));
    urls.push(`/phones/${m.slug}/`);
  }
  for (const c of cmps) { fs.mkdirSync(c.path.slice(1), { recursive: true }); fs.writeFileSync(c.path.slice(1) + 'index.html', c.html); urls.push(c.path); }
  for (const ap of answerPages(prices)) { const rel = ap.path.replace(/^\//, ''); fs.mkdirSync(rel, { recursive: true }); fs.writeFileSync(rel + 'index.html', ap.html); urls.push(ap.path); }
  fs.mkdirSync('phones', { recursive: true });
  fs.writeFileSync('phones/index.html', hubPhonesPage(prices, cmps)); urls.unshift('/phones/');
  fs.mkdirSync('compare', { recursive: true });
  fs.writeFileSync('compare/index.html', hubComparePage(cmps)); urls.push('/compare/');
  fs.writeFileSync('data/phones/pages.json', JSON.stringify(urls, null, 1) + '\n');
  // which best-seller row links to which comparison, for the /prices/ table
  const links = {};
  for (const c of cmps) { if (c.a.bs_key) links[c.a.bs_key] = c.path; if (c.b.bs_key) links[c.b.bs_key] = c.path; }
  fs.writeFileSync('data/phones/compare-links.json', JSON.stringify(links, null, 1) + '\n');
  console.log('built', urls.join(' '));
}
if (process.argv.includes('--prices')) await prices();
if (process.argv.includes('--build')) build();
