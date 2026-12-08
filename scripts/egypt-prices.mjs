// أسعار الموبايلات في مصر: سحب يومي من متجر تجزئة كبير + المتجر الرسمي للعلامة، تحقق من الأرقام، ثم بناء /prices/ وبلوك الصفحة الرئيسية.
// Usage: node scripts/egypt-prices.mjs --fetch [--build] | --build
// Rules: no invented prices. A model with no real listed price is not shown. A price that moves >30% in a day is
// rejected (the previous price is kept) and recorded as an alert. If every source fails, nothing is written and the
// process exits 1 so the workflow turns red.
import fs from 'fs';
import path from 'path';

const UA = 'Mozilla/5.0 (compatible; TDArabi Bot/2.0; +https://td-arabi.com)';
const BASE = 'https://td-arabi.com';
const DATA = 'data/phones/egypt-prices.json';
const HIST = 'data/phones/egypt-prices-history.json';
const ALERTS = 'data/phones/prices-alerts.json';
const MAX_DAILY_MOVE = 0.30;      // 30% in one day -> hold the old price
const MIN_ROWS_RATIO = 0.5;       // a source returning under half its usual rows is treated as a failed read

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cairoDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = cairoDate();
const nowIso = new Date().toISOString();

async function get(u, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'ar,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.text();
      last = new Error('HTTP ' + r.status);
      if (r.status < 500 && r.status !== 429) throw last;
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

// ---------- stores ----------
const STORES = {
  dream2000: { name: 'دريم 2000', short: 'دريم 2000', url: 'https://dream2000.com', kind: 'retailer' },
  samsung: { name: 'سامسونج مصر (الموقع الرسمي)', short: 'سامسونج مصر', url: 'https://www.samsung.com/eg/smartphones/all-smartphones/', kind: 'official' },
};

const BRANDS = {
  apple: { ar: 'آبل', en: 'Apple' },
  samsung: { ar: 'سامسونج', en: 'Samsung' },
  xiaomi: { ar: 'شاومي', en: 'Xiaomi' },
  redmi: { ar: 'شاومي', en: 'Xiaomi' },
  oppo: { ar: 'أوبو', en: 'OPPO' },
  realme: { ar: 'ريلمي', en: 'realme' },
  honor: { ar: 'هونر', en: 'HONOR' },
  infinix: { ar: 'إنفينكس', en: 'Infinix' },
  tecno: { ar: 'تكنو', en: 'TECNO' },
  vivo: { ar: 'فيفو', en: 'vivo' },
  nokia: { ar: 'نوكيا', en: 'Nokia' },
  motorola: { ar: 'موتورولا', en: 'Motorola' },
  huawei: { ar: 'هواوي', en: 'HUAWEI' },
  itel: { ar: 'آيتل', en: 'itel' },
  nothing: { ar: 'ناثينج', en: 'Nothing' },
  hmd: { ar: 'HMD', en: 'HMD' },
  google: { ar: 'جوجل', en: 'Google' },
  oneplus: { ar: 'ون بلس', en: 'OnePlus' },
};
const BRAND_ORDER = ['apple', 'samsung', 'xiaomi', 'oppo', 'realme', 'honor', 'infinix', 'vivo', 'tecno', 'huawei', 'nokia', 'motorola', 'hmd', 'itel', 'nothing', 'google', 'oneplus'];
const brandRank = b => { const i = BRAND_ORDER.indexOf(b); return i < 0 ? 99 : i; };
const brandKey = v => {
  const s = String(v || '').toLowerCase();
  for (const k of Object.keys(BRANDS)) if (s.includes(k)) return k;
  return null;
};

// ---------- title normalising ----------
// Arabic text has no \b word boundaries in JS regexes, so patterns here never rely on \b.
const INVIS = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const COLOR_W = /(أسود\s*فحمي|أسود|اسود|أبيض|ابيض|أزرق\s*فاتح|أزرق|ازرق|رمادي|ذهبي|فضي|أحمر|احمر|أخضر|اخضر|بنفسجي|وردي|تيتانيوم|أوركيد|اوركيد|كحلي|برتقالي|بيج|شفاف|سيلفر|silver|black|white|blue|gold|titanium|graphite|lavender|mint)/gi;
const NOISE_W = /(موبايل|هاتف|جوال|رامات|رام|ذاكرة|اتصال|مزدوج|الشريحة|الشريحتين|شريحة|شريحتين|شرحتين|شبكة|سعة|باند|الجيل\s*الرابع|الجيل\s*الخامس|هيدفون|مج\s*قهوة|قهوة|سيلفي|ستيك|هولدر|مجانا|مجانًا|مجانيه|مجانية|هديه|هدية|عرض|حصري|أصلي|اصلي|جديد|ضمان|سنة|سنتين|أشهر|اشهر|تقسيط|بالتقسيط)/g;
const SIM_W = /(ثنائي\s*الشريحة|بشريحتين|بشرحتين|بشريحتي|dual\s*sim|single\s*sim)/gi;
const UNIT = /(\d+(?:\.\d+)?)\s*(جيجا\s*بايت|جيجابايت|جيجا|جي\s*بي|gb|tb|تيرا\s*بايت|تيرا|ميجا\s*بايت|mb)/gi;

function takeCaps(text) {
  let ram = null, storage = null;
  for (const m of String(text).matchAll(UNIT)) {
    const unit = m[2].toLowerCase();
    let val = parseFloat(m[1]);
    if (/تيرا|tb/.test(unit)) val *= 1024;
    if (/ميجا|mb/.test(unit)) continue;
    const around = String(text).slice(Math.max(0, m.index - 6), m.index + m[0].length + 6);
    if (/رام|ram/i.test(around) && val <= 32) { if (ram === null) ram = val; }
    else if (val >= 32) { if (storage === null) storage = val; }
    else if (val <= 32 && ram === null) ram = val;
  }
  return { ram, storage };
}

function cleanTitle(t) {
  let s = String(t || '').replace(INVIS, ' ').replace(/\u00a0/g, ' ');
  s = s.replace(/\+/g, ' بلس ');
  s = s.replace(/(مع\s*)?هدي[هة][\s\S]*$/, ' ');
  s = s.replace(SIM_W, ' ');
  s = s.replace(/(^|[\s(])(بادز|واتش|اكتف|اكتيف|باند|هيدفون|سماعة|حافظة|جراب)[\s\S]*$/, ' ');
  s = s.replace(UNIT, ' ');
  s = s.replace(COLOR_W, ' ');
  s = s.replace(NOISE_W, ' ');
  s = s.replace(/[،,\-–—/|()\[\]{}"'’]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/(^|\s)(ال|ب|و|ف|ل)(?=\s|$)/g, ' ');
  s = s.replace(/\s+(ال|ب|و|ف|ل)$/, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

// spelling unification so the same phone from two listings lands on one row
const SPELL = [
  [/(إنفينكس|انفنيكس|انفنكس|انفينكس|infinix)/gi, 'إنفينكس'],
  [/(أوبو|اوبو|oppo)/gi, 'أوبو'],
  [/(ريلمي|ريلمى|ريال\s*مي|realme)/gi, 'ريلمي'],
  [/(تكنو|تيكنو|tecno)/gi, 'تكنو'],
  [/(آبل|أبل|ابل|apple)/gi, 'آبل'],
  [/(سامسونج|سامسونغ|samsung)/gi, 'سامسونج'],
  [/(شاومي|شياومي|xiaomi)/gi, 'شاومي'],
  [/(ريديمي|ريدمي|redmi)/gi, 'ريدمي'],
  [/(جلاكسي|جالكسي|جالاكسى|جلاكسى|جالاكسي|galaxy)/gi, 'جالاكسي'],
  [/(آيفون|أيفون|ايفون|iphone)/gi, 'آيفون'],
  [/(هونر|honor)/gi, 'هونر'],
  [/(فيفو|vivo)/gi, 'فيفو'],
  [/(نوكيا|nokia)/gi, 'نوكيا'],
  [/(هواوي|huawei)/gi, 'هواوي'],
  [/(اتش\s*دي\s*ام\s*اي|hmd)/gi, 'HMD'],
  [/(برو|pro)/gi, 'برو'],
  [/(ماكس|max)/gi, 'ماكس'],
  [/(ألترا|الترا|ultra)/gi, 'ألترا'],
  [/(بلس|plus)/gi, 'بلس'],
  [/(لايت|lite)/gi, 'لايت'],
  [/(نوت|note)/gi, 'نوت'],
  [/(إيدج|ايدج|edge)/gi, 'إيدج'],
  [/(سليم|slim)/gi, 'سليم'],
  [/(سبارك|spark)/gi, 'سبارك'],
  [/(هوت|hot)/gi, 'هوت'],
  [/(سمارت|smart)/gi, 'سمارت'],
  [/(رينو|reno)/gi, 'رينو'],
  [/(كامون|camon)/gi, 'كامون'],
  [/(نوفا|nova)/gi, 'نوفا'],
  [/(فايند|find)/gi, 'فايند'],
  [/(بوكو|poco)/gi, 'بوكو'],
  [/\+/g, ' بلس '],
  [/(ماجيك|magic)/gi, 'ماجيك'],
];
const spell = s => SPELL.reduce((acc, [re, to]) => acc.replace(re, to), String(s));

// Arabic -> English for the words we can translate with certainty (the rest is dropped from the English name)
const EN_WORDS = {
  'جالاكسي': 'Galaxy', 'آيفون': 'iPhone', 'ريديمي': 'Redmi', 'برو': 'Pro', 'ماكس': 'Max', 'ألترا': 'Ultra',
  'بلس': 'Plus', 'لايت': 'Lite', 'نوت': 'Note', 'إيدج': 'Edge', 'سليم': 'Slim', 'سبارك': 'Spark', 'هوت': 'Hot',
  'سمارت': 'Smart', 'رينو': 'Reno', 'كامون': 'Camon', 'نوفا': 'Nova', 'فايند': 'Find', 'بوكو': 'POCO',
  'ماجيك': 'Magic', 'سكايلاين': 'Skyline', 'إكس': 'X', 'جو': 'Go', 'بروماكس': 'Pro Max',
};
function englishName(ar, brandEn) {
  const words = String(ar).split(/\s+/).filter(Boolean);
  const out = [];
  const seen = new Set();
  const push = w => { const k = w.toLowerCase(); if (!w || seen.has(k)) return; seen.add(k); out.push(w); };
  if (brandEn) push(brandEn);
  for (const w of words) {
    if (/^[A-Za-z0-9][A-Za-z0-9.+]*$/.test(w)) { push(w); continue; }
    if (EN_WORDS[w]) { push(EN_WORDS[w]); continue; }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
const brandKeyOf = v => {
  const s = String(v || '').toLowerCase();
  for (const k of Object.keys(BRANDS)) if (s.includes(k)) return k;
  return null;
};

// ---------- source: Dream 2000 (Shopify product JSON) ----------
const NOT_PHONE = /(كيبل|جراب|شاحن|سماع[هة]|ساع[هة]|تابلت|تاب|باور|بطاري[هة]|كارت|ميموري|هولدر|ستاند|محول|أدابتر|ادابتر|سكرين|حماية|حمايه|كفر)/i;
function parseOptions(v) {
  const opts = [v.option1, v.option2, v.option3].filter(Boolean).map(String);
  let ram = null, storage = null;
  for (const o of opts) {
    const m = o.match(/(\d+(?:\.\d+)?)\s*(جيجا\s*بايت|جيجابايت|جيجا|gb|tb|تيرا|تيرا\s*بايت|ميجا)/i);
    if (!m) continue;
    const unit = m[2].toLowerCase();
    let val = parseFloat(m[1]);
    if (/تيرا|tb/.test(unit)) val *= 1024;
    if (/ميجا/.test(unit)) continue;
    if (val <= 24 && ram === null && /رام|ram/i.test(o)) ram = val;
    else if (val >= 32 && storage === null) storage = val;
    else if (val <= 24 && ram === null && val >= 2) ram = val;
  }
  return { ram, storage };
}
async function fetchDream2000() {
  const rows = [];
  for (let page = 1; page <= 6; page++) {
    const j = JSON.parse(await get(`https://dream2000.com/collections/mobiles/products.json?limit=250&page=${page}`));
    const ps = j.products || [];
    for (const p of ps) {
      const title = String(p.title || '');
      if (NOT_PHONE.test(title)) continue;
      const brand = brandKeyOf(p.vendor) || brandKeyOf(title);
      if (!brand) continue;
      const titleCaps = takeCaps(title);
      let cleaned = spell(cleanTitle(title)).replace(/\s+/g, ' ').trim();
      const bw = BRANDS[brand].ar;
      cleaned = cleaned.replace(new RegExp(`^(${bw})\\s+\\1\\s+`), '$1 ');
      if (cleaned.replace(/[^\u0621-\u064aa-zA-Z0-9]/g, '').length < 3) continue;
      if (!cleaned.startsWith(BRANDS[brand].ar)) cleaned = `${BRANDS[brand].ar} ${cleaned}`;
      const best = new Map();
      for (const v of p.variants || []) {
        const price = Math.round(parseFloat(v.price || '0'));
        if (!v.available || !(price >= 1500) || price > 1000000) continue;
        const fromOpts = parseOptions(v);
        const ram = fromOpts.ram ?? titleCaps.ram;
        const storage = fromOpts.storage ?? titleCaps.storage;
        const key = `${brand}|${cleaned}|${ram || ''}|${storage || ''}`;
        const prev = best.get(key);
        if (!prev || price < prev.price) best.set(key, { ram, storage, price });
      }
      for (const [key, v] of best) {
        rows.push({
          key: `dream2000|${key}`,
          store: 'dream2000',
          brand,
          name_ar: cleaned,
          name_en: englishName(cleaned, BRANDS[brand].en),
          ram: v.ram, storage: v.storage, price: v.price,
          url: `https://dream2000.com/products/${p.handle}`,
          date: today,
        });
      }
    }
    if (ps.length < 250) break;
    await sleep(1000);
  }
  // same phone listed twice (different listing / spelling) -> keep the cheaper row
  const merged = new Map();
  for (const r of rows) {
    const prev = merged.get(r.key);
    if (!prev || r.price < prev.price) merged.set(r.key, r);
  }
  return [...merged.values()];
}

// ---------- source: Samsung Egypt official store (JSON-LD ItemList) ----------
async function fetchSamsung() {
  const html = await get(STORES.samsung.url);
  const rows = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let d; try { d = JSON.parse(m[1]); } catch { continue; }
    if (!d || d['@type'] !== 'ItemList' || !Array.isArray(d.itemListElement)) continue;
    for (const li of d.itemListElement) {
      const it = li.item || li;
      if (!it || it['@type'] !== 'Product') continue;
      const off = Array.isArray(it.offers) ? it.offers[0] : it.offers;
      if (!off) continue;
      const price = Math.round(parseFloat(off.price));
      if (!(price >= 1500) || price > 1000000) continue;
      if (off.priceCurrency && off.priceCurrency !== 'EGP') continue;
      if (off.availability && !/InStock/.test(String(off.availability))) continue;
      const url = it.url || it['@id'] || STORES.samsung.url;
      let name = String(it.name || '').replace(INVIS, ' ').replace(/\u200e|\u200f/g, ' ').trim();
      if (!name) continue;
      name = name.replace(/^samsung\s+/i, '');
      let cleaned = spell(cleanTitle(name)).replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      if (!cleaned.startsWith(BRANDS.samsung.ar)) cleaned = `${BRANDS.samsung.ar} ${cleaned}`;
      // the official product URL carries the storage ("...-128gb-sm-a075...")
      const cap = url.match(/-(\d+)(gb|tb)-/i);
      const storage = cap ? (cap[2].toLowerCase() === 'tb' ? parseInt(cap[1], 10) * 1024 : parseInt(cap[1], 10)) : null;
      rows.push({
        key: `samsung|samsung|${cleaned}|${storage || ''}`,
        store: 'samsung',
        brand: 'samsung',
        name_ar: cleaned,
        name_en: englishName(cleaned, 'Samsung'),
        ram: null, storage, price,
        url,
        date: today,
      });
    }
  }
  return rows;
}

// one listing of the same phone without a 4G/5G tag is dropped when a tagged listing exists
function dropUntagged(rows) {
  const groups = new Map();
  for (const r of rows) {
    const base = String(r.name_ar || '').replace(/\s*(4G|5G)\s*$/i, '').trim();
    const k = [r.store, r.brand, base, r.ram || '', r.storage || ''].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const arr of groups.values()) {
    if (arr.length === 1) { out.push(arr[0]); continue; }
    const tagged = arr.filter(r => /(4G|5G)\s*$/i.test(r.name_ar));
    if (!tagged.length) { out.push(...arr); continue; }
    out.push(...tagged);
  }
  return out;
}

const ADAPTERS = [
  ['dream2000', fetchDream2000],
  ['samsung', fetchSamsung],
];

// ---------- validation ----------
function validate(newRows, prevItems) {
  const prevByKey = new Map(prevItems.map(r => [r.key, r]));
  const kept = [];
  const alerts = [];
  for (const r of newRows) {
    const p = prevByKey.get(r.key);
    if (p && p.price > 0) {
      const move = Math.abs(r.price - p.price) / p.price;
      if (move > MAX_DAILY_MOVE) {
        alerts.push({ type: 'jump', key: r.key, name: r.name_ar, store: r.store, old: p.price, new: r.price, pct: Math.round(move * 1000) / 10, at: nowIso });
        kept.push({ ...p, date: p.date, held: true });
        continue;
      }
    }
    kept.push(r);
  }
  return { rows: kept, alerts };
}

async function fetchAll() {
  const prev = rj(DATA, { as_of: today, items: [], sources: [] });
  const prevItems = Array.isArray(prev.items) ? prev.items : [];
  const bySourcePrev = new Map();
  for (const r of prevItems) bySourcePrev.set(r.store, (bySourcePrev.get(r.store) || 0) + 1);

  const items = [];
  const alerts = [];
  const sourceState = [];
  let live = 0;

  for (const [id, fn] of ADAPTERS) {
    let rows = null, err = null;
    try { rows = await fn(); } catch (e) { err = e.message || String(e); }
    const prevCount = bySourcePrev.get(id) || 0;
    if (rows && prevCount >= 20 && rows.length < prevCount * MIN_ROWS_RATIO) {
      alerts.push({ type: 'source_shrank', store: id, previous: prevCount, now: rows.length, at: nowIso });
      err = `source returned ${rows.length} rows vs ${prevCount} before`;
      rows = null;
    }
    if (!rows || !rows.length) {
      const carry = prevItems.filter(r => r.store === id);
      items.push(...carry);
      sourceState.push({ id, ok: false, rows: carry.length, carried: true, error: err || 'no rows' });
      console.error(`[prices] source ${id} FAILED: ${err || 'no rows'} (carried ${carry.length} previous rows)`);
      continue;
    }
    const { rows: checked, alerts: a } = validate(rows, prevItems);
    alerts.push(...a);
    items.push(...checked);
    sourceState.push({ id, ok: true, rows: checked.length, held: a.length });
    live++;
    await sleep(800);
  }

  if (!live) {
    console.error('[prices] every source failed - nothing written, page left as is');
    fs.mkdirSync(path.dirname(ALERTS), { recursive: true });
    fs.writeFileSync(ALERTS, JSON.stringify({ at: nowIso, alerts, all_sources_failed: true, sources: sourceState }, null, 1) + '\n');
    process.exit(1);
  }

  const deduped = dropUntagged(items);
  items.length = 0;
  items.push(...deduped);

  items.sort((a, b) => brandRank(a.brand) - brandRank(b.brand) || (BRANDS[a.brand]?.ar || a.brand).localeCompare(BRANDS[b.brand]?.ar || b.brand, 'ar') || a.name_ar.localeCompare(b.name_ar, 'ar') || (a.storage || 0) - (b.storage || 0));

  const out = {
    as_of: today,
    generated_at: nowIso,
    count: items.length,
    brands: [...new Set(items.map(r => r.brand))].length,
    stores: sourceState.filter(s => s.ok).map(s => s.id),
    sources: sourceState,
    items,
  };
  fs.mkdirSync(path.dirname(DATA), { recursive: true });
  fs.writeFileSync(DATA, JSON.stringify(out, null, 1) + '\n');

  // history: last 90 observations per key, so a 30% move can be checked against yesterday too
  const hist = rj(HIST, {});
  for (const r of items) {
    if (r.held) continue;
    const arr = Array.isArray(hist[r.key]) ? hist[r.key] : [];
    if (!arr.length || arr[arr.length - 1].d !== today || arr[arr.length - 1].p !== r.price) arr.push({ d: today, p: r.price });
    hist[r.key] = arr.slice(-90);
  }
  fs.writeFileSync(HIST, JSON.stringify(hist) + '\n');

  fs.writeFileSync(ALERTS, JSON.stringify({ at: nowIso, alerts, sources: sourceState }, null, 1) + '\n');

  console.log(`[prices] ${items.length} rows from ${live} live source(s), as_of ${today}, alerts ${alerts.length}`);
  for (const s of sourceState) console.log(`[prices]  - ${s.id}: ${s.ok ? 'ok' : 'FAILED'} rows=${s.rows}${s.held ? ' held=' + s.held : ''}`);
  for (const a of alerts.slice(0, 20)) console.log('[prices] ALERT', JSON.stringify(a));
  return out;
}

// ---------- page ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const arDate = d => {
  const [y, m, dd] = String(d).split('-').map(Number);
  return `${AR(dd)} ${['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][m - 1]} ${AR(y)}`;
};
const cap = v => !v ? '—' : (v >= 1024 ? (v % 1024 === 0 ? (v / 1024) + 'TB' : v + 'GB') : v + 'GB');

function rowsHtml(items) {
  return items.map(r => {
    const store = STORES[r.store] || { short: r.store };
    return `<tr class="eg-row" data-brand="${esc(r.brand)}" data-q="${esc((r.name_ar + ' ' + (r.name_en || '')).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(r.name_ar)}</b>${r.name_en && r.name_en !== r.name_ar ? `<span class="eg-en">${esc(r.name_en)}</span>` : ''}</td>
<td data-label="الذاكرة">${r.storage ? esc(cap(r.storage)) : '—'}${r.ram ? `<span class="eg-ram">رام ${esc(cap(r.ram))}</span>` : ''}</td>
<td data-label="السعر" class="eg-price">${AR(fmt(r.price))} <small>جنيه</small></td>
<td data-label="المتجر"><a href="${esc(r.url)}" rel="nofollow noopener" target="_blank">${esc(store.short)}</a>${r.held ? ' <span class="eg-held" title="سعر لم يتأكد تحديثه اليوم">مُعلَّق</span>' : ''}</td>
<td data-label="آخر تحديث">${arDate(r.date)}</td></tr>`;
  }).join('');
}

function jsonLd(items, as_of) {
  const list = items.slice(0, 200).map((r, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    item: {
      '@type': 'Product',
      name: r.name_ar,
      brand: { '@type': 'Brand', name: BRANDS[r.brand]?.en || r.brand },
      offers: { '@type': 'Offer', price: r.price, priceCurrency: 'EGP', availability: 'https://schema.org/InStock', url: r.url, seller: { '@type': 'Organization', name: (STORES[r.store] || {}).name || r.store } },
    },
  }));
  return `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'أسعار الموبايلات في مصر', url: BASE + '/prices/', dateModified: as_of, inLanguage: 'ar-EG', description: 'أسعار الموبايلات المتاحة في مصر محدثة يوميًا من متاجر رسمية.' },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'الرئيسية', item: BASE + '/' }, { '@type': 'ListItem', position: 2, name: 'أسعار الموبايلات', item: BASE + '/prices/' }] },
      { '@type': 'ItemList', name: 'أسعار الموبايلات في مصر', numberOfItems: items.length, itemListElement: list },
    ],
  })}</script>`;
}

const CSS = `<style>
.eg-wrap{max-width:1000px;margin:0 auto}
.eg-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0 16px}
.eg-chip{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:20px;padding:6px 14px;font-size:.92rem;font-weight:700;cursor:pointer}
.eg-chip[aria-pressed="true"]{background:#c62828;border-color:#c62828;color:#fff}
.eg-search{flex:1;min-width:200px;padding:9px 14px;border:1px solid #cbd5e1;border-radius:10px;font-size:1rem;font-family:inherit}
.eg-count{font-size:.9rem;color:#64748b}
.eg-t{width:100%;border-collapse:collapse;font-size:.98rem}
.eg-t thead th{background:#0b1530;color:#fff;padding:11px 10px;text-align:right;font-size:.92rem;position:sticky;top:0}
.eg-t td{border-bottom:1px solid #e5e7eb;padding:11px 10px;vertical-align:top}
.eg-t tbody tr:nth-child(even){background:#f8fafc}
.eg-en{display:block;font-size:.78rem;color:#64748b;direction:ltr;text-align:right;margin-top:2px}
.eg-ram{display:block;font-size:.75rem;color:#64748b}
.eg-price{font-weight:800;color:#0f172a;white-space:nowrap}
.eg-price small{font-weight:600;color:#64748b;font-size:.78rem}
.eg-held{font-size:.68rem;background:#fef3c7;color:#92400e;border-radius:6px;padding:1px 6px}
.eg-hide{display:none!important}
.eg-brand-h{font-size:1.05rem;font-weight:800;margin:22px 0 8px;padding-right:10px;border-right:4px solid #c62828}
.eg-note{font-size:.86rem;color:#475569;line-height:1.9}
@media(max-width:700px){
.eg-t thead{display:none}
.eg-t,.eg-t tbody,.eg-t tr,.eg-t td{display:block;width:100%}
.eg-t tr{border:1px solid #e5e7eb;border-radius:12px;margin:0 0 10px;padding:8px 12px;background:#fff!important}
.eg-t td{border:0;padding:4px 0;display:flex;justify-content:space-between;gap:10px;text-align:left}
.eg-t td::before{content:attr(data-label);font-size:.8rem;color:#64748b;font-weight:700}
.eg-t td[data-label="الهاتف"]{display:block}
.eg-t td[data-label="الهاتف"]::before{display:none}
.eg-en,.eg-ram{text-align:right}
.eg-price{font-size:1.05rem}
}
[data-theme=dark] .eg-chip{background:#17181d;border-color:#2a2c34;color:#ececef}
[data-theme=dark] .eg-search{background:#17181d;border-color:#2a2c34;color:#ececef}
[data-theme=dark] .eg-count,[data-theme=dark] .eg-en,[data-theme=dark] .eg-ram,[data-theme=dark] .eg-price small,[data-theme=dark] .eg-note,[data-theme=dark] .eg-t td::before{color:#94a3b8}
[data-theme=dark] .eg-t td{border-bottom-color:#2a2c34}
[data-theme=dark] .eg-t tbody tr:nth-child(even){background:#1a1c22}
[data-theme=dark] .eg-t tr{background:#17181d!important;border-color:#2a2c34}
[data-theme=dark] .eg-price{color:#f1f5f9}
[data-theme=dark] .eg-brand-h{color:#ececef}
</style>`;

function buildPage(data, articles) {
  const items = data.items || [];
  const byBrand = new Map();
  for (const r of items) {
    if (!byBrand.has(r.brand)) byBrand.set(r.brand, []);
    byBrand.get(r.brand).push(r);
  }
  const brands = [...byBrand.keys()].sort((a, b) => brandRank(a) - brandRank(b) || (BRANDS[a]?.ar || a).localeCompare(BRANDS[b]?.ar || b, 'ar'));
  const chips = `<button class="eg-chip" aria-pressed="true" data-brand="">الكل (${AR(items.length)})</button>` +
    brands.map(b => `<button class="eg-chip" aria-pressed="false" data-brand="${esc(b)}">${esc(BRANDS[b]?.ar || b)} (${AR(byBrand.get(b).length)})</button>`).join('');

  const sections = brands.map(b => `<h2 class="eg-brand-h" data-brand="${esc(b)}">موبايلات ${esc(BRANDS[b]?.ar || b)}</h2>
<div class="eg-scroll" style="overflow-x:auto"><table class="eg-t"><thead><tr><th>الهاتف</th><th>الذاكرة</th><th>السعر</th><th>المتجر</th><th>آخر تحديث</th></tr></thead><tbody>${rowsHtml(byBrand.get(b))}</tbody></table></div>`).join('');

  const storeList = (data.sources || []).map(s => `${esc((STORES[s.id] || {}).name || s.id)}`).filter(Boolean).join(' · ');
  const phoneNews = articles.filter(a => a.category === 'phones').slice(0, 6);

  const body = `${CSS}
<div class="eg-wrap">
<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/category/phones/">هواتف ذكية</a> › أسعار الموبايلات</nav>
<h1>أسعار الموبايلات في مصر</h1>
<p>جدول أسعار الموبايلات المتاحة في مصر، محدّث تلقائيًا كل يوم من متاجر رسمية وموثوقة. آخر تحديث: <b>${arDate(data.as_of)}</b> — ${AR(items.length)} سعرًا لـ ${AR(brands.length)} ماركة.</p>
<p class="eg-note">الأسعار كما هي معلنة في المتجر في يوم التحديث، وقد تختلف حسب اللون والسعة والعروض والتقسيط. السعر النهائي هو ما يظهر في صفحة الشراء. أي موبايل لا يوجد له سعر معلن في المصادر لا يظهر في الجدول.</p>
<div class="eg-top">${chips}</div>
<div class="eg-top"><input class="eg-search" id="egSearch" type="search" placeholder="ابحث عن موديل (مثال: آيفون 17، ريدمي، A37)" aria-label="بحث في الأسعار"><span class="eg-count" id="egCount"></span></div>
<div id="egList">${sections}</div>
<p class="eg-note" id="egEmpty" style="display:none">لا يوجد موديل مطابق. جرّب كلمة أخرى أو اضغط «الكل».</p>
<h2>إزاي بنحدّث الأسعار؟</h2>
<p class="eg-note">نقرأ السعر المعلن مباشرة من صفحة المنتج في كل متجر مرة واحدة يوميًا (${esc(storeList)}). لو تغيّر سعر بأكثر من ٣٠٪ في يوم واحد، منعرضهوش ومنحتفظ بالسعر السابق لحد ما يتأكد، لأن ده غالبًا خطأ في السعر أو عرض مؤقت. لو السحب فشل بالكامل، الصفحة تفضل زي ما هي بآخر أسعار صحيحة.</p>
<h2>أسعار ومواصفات بالتفصيل</h2>
<p class="eg-note">لكل موبايل صفحة فيها المواصفات الكاملة من الموقع الرسمي للشركة المصنعة، ومقارنات مباشرة بين الموديلات المتقاربة.</p>
<ul><li><a href="/phones/">دليل الهواتف: الأسعار والمواصفات</a></li><li><a href="/compare/">مقارنات بين الهواتف</a></li><li><a href="/category/phones/">كل أخبار الهواتف</a></li></ul>
${phoneNews.length ? `<h2>آخر أخبار الموبايلات</h2><ul>${phoneNews.map(a => `<li><a href="${esc(a.path)}">${esc(a.title)}</a></li>`).join('')}</ul>` : ''}
<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.1rem">📲 عايز تعرف السعر أول ما يتغير؟</b><br><span style="font-size:.92rem;opacity:.92">كل أخبار الموبايلات والأسعار في قناة واحدة.</span><br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:10px 26px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div>
</div>
${jsonLd(items, data.as_of)}
<script>
(function(){
 var rows=[].slice.call(document.querySelectorAll('.eg-row')),heads=[].slice.call(document.querySelectorAll('.eg-brand-h'));
 var q=document.getElementById('egSearch'),cnt=document.getElementById('egCount'),empty=document.getElementById('egEmpty'),brand='';
 function apply(){
  var term=(q.value||'').trim().toLowerCase(),shown=0;
  rows.forEach(function(r){
   var okB=!brand||r.getAttribute('data-brand')===brand;
   var okQ=!term||r.getAttribute('data-q').indexOf(term)>-1;
   var on=okB&&okQ;r.classList.toggle('eg-hide',!on);if(on)shown++;
  });
  heads.forEach(function(h){
   var b=h.getAttribute('data-brand'),any=rows.some(function(r){return r.getAttribute('data-brand')===b&&!r.classList.contains('eg-hide')});
   var tbl=h.nextElementSibling;h.classList.toggle('eg-hide',!any);if(tbl)tbl.classList.toggle('eg-hide',!any);
  });
  cnt.textContent=shown+' سعر';
  empty.style.display=shown?'none':'block';
 }
 document.querySelectorAll('.eg-chip').forEach(function(c){
  c.addEventListener('click',function(){
   brand=c.getAttribute('data-brand')||'';
   document.querySelectorAll('.eg-chip').forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});
   apply();
  });
 });
 q.addEventListener('input',apply);apply();
})();
</script>`;

  const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
  const headPart = shell.slice(0, shell.indexOf('<main'));
  const footPart = shell.slice(shell.indexOf('<footer'));
  const title = `أسعار الموبايلات في مصر ${new Date(data.as_of).getFullYear()} — محدّثة يوميًا | TD بالعربي`;
  const desc = `أسعار ${items.length} موبايل في مصر محدّثة يوميًا من متاجر رسمية: ${brands.slice(0, 6).map(b => BRANDS[b]?.ar || b).join('، ')}. سعر كل سعة ومتجر وتاريخ التحديث.`;
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${BASE}/prices/">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${BASE}/prices/">`);
  if (!h.includes('>أسعار الموبايلات</a>')) h = h.replace('<a href="/free-tools/">أدوات</a>', '<a href="/prices/">أسعار الموبايلات</a> <a href="/free-tools/">أدوات</a>');
  const html = h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:1000px;margin:0 auto">${body}</div></div></main>\n` + footPart;
  fs.mkdirSync('prices', { recursive: true });
  fs.writeFileSync('prices/index.html', html);
  return { html, items: items.length };
}

// ---------- homepage blocks ----------
const HOME_CSS = `<style>
.eg-home{margin:22px 0;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;background:#fff}
.eg-home-h{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:14px 16px;background:linear-gradient(135deg,#0b1530,#1e293b);color:#fff}
.eg-home-h h2{margin:0;font-size:1.15rem;color:#fff}
.eg-home-h span{font-size:.82rem;opacity:.85}
.eg-home-h a{background:#fff;color:#0b1530;font-weight:800;padding:7px 16px;border-radius:8px;font-size:.9rem;text-decoration:none}
.eg-hl{display:block}
.eg-hr{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 16px;border-bottom:1px solid #eef2f7;text-decoration:none;color:inherit}
.eg-hr:last-child{border-bottom:0}
.eg-hr:hover{background:#f8fafc}
.eg-hn{font-weight:700;font-size:.97rem;line-height:1.5}
.eg-hn i{display:block;font-style:normal;font-size:.8rem;color:#64748b;font-weight:600}
.eg-hp{font-weight:800;font-size:1.02rem;white-space:nowrap;color:#0f172a}
.eg-hp small{font-weight:600;font-size:.78rem;color:#64748b}
.eg-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:22px 0}
.eg-stat{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:14px;text-align:center}
.eg-stat b{display:block;font-size:1.45rem;color:#c62828}
.eg-stat span{font-size:.82rem;color:#64748b}
.eg-rev{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.eg-rev a{display:block;border:1px solid #e5e7eb;border-radius:12px;padding:14px;background:#fff;text-decoration:none;color:inherit}
.eg-rev b{display:block;font-size:.98rem;line-height:1.6;margin-bottom:6px}
.eg-rev span{font-size:.8rem;color:#64748b}
@media(max-width:700px){.eg-stats{grid-template-columns:repeat(2,1fr)}.eg-rev{grid-template-columns:1fr}}
[data-theme=dark] .eg-home{background:#17181d;border-color:#2a2c34}
[data-theme=dark] .eg-hr{border-bottom-color:#2a2c34;color:#ececef}
[data-theme=dark] .eg-hr:hover{background:#202229}
[data-theme=dark] .eg-hn i,[data-theme=dark] .eg-hp small,[data-theme=dark] .eg-stat span,[data-theme=dark] .eg-rev span{color:#94a3b8}
[data-theme=dark] .eg-hp,[data-theme=dark] .eg-rev b{color:#f1f5f9}
[data-theme=dark] .eg-stat,[data-theme=dark] .eg-rev a{background:#17181d;border-color:#2a2c34}
[data-theme=dark] .eg-stat b{color:#f87171}
</style>`;

function homeBlock(data) {
  const items = data.items || [];
  // most-searched families first, then the cheapest of each remaining brand, so the block never shows only budget phones
  const POP = [/آيفون 1[5-8]/, /جالاكسي S2[5-6]/, /جالاكسي A[0-9]{2}/, /ريديمي نوت/, /رينو/, /هوت 7/];
  const used = new Set();
  const pick = [];
  for (const re of POP) {
    const hit = items.filter(r => re.test(r.name_ar) && !used.has(r.key)).sort((a, b) => a.price - b.price)[0];
    if (hit) { pick.push(hit); used.add(hit.key); }
    if (pick.length >= 6) break;
  }
  if (pick.length < 6) {
    for (const b of [...new Set(items.map(r => r.brand))].sort((a, b) => brandRank(a) - brandRank(b))) {
      if (pick.length >= 6) break;
      if (pick.some(r => r.brand === b)) continue;
      const hit = items.filter(r => r.brand === b && !used.has(r.key)).sort((a, b) => a.price - b.price)[0];
      if (hit) { pick.push(hit); used.add(hit.key); }
    }
  }
  const rows = pick.map(r => `<a class="eg-hr" href="/prices/"><span class="eg-hn">${esc(r.name_ar)}<i>${r.storage ? esc(cap(r.storage)) + ' · ' : ''}${esc((STORES[r.store] || {}).short || r.store)}</i></span><b class="eg-hp">${AR(fmt(r.price))} <small>جنيه</small></b></a>`).join('');
  return `<!--PRICES-HOME-START--><section class="eg-home" id="prices-home" aria-label="أسعار الموبايلات في مصر">
<div class="eg-home-h"><div><h2>أسعار الموبايلات في مصر</h2><span>محدّثة ${arDate(data.as_of)} · ${AR((data.items || []).length)} سعرًا لـ ${AR([...new Set(items.map(r => r.brand))].length)} ماركة</span></div><a href="/prices/">كل الأسعار ←</a></div>
<div class="eg-hl">${rows}</div>
</section><!--PRICES-HOME-END-->`;
}

function statsBlock(data, articles) {
  const sources = (data.sources || []).filter(s => s.ok).length || (data.stores || []).length;
  return `<!--STATS-HOME-START--><section id="stats" aria-label="إحصائيات الموقع">
<div class="sb-section-header"><h2>الإحصائيات</h2></div>
<div class="eg-stats">
<div class="eg-stat"><b>${AR(fmt(articles.length))}</b><span>مقال منشور</span></div>
<div class="eg-stat"><b>${AR(fmt((data.items || []).length))}</b><span>سعر موبايل متابع</span></div>
<div class="eg-stat"><b>${AR(fmt(sources))}</b><span>مصدر أسعار</span></div>
<div class="eg-stat"><b>${arDate(data.as_of)}</b><span>آخر تحديث للأسعار</span></div>
</div></section><!--STATS-HOME-END-->`;
}

function reviewsBlock(articles) {
  const RE = /(تجربة|مراجعة|مراجعات|أفضل|مقارنة)/;
  const picks = articles.filter(a => RE.test(a.title)).slice(0, 3);
  const cards = picks.map(a => `<a href="${esc(a.path)}"><b>${esc(a.title)}</b><span>${esc((a.excerpt || '').slice(0, 90))}</span></a>`).join('');
  return `<!--REVIEWS-HOME-START--><section id="reviews" aria-label="المراجعات والتجارب">
<div class="sb-section-header"><h2>المراجعات والتجارب</h2><a href="/reviews/" class="sb-view-all">كل المراجعات</a></div>
<div class="eg-rev">${cards || '<a href="/phones/"><b>دليل الهواتف: المواصفات والأسعار</b><span>مواصفات كاملة وأسعار محدثة لكل هاتف</span></a>'}</div>
<p style="font-size:.88rem;margin:10px 0 0"><a href="/reviews/">كل المراجعات</a> · <a href="/phones/">مواصفات وأسعار الهواتف</a> · <a href="/compare/">مقارنات مباشرة</a> · <a href="/guides/">الأدلة</a></p>
</section><!--REVIEWS-HOME-END-->`;
}

function patchHome(data, articles) {
  const f = 'index.html';
  if (!fs.existsSync(f)) return;
  let h = fs.readFileSync(f, 'utf8');
  const put = (start, end, html, anchor) => {
    const re = new RegExp(start + '[\\s\\S]*?' + end);
    if (re.test(h)) { h = h.replace(re, () => html); return; }
    if (h.includes(anchor)) { h = h.replace(anchor, () => html + '\n    ' + anchor); return; }
    console.log('[prices] anchor not found for', start);
  };
  // prices block: right under the hero (top of the page, above the tools strip)
  put('<!--PRICES-HOME-START-->', '<!--PRICES-HOME-END-->', homeBlock(data), '<section class="tb-sec" aria-label="أدوات مجانية على تيليجرام">');
  put('<!--STATS-HOME-START-->', '<!--STATS-HOME-END-->', statsBlock(data, articles), '<div class="sb-content-row">');
  put('<!--REVIEWS-HOME-START-->', '<!--REVIEWS-HOME-END-->', reviewsBlock(articles), '<div class="sb-content-row">');
  if (!h.includes('>أسعار الموبايلات</a>')) h = h.replace('<a href="/free-tools/">أدوات</a>', '<a href="/prices/">أسعار الموبايلات</a> <a href="/free-tools/">أدوات</a>');
  const cssTag = '<!--PRICES-CSS-START-->' + HOME_CSS + '<!--PRICES-CSS-END-->';
  if (/<!--PRICES-CSS-START-->[\s\S]*?<!--PRICES-CSS-END-->/.test(h)) h = h.replace(/<!--PRICES-CSS-START-->[\s\S]*?<!--PRICES-CSS-END-->/, () => cssTag);
  else h = h.replace('</head>', () => cssTag + '</head>');
  fs.writeFileSync(f, h);
}

function addToPagesJson() {
  const f = 'data/phones/pages.json';
  let arr = rj(f, []);
  if (!Array.isArray(arr)) arr = [];
  if (!arr.includes('/prices/')) { arr.unshift('/prices/'); fs.writeFileSync(f, JSON.stringify(arr, null, 1) + '\n'); }
}

function build() {
  const data = rj(DATA, { as_of: today, items: [], sources: [] });
  if (!data.items || !data.items.length) { console.log('[prices] no data - page not built'); return; }
  const list = rj('data/articles/list.json', []);
  const articles = Array.isArray(list) ? list : (list.articles || []);
  const r = buildPage(data, articles);
  patchHome(data, articles);
  addToPagesJson();
  console.log(`[prices] built /prices/ with ${r.items} rows; homepage blocks updated`);
}

if (process.argv.includes('--fetch')) await fetchAll();
if (process.argv.includes('--build')) build();
