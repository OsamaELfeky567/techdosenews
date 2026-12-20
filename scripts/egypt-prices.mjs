// أسعار الموبايلات في مصر: سحب يومي من متجر تجزئة كبير + المتجر الرسمي للعلامة، تحقق من الأرقام، ثم بناء /prices/ وبلوك الصفحة الرئيسية.
// Usage: node scripts/egypt-prices.mjs --fetch [--build] | --build
// Rules: no invented prices. A model with no real listed price is not shown. A price that moves >30% in a day is
// rejected (the previous price is kept) and recorded as an alert. If every source fails, nothing is written and the
// process exits 1 so the workflow turns red.
import fs from 'fs';
import path from 'path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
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
      const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'ar,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(45000) });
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
  miamicenter: { name: 'ميامي سنتر', short: 'ميامي سنتر', url: 'https://miamicenters.com', kind: 'retailer' },
  mobilaty: { name: 'موبيلاتي', short: 'موبيلاتي', url: 'https://mobilaty.com', kind: 'retailer' },
  elhashimstore: { name: 'الهاشم ستور', short: 'الهاشم ستور', url: 'https://elhashimstore.com', kind: 'retailer' },
  elavocatomobile: { name: 'إلافوكاتو موبايل', short: 'إلافوكاتو', url: 'https://elavocatomobile.net', kind: 'retailer' },
  smartkoshk: { name: 'سمارت كوشك', short: 'سمارت كوشك', url: 'https://smartkoshk.com', kind: 'retailer' },
  gadedly: { name: 'جاددلي', short: 'جاددلي', url: 'https://gadedly.com', kind: 'retailer' },
  ehabgroup: { name: 'إيهاب جروب', short: 'إيهاب جروب', url: 'https://ehabgroup.com', kind: 'retailer' },
  itoucheg: { name: 'آي تاتش', short: 'آي تاتش', url: 'https://itoucheg.com', kind: 'retailer' },
  ennap: { name: 'إناب', short: 'إناب', url: 'https://ennap.com', kind: 'retailer' },
  samsung: { name: 'سامسونج مصر (الموقع الرسمي)', short: 'سامسونج مصر', url: 'https://www.samsung.com/eg/smartphones/all-smartphones/', kind: 'official' },
  jumia: { name: 'جوميا مصر', short: 'جوميا', url: 'https://www.jumia.com.eg/mobile-phones/', kind: 'marketplace' },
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
    // Arabic word glued to the model number ("رينو15", "رينو16F"): translate the stem, keep the number
    const glued = w.match(/^([\u0621-\u064A]+)(\d[A-Za-z0-9]*)$/);
    if (glued && EN_WORDS[glued[1]]) { push(EN_WORDS[glued[1]] + glued[2]); continue; }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
const brandKeyOf = v => {
  const s = String(v || '').toLowerCase();
  for (const k of Object.keys(BRANDS)) if (s.includes(k)) return k;
  // titles that name the model line instead of the brand ("iPhone 17 Pro Max", "Galaxy A17")
  if (/iphone|آيفون|ايفون|أيفون/.test(s)) return 'apple';
  if (/galaxy|جالاكسي|جلاكسى|جالكسي/.test(s)) return 'samsung';
  return null;
};

// ---------- source: Dream 2000 (Shopify product JSON) ----------
const NOT_PHONE = /(كيبل|جراب|شاحن|سماع[هة]|ساع[هة]|تابلت|تاب|باور|بطاري[هة]|كارت|ميموري|هولدر|ستاند|محول|أدابتر|ادابتر|سكرين|حماية|حمايه|كفر)/i;
// Used / refurbished / ABM listings must never be mixed into the "new price" range: one second-hand listing drags
// the low end down and the reader thinks the new price is wrong. They are tagged and shown in their own section.
// The check runs on the raw store title, before tidyName strips words like "86%" or "Refurbished".
const USED_MARK = /(refurb|refurbished|renewed|pre-?owned|open[\s-]*box|\bused\b|upgrade|\babm\b|like[\s-]*new|بفتحة|مستعمل|استعمال|مستخدم|مجدّد|مجدد|ريفيربش|تجديد)/i;
const USED_PCT = /\b(8[0-9]|9[0-9])\s*%/;      // "86% TAX" = battery health of a used unit
const isUsedListing = (...names) => {
  const t = names.filter(Boolean).join(' ');
  return USED_MARK.test(t) || USED_PCT.test(t);
};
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
    const j = JSON.parse(await get(`https://dream2000.com/collections/mobiles/products.json?limit=250&page=${page}&sort_by=best-selling`));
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


// ---------- source: Miami Center (WooCommerce Store API, popularity order) ----------
const EN_NOT_PHONE = /(case|cover|charger|cable|earbuds|earpods|airpods|pods|pencil|buds|headphone|watch|band|tag|tablet|ipad|power\s?bank|battery|holder|screen protector|protector|tempered|glass|adapter|memory card|keyboard|mouse|speaker|tv|monitor|laptop|stylus|sim card|selfie stick|tripod)/i;
async function fetchWoo(id, base) {
  const rows = [];
  for (let page = 1; page <= 8; page++) {
    const j = JSON.parse(await get(`${base}/wp-json/wc/store/v1/products?per_page=100&page=${page}&orderby=popularity&order=desc`));
    const ps = Array.isArray(j) ? j : [];
    if (!ps.length) break;
    for (const p of ps) {
      const raw = String(p.name || '').replace(/&#8211;|&#8212;/g, '-').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ');
      if (EN_NOT_PHONE.test(raw) || NOT_PHONE.test(raw)) continue;
      const brand = brandKeyOf(raw);
      if (!brand) continue;
      const minor = Number(p.prices && p.prices.currency_minor_unit);
      const rawPrice = (p.prices && p.prices.price_range && p.prices.price_range.min_amount) || (p.prices && p.prices.price) || '0';
      const price = Math.round(parseFloat(rawPrice) / Math.pow(10, Number.isFinite(minor) ? minor : 0));
      if (!(price >= 1500) || price > 1000000) continue;
      const caps = takeCaps(raw);
      if (!/\d/.test(raw)) continue;                                  // a phone name always carries a model number
      let cleaned = spell(cleanTitle(raw)).replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      if (!caps.storage) {
        // a standalone 32/64/128/256/512/1024 in the title is the capacity ("Galaxy A17 128 Light Blue")
        const m = raw.match(/(?:^|[^a-z0-9])(32|64|128|256|512|1024)(?![a-z0-9])/i);
        if (m) {
          caps.storage = parseInt(m[1], 10);
          cleaned = cleaned.replace(new RegExp('(^|\\s)' + m[1] + '(?=\\s|$)'), ' ').replace(/\s+/g, ' ').trim();
        }
      }
      const bw = BRANDS[brand].ar;
      if (!cleaned.startsWith(bw)) cleaned = `${bw} ${cleaned}`;
      rows.push({
        key: `${id}|${brand}|${cleaned}|${caps.ram || ''}|${caps.storage || ''}`,
        store: id, brand,
        name_ar: cleaned, name_en: englishName(cleaned, BRANDS[brand].en),
        ram: caps.ram, storage: caps.storage, price,
        url: p.permalink || base + '/', date: today,
      });
    }
    if (ps.length < 100 && page > 1) break;
    await sleep(700);
  }
  const merged = new Map();
  for (const r of rows) { const prev = merged.get(r.key); if (!prev || r.price < prev.price) merged.set(r.key, r); }
  return [...merged.values()];
}

// ---------- source: generic Shopify collections (best-selling order) ----------
// Titles from these shops carry full spec sheets ("... 6.7\" AMOLED, 120Hz, 50MP ..."), so the model name is
// taken from the head of the title only, then run through the same Arabic normaliser as the other sources.
function phoneNameFromTitle(t) {
  let s = String(t || '').replace(/&#8211;|&#8212;/g, '-').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ');
  s = s.split(/[,،]/)[0];
  s = s.replace(/\d+(\.\d+)?\s*["”]/g, ' ');
  s = s.replace(/\s+\d+(\.\d+)?\s*(inch|بوصة)\b.*$/i, ' ');
  s = s.replace(/\s+(with|with\s+)?\d+(\.\d+)?\s*(gb|tb)\b.*$/i, ' ');
  s = s.replace(/\s+(5G|4G|LTE)\b.*$/i, m => ' ' + m.trim());
  // the Arabic brand prefix is added later, so drop the Latin brand word that would repeat it
  s = s.replace(/^\s*(samsung|apple|xiaomi|oppo|realme|honor|infinix|tecno|vivo|nokia|motorola|huawei|itel|nothing|google|oneplus|hmd|redmi)\b[\s\-]*/i, ' ');
  s = s.replace(/^\s*phone\b[\s\-]*/i, ' ');
  return s.replace(/\s+/g, ' ').trim();
}
async function fetchShopify(id, base, handles) {
  const best = new Map();
  for (const h of handles) {
    for (let page = 1; page <= 4; page++) {
      let j;
      try { j = JSON.parse(await get(`${base}/collections/${h}/products.json?limit=250&page=${page}&sort_by=best-selling`)); }
      catch { break; }
      const ps = j.products || [];
      for (const p of ps) {
        const full = String(p.title || '');
        if (EN_NOT_PHONE.test(full) || NOT_PHONE.test(full)) continue;
        const brand = brandKeyOf(p.vendor) || brandKeyOf(full);
        if (!brand) continue;
        const head = phoneNameFromTitle(full);
        if (!/\d/.test(head)) continue;
        const caps = takeCaps(full);
        let cleaned = spell(cleanTitle(head)).replace(/\s+/g, ' ').trim();
        if (cleaned.replace(/[^\u0621-\u064aa-zA-Z0-9]/g, '').length < 3) continue;
        if (!cleaned.startsWith(BRANDS[brand].ar)) cleaned = `${BRANDS[brand].ar} ${cleaned}`;
        for (const v of p.variants || []) {
          const price = Math.round(parseFloat(v.price || '0'));
          if (!v.available || !(price >= 1500) || price > 1000000) continue;
          const fromOpts = parseOptions(v);
          const ram = fromOpts.ram ?? caps.ram;
          const storage = fromOpts.storage ?? caps.storage;
          const key = `${id}|${brand}|${cleaned}|${ram || ''}|${storage || ''}`;
          const prev = best.get(key);
          if (!prev || price < prev.price) best.set(key, { brand, name_ar: cleaned, ram, storage, price, handle: p.handle });
        }
      }
      if (ps.length < 250) break;
      await sleep(700);
    }
    await sleep(400);
  }
  return [...best.entries()].map(([key, v]) => ({
    key, store: id, brand: v.brand,
    name_ar: v.name_ar, name_en: englishName(v.name_ar, BRANDS[v.brand].en),
    ram: v.ram, storage: v.storage, price: v.price,
    url: `${base}/products/${v.handle}`, date: today,
  }));
}

// ---------- best sellers: merge each store's own popularity order, then high/low/average across stores ----------
const BS = 'data/phones/best-sellers.json';
// best-seller row -> comparison page, written by scripts/phones.mjs --build
const CMPLINKS = (() => { try { return JSON.parse(fs.readFileSync('data/phones/compare-links.json', 'utf8')); } catch { return {}; } })();
// the same phone in another storage/RAM variant (or with/without 5G in the name) links to the same comparison page
const cmpNorm = k => String(k || '').toLowerCase().split('|').slice(0, 2).join('|').replace(/\b(5g|4g)\b/g, '').replace(/\s+/g, ' ').trim();
const CMPBYFAMILY = (() => { const m = {}; for (const [k, v] of Object.entries(CMPLINKS)) { const f = cmpNorm(k); if (f && !m[f]) m[f] = v; } return m; })();
const cmpLink = r => CMPLINKS[r.key] || CMPBYFAMILY[cmpNorm(r.key)] || '';
const WORDMAP = [[/جالاكسي|جلاكسى|جالكسي/g, 'galaxy'], [/آيفون|ايفون|أيفون/g, 'iphone'], [/ريد\s?مي/g, 'redmi'], [/برو\s?ماكس/g, 'pro max'], [/برو/g, 'pro'], [/بلس|بلاس/g, 'plus'], [/الترا|ألترا/g, 'ultra'], [/لايت/g, 'lite'], [/ايدج|إيدج/g, 'edge'], [/فولد/g, 'fold'], [/فليب/g, 'flip'], [/نوت/g, 'note']];
const COLOR_RE = /(أسود|اسود|ابيض|أبيض|ازرق|أزرق|أخضر|اخضر|بنفسجي|ذهبي|فضي|رمادي|وردي|احمر|أحمر|تيتانيوم|black|white|blue|green|purple|gold|silver|grey|gray|pink|red|titanium|light|dark|midnight|space|starlight|navy|cream|mint)/gi;
const VENDOR_RE = /\b(samsung|apple|xiaomi|oppo|realme|honor|infinix|tecno|vivo|nokia|motorola|huawei|itel|nothing|hmd|google|oneplus)\b/gi;
function modelSlug(r) {
  let s = ' ' + String(r.name_ar || '').toLowerCase() + ' ';
  for (const [re, to] of WORDMAP) s = s.replace(re, to);
  // the same Samsung phone is listed as "Galaxy A37", "A37" and "A37 8G": the line name is not part of the
  // model, so it goes too and the three listings land in one row (19 Dec 2026)
  s = s.replace(/\bgalaxy\b/g, ' ');
  s = s.replace(/[\u0600-\u06ff]+/g, ' ');          // leftover Arabic is brand or filler
  s = s.replace(VENDOR_RE, ' ').replace(COLOR_RE, ' ');
  // 19 Dec 2026 (owner via main): "Samsung A37 8G 5G" kept its RAM shorthand, so modelSlug gave "a37 8g 5g"
  // and the same phone split into a second best-seller row - one offer per row instead of the three 256 GB
  // offers the scrape actually had. A bare "8G" is stripped only when another token proves it is the RAM
  // (followed by 4G/5G or by a capacity); a trailing "5G" is the phone's own name and stays.
  s = s.replace(/\b\d+\s*g\b(?=\s*(?:4g|5g|\d+\s*(?:gb|tb))\b)/g, ' ');
  s = s.replace(/\b\d+\s*(gb|tb)\b/g, ' ').replace(/\b\d+\s*\/\s*\d+\b/g, ' ');
  s = s.replace(/\b(32|64|128|256|512|1024)\b/g, ' ');          // a bare capacity is not part of the model name
  s = s.replace(/[^a-z0-9+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}
const EN_JUNK = /\b(scooter|vacuum|fridge|refrigerator|washing machine|air conditioner|microwave|blender|fan|iron|kettle|toaster|headphones?|earbuds?|airpods|speaker|soundbar|power ?bank|smart ?watch|watch|band|tablet|ipad|laptop|macbook|magic ?book|imac|mac ?mini|galaxy book|monitor|projector|freestyle|printer|camera|lens|drone|router|console|controller|tv|television|charger|cable|case|cover|protector)\b/i;
function tidyName(n) {
  return String(n || '')
    .replace(/\b(best price|price in egypt|in egypt|free shipping|original|brand new|new arrival)\b/gi, ' ')
    .replace(/\b(ram|storage|rom)\b/gi, ' ')
    .replace(/\bsnapdragon\s*\d+\s*[a-z]?\b/gi, ' ')
    .replace(/\b(deep|natural|desert|alpine|sage|graphite|obsidian|lavender|lavander)\b/gi, ' ')
    .replace(/\b(super\s+)?(amoled|ltpo|oled|ips\s*lcd|ips|lcd|retina|xdr|dynamic)\b/gi, ' ')
    .replace(/\b\d+\s*mp\b/gi, ' ')
    .replace(/\bcamera\b/gi, ' ')
    .replace(/\bip6[5-9]\b/gi, ' ')
    .replace(/\b(display|helio|sony|exynos|mediatek|dimensity|battery|mah|warranty|local|month|inch|screen)\b.*$/i, ' ')
    .replace(/(^|\s)(\S+)(\s+\2)(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)(\S+)(\s+\2)(?=\s|$)/g, '$1$2')
    .replace(/\b\d{2,3}\s*hz\b/gi, ' ')
    .replace(/\bgen\s*\d\b/gi, ' ')
    .replace(/\b(tax|dual sim|esim|e-sim|nfc|wifi|bluetooth)\b/gi, ' ')
    .replace(/\s+[A-Z]$/, '')
    .replace(/\b(black|white|blue|green|purple|gold|silver|grey|gray|pink|red|titanium|light|dark|midnight|space|starlight|navy|cream|mint|aurora|ice|plum)\b/gi, ' ')
    .replace(/\b(4g|5g)\s*(?=$)/i, (m) => m.toUpperCase())
    .replace(/\s{2,}/g, ' ').replace(/\s*[-–]\s*$/, '').trim();
}
const modelKey = r => `${r.brand}|${modelSlug(r)}|${r.storage || ''}`;

// 19 Dec 2026 (owner via main): a store title that lost its model number ("OPPO 4G") and a feature
// phone ("Nokia 2720 Flip") both reached the best-seller table and then asked for a comparison page.
// Neither is a smartphone model we want a page for, so they are dropped at the source of the table.
function junkModelRow(r) {
  const slug = modelSlug(r).replace(/\b(4g|5g|lte)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\d/.test(slug)) return true;                       // no model number left in the name ("OPPO 4G", "HONOR Choice")
  if (!r.storage && Number(r.price || 0) < 2500) return true; // no capacity at a feature-phone price (Nokia 2720 Flip)
  return false;
}
function buildBestSellers(items, rankLists) {
  items = items.filter(r => !junkModelRow(r));
  const byModel = new Map();
  for (const r of items) {
    const mk = modelKey(r);
    if (!byModel.has(mk)) byModel.set(mk, []);
    byModel.get(mk).push(r);
  }
  // 19 Dec 2026 (owner via main): "Xiaomi A7" and "Xiaomi A7 4G" are one phone split into two rows.
  // A row whose slug is another row's slug plus a bare network suffix folds into that row; two rows
  // that differ in more than the suffix (Galaxy A17 4G vs A17 5G) are left alone.
  for (const mk of [...byModel.keys()]) {
    const [brand, slug, storage] = mk.split('|');
    const base = String(slug || '').replace(/\s+(4g|5g)$/i, '').trim();
    if (!base || base === slug) continue;
    const target = `${brand}|${base}|${storage || ''}`;
    if (target === mk || !byModel.has(target)) continue;
    byModel.get(target).push(...byModel.get(mk));
    byModel.delete(mk);
  }
  const byStoreKey = new Map(items.map(r => [r.key, r]));
  const score = new Map();
  for (const [, keys] of rankLists) {
    keys.forEach((k, i) => {
      const r = byStoreKey.get(k); if (!r) return;
      const w = Math.max(0, 50 - i) / 50;            // only the store's top 50 count towards "best seller"
      if (w <= 0) return;
      const mk = modelKey(r);
      score.set(mk, (score.get(mk) || 0) + w);
    });
  }
  const rows = [];
  for (const [mk, sc] of score) {
    const prices = byModel.get(mk) || [];
    if (!prices.length) continue;
    // the range is built from new listings only; used/refurbished ones are counted, never mixed in
    const fresh = prices.filter(p => p.cond !== 'used');
    const base = fresh.length ? fresh : prices;
    const usedPrices = prices.filter(p => p.cond === 'used');
    const vals = base.map(p => p.price);
    const high = Math.max(...vals), low = Math.min(...vals);
    const rep = base.find(p => p.price === low) || base[0];
    rows.push({
      key: mk, brand: rep.brand, name_ar: tidyName(rep.name_ar), name_en: tidyName(rep.name_en || ''),
      ram: rep.ram, storage: rep.storage,
      // 19 Dec 2026 (owner via main): the row must say how many offers it stands on, and the average is the mean
      // of them - the old value was the midpoint of min and max, which is not an average of anything.
      high, low, avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length),
      offers: base.length,
      stores: new Set(base.map(p => p.store)).size,
      score: Math.round(sc * 100) / 100,
      cond: fresh.length ? 'new' : 'used',
      used_count: usedPrices.length,
      used_low: usedPrices.length ? Math.min(...usedPrices.map(p => p.price)) : null,
    });
  }
  rows.sort((a, b) => b.score - a.score || b.stores - a.stores || a.low - b.low);
  return { as_of: today, generated_at: nowIso, count: rows.length, items: rows.slice(0, 40) };
}

// ---------- source: Jumia Egypt (ملف السحب اليومي scripts/jumia-prices.mjs — بدون طلبات شبكة هنا) ----------
const JUMIA = 'data/phones/jumia-prices.json';
async function fetchJumia() {
  const j = rj(JUMIA, { models: [] });
  const models = Array.isArray(j.models) ? j.models : [];
  if (!models.length) throw new Error('jumia-prices.json فاضي — السحب اليومي لجوميا ماشتغلش');
  if (j.as_of && j.as_of !== today) throw new Error(`آخر سحب جوميا بتاريخ ${j.as_of} مش النهاردة`);
  return models.map(m => ({
    key: `jumia|${m.brand}|${m.name_ar}|${m.ram || ''}|${m.storage || ''}`,
    store: 'jumia', brand: m.brand,
    name_ar: m.name_ar, name_en: m.name_en || '',
    ram: m.ram || null, storage: m.storage || null,
    price: m.price, url: m.url, date: m.date || j.as_of,
  }));
}

// Owner via main, 18 Dec 2026: one price source per market. Egypt reads Jumia only; the other
// retailers below are kept as adapters but are no longer part of the daily pull, so no row on the
// page can come from two different stores. Saudi Arabia reads extra.com only (scripts/gulf-prices.mjs).
const ADAPTERS = [
  ['jumia', fetchJumia],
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
  const rankLists = new Map();
  let live = 0;

  const ONLY = String(process.env.ONLY || '').split(',').map(x => x.trim()).filter(Boolean);
  for (const [id, fn] of ADAPTERS) {
    if (ONLY.length && !ONLY.includes(id)) continue;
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
    rankLists.set(id, rows.map(r => r.key));   // the adapter returns rows in the store's own popularity order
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

  for (const r of items) r.cond = isUsedListing(r.name_ar, r.name_en) ? 'used' : 'new';
  for (const r of items) {
    r.name_ar = tidyName(r.name_ar);
    if (r.name_en) { r.name_en = tidyName(r.name_en); if (r.name_en.length < 4) r.name_en = ''; }
  }
  for (let i = items.length - 1; i >= 0; i--) if (EN_JUNK.test(items[i].name_ar)) items.splice(i, 1);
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

  const bs = buildBestSellers(items, rankLists);
  if (bs.items.length) fs.writeFileSync(BS, JSON.stringify(bs, null, 1) + '\n');
  console.log(`[prices] best sellers: ${bs.items.length} models from ${rankLists.size} ranking source(s)`);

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
    return `<tr class="eg-row" data-brand="${esc(r.brand)}" data-p="${r.low}" data-q="${esc((r.name_ar + ' ' + (r.name_en || '')).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(r.name_ar)}</b>${r.name_en && r.name_en !== r.name_ar ? `<span class="eg-en">${esc(r.name_en)}</span>` : ''}${cmpLink(r) ? `<a href="${cmpLink(r)}" style="display:inline-block;margin-top:4px;font-size:.85rem;font-weight:700;color:#1d4ed8;text-decoration:none">⚖️ قارن مع منافسه</a>` : ''}</td>
<td data-label="الذاكرة">${r.storage ? esc(cap(r.storage)) : '—'}${r.ram ? `<span class="eg-ram">رام ${esc(cap(r.ram))}</span>` : ''}</td>
<td data-label="السعر" class="eg-price">${AR(fmt(r.price))} <small>جنيه</small></td>
<td data-label="الحالة">${r.held ? '<span class="eg-held" title="سعر لم يتأكد تحديثه اليوم">مُعلَّق</span>' : 'سعر معلن'}</td>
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
      offers: { '@type': 'Offer', price: r.price, priceCurrency: 'EGP', availability: 'https://schema.org/InStock', url: r.url, },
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

// Colours come from the theme variables: the page has a dark mode, and hard-coded white rows left the
// phone name and storage pale-on-white there (12 Dec, same defect as the Gulf page).
const CSS = `<style>
.eg-wrap{max-width:1000px;margin:0 auto}
.eg-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0 16px}
.eg-chip{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:20px;padding:6px 14px;font-size:.92rem;font-weight:700;cursor:pointer}
.eg-chip[aria-pressed="true"]{background:#c62828;border-color:#c62828;color:#fff}
.eg-searchrow{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:14px 0 10px}
.eg-searchbox{position:relative;display:block;flex:1 1 220px;min-width:0}
.eg-searchicon{position:absolute;inset-inline-start:14px;top:50%;transform:translateY(-50%);width:18px;height:18px;fill:none;stroke:#94a3b8;stroke-width:2;stroke-linecap:round;pointer-events:none}
.eg-search{width:100%;box-sizing:border-box;padding:11px 14px;padding-inline-start:42px;border:1px solid #cbd5e1;border-radius:12px;font-size:1rem;font-family:inherit;background:#fff}
.eg-brandrow{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;margin:0 0 10px}
.eg-bscroll{display:flex;gap:8px;flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;flex:0 1 auto;min-width:0;padding:2px 0}
.eg-bscroll::-webkit-scrollbar{display:none}
.eg-brandrow .eg-chip{flex:0 0 auto;white-space:nowrap;font-size:.82rem;padding:6px 11px}
.eg-brandrow .eg-extra{display:none}
.eg-brandrow.open{flex-wrap:wrap}
.eg-brandrow.open .eg-bscroll{flex:1 1 100%;flex-wrap:wrap;overflow:visible;order:0}
.eg-brandrow.open .eg-more{order:-1;margin:0 0 8px}
.eg-brandrow.open .eg-extra{display:inline-flex}
.eg-more{flex:0 0 auto;display:inline-flex;align-items:center;gap:3px;font-family:inherit;font-weight:700;font-size:.82rem;color:#c62828;background:#fff;border:1px solid rgba(198,40,40,.5);border-radius:20px;padding:6px 11px;cursor:pointer;white-space:nowrap}
.eg-more svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;transition:transform .2s}
.eg-brandrow.open .eg-more svg{transform:rotate(180deg)}
#egRanges{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;gap:4px;margin:0 0 6px}
#egRanges::-webkit-scrollbar{display:none}
#egRanges .eg-chip{flex:0 0 auto;white-space:nowrap;font-size:.76rem;padding:4px 8px}
.eg-unit{font-size:.68rem;color:#64748b;font-weight:600;white-space:nowrap;flex:0 0 auto}
.eg-count{font-size:.9rem;color:var(--muted,#64748b)}
.eg-t{width:100%;border-collapse:collapse;font-size:.98rem}
.eg-t thead th{background:#0b1530;color:#fff;padding:11px 10px;text-align:right;font-size:.92rem;position:sticky;top:0}
.eg-t td{border-bottom:1px solid var(--border-light,#e5e7eb);padding:11px 10px;vertical-align:top}
.eg-t tbody tr:nth-child(even){background:var(--surface-2,#f8fafc)}
.eg-en{display:block;font-size:.78rem;color:var(--muted,#64748b);direction:ltr;text-align:right;margin-top:2px}
.eg-ram{display:block;font-size:.75rem;color:var(--muted,#64748b)}
.eg-price{font-weight:800;color:var(--text,#0f172a);white-space:nowrap}
.eg-price small{font-weight:600;color:#64748b;font-size:.78rem}
.eg-held{font-size:.68rem;background:#fef3c7;color:#92400e;border-radius:6px;padding:1px 6px}
.eg-used{font-size:.68rem;background:#e0e7ff;color:#3730a3;border-radius:6px;padding:1px 6px;margin-inline-start:6px;white-space:nowrap}
.eg-hide{display:none!important}
.eg-brand-h{font-size:1.05rem;font-weight:800;margin:22px 0 8px;padding-right:10px;border-right:4px solid #c62828}
.eg-note{font-size:.86rem;color:#475569;line-height:1.9}
@media(max-width:700px){
.eg-t thead{display:none}
.eg-t,.eg-t tbody,.eg-t tr,.eg-t td{display:block;width:100%}
.eg-t tr{border:1px solid var(--border-light,#e5e7eb);border-radius:12px;margin:0 0 10px;padding:8px 12px;background:var(--surface,#fff)!important;color:var(--text,#0f172a)}
.eg-t td{border:0;padding:4px 0;display:flex;justify-content:space-between;gap:10px;text-align:left}
.eg-t td::before{content:attr(data-label);font-size:.8rem;color:var(--muted,#64748b);font-weight:700}
.eg-t td[data-label="الهاتف"]{display:block}
.eg-t td[data-label="الهاتف"]::before{display:none}
.eg-en,.eg-ram{text-align:right}
.eg-price{font-size:1.05rem}
}
[data-theme=dark] .eg-chip{background:#17181d;border-color:#2a2c34;color:#ececef}
[data-theme=dark] .eg-search{background:#17181d;border-color:#2a2c34;color:#ececef}
[data-theme=dark] .eg-more{background:#17181d;border-color:rgba(248,113,113,.45);color:#f87171}
[data-theme=dark] .eg-searchicon{stroke:#94a3b8}
[data-theme=dark] .eg-unit{color:#94a3b8}
[data-theme=dark] .eg-count,[data-theme=dark] .eg-en,[data-theme=dark] .eg-ram,[data-theme=dark] .eg-price small,[data-theme=dark] .eg-note,[data-theme=dark] .eg-t td::before{color:#94a3b8}
[data-theme=dark] .eg-t td{border-bottom-color:#2a2c34}
[data-theme=dark] .eg-t tbody tr:nth-child(even){background:#1a1c22}
[data-theme=dark] .eg-t tr{background:#17181d!important;border-color:#2a2c34}
[data-theme=dark] .eg-price{color:#f1f5f9}
[data-theme=dark] .eg-brand-h{color:#ececef}
</style>`;


function bsRows(rows) {
  return rows.map(r => `<tr class="eg-row" data-brand="${esc(r.brand)}" data-p="${r.low}" data-q="${esc((r.name_ar + ' ' + (r.name_en || '')).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(r.name_ar)}</b>${r.cond === 'used' ? '<span class="eg-used">مستعمل/مجدّد</span>' : ''}${r.name_en && r.name_en !== r.name_ar ? `<span class="eg-en">${esc(r.name_en)}</span>` : ''}${cmpLink(r) ? `<a href="${cmpLink(r)}" style="display:inline-block;margin-top:4px;font-size:.85rem;font-weight:700;color:#1d4ed8;text-decoration:none">⚖️ قارن مع منافسه</a>` : ''}</td>
<td data-label="الذاكرة">${r.storage ? esc(cap(r.storage)) : '—'}${r.ram ? `<span class="eg-ram">رام ${esc(cap(r.ram))}</span>` : ''}</td>
<td data-label="أعلى سعر" class="eg-price">${AR(fmt(r.high))} <small>جنيه</small></td>
<td data-label="أقل سعر" class="eg-price">${AR(fmt(r.low))} <small>جنيه</small></td>
<td data-label="المتوسط" class="eg-price"><b>${AR(fmt(r.avg))}</b> <small>جنيه</small></td></tr>`).join('');
}

function jsonLdBest(bs) {
  const list = (bs.items || []).slice(0, 30).map((r, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    item: {
      '@type': 'Product',
      name: r.name_en || r.name_ar,
      url: `${BASE}/prices/`,
      offers: { '@type': 'AggregateOffer', lowPrice: r.low, highPrice: r.high, priceCurrency: 'EGP', offerCount: r.stores || 1 },
    },
  }));
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'ItemList', name: 'أسعار الموبايلات في مصر', itemListElement: list })}</script>`;
}

function buildPage(data, articles) {
  const allItems = data.items || [];
  // name_en is derived from name_ar, so recompute it on every build: a fix in englishName then applies to the
  // rows already stored in the data file, not only to the next fetch.
  // Only fill in words the stored name is missing ("OPPO 5G" -> "OPPO Reno15 5G"); never drop a word the stored
  // name already carries, so a recomputation can only repair a name, not degrade it.
  const fixEn = r => {
    const en = tidyName(englishName(r.name_ar, BRANDS[r.brand]?.en));
    if (!en || en.length < 4 || en === r.name_en) return r;
    const have = String(r.name_en || '').toLowerCase().split(/\s+/).filter(Boolean);
    const want = en.toLowerCase().split(/\s+/).filter(Boolean);
    if (want.every(w => have.includes(w))) return r;              // stored name already complete
    if (have.every(w => want.includes(w))) r.name_en = en;        // recomputed name only adds words
    return r;
  };
  allItems.forEach(fixEn);
  const items = allItems.filter(r => r.store !== 'jumia');   // أسعار جوميا ليها جدول لوحدها تحت
  const byBrand = new Map();
  for (const r of items) {
    if (!byBrand.has(r.brand)) byBrand.set(r.brand, []);
    byBrand.get(r.brand).push(r);
  }
  // Most models first: the filter row shows the six biggest brands, so the order follows the counts.
  const brands = [...byBrand.keys()].sort((a, b) => byBrand.get(b).length - byBrand.get(a).length || brandRank(a) - brandRank(b) || (BRANDS[a]?.ar || a).localeCompare(BRANDS[b]?.ar || b, 'ar'));
  // One scrolling row: الكل + the six brands with the most models; the rest sit behind «كل الماركات».
  const brandChip = (b, extra) => `<button class="eg-chip${extra ? ' eg-extra' : ''}" aria-pressed="false" data-brand="${esc(b)}">${esc(BRANDS[b]?.ar || b)} (${AR(byBrand.get(b).length)})</button>`;
  const chips = `<button class="eg-chip" aria-pressed="true" data-brand="">الكل (${AR(items.length)})</button>` +
    brands.map((b, i) => brandChip(b, i >= 6)).join('');
  const moreBrands = brands.length > 6
    ? `<button type="button" class="eg-more" id="egMoreBrands" aria-expanded="false" aria-controls="egBrandRow"><span class="eg-more-txt">كل الماركات</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>`
    : '';

  const bs = rj(BS, { as_of: today, items: [] });
  // a model whose only listings are used/refurbished stays out of the new-price table and shows in the used section
  const bsItems = (Array.isArray(bs.items) ? bs.items : []).filter(r => r.cond !== 'used').map(fixEn);
  const sections = `<h2 style="font-size:1.1rem;margin:16px 0 10px">الأكثر مبيعًا في مصر دلوقتي</h2>
<div class="eg-scroll" style="overflow-x:auto"><table class="eg-t"><thead><tr><th>الهاتف</th><th>الذاكرة</th><th>أعلى سعر</th><th>أقل سعر</th><th>المتوسط</th></tr></thead><tbody>${bsRows(bsItems)}</tbody></table></div>`;

  // جدول جوميا: موديل / سعر / آخر تحديث / لينك المنتج (من ملف السحب اليومي)
  const jum = rj(JUMIA, { as_of: today, models: [] });
  const jumAll = Array.isArray(jum.models) ? jum.models : [];
  for (const m of jumAll) if (!m.cond) m.cond = isUsedListing(m.name_ar, m.name_en) ? 'used' : 'new';
  jumAll.forEach(fixEn);
  const jumModels = jumAll.filter(m => m.cond !== 'used').slice(0, 150);
  const jumRows = jumModels.map(m => `<tr class="eg-row" data-brand="${esc(m.brand)}" data-p="${m.price}" data-q="${esc((m.name_ar + ' ' + (m.name_en || '')).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(m.name_ar)}</b>${m.name_en && m.name_en !== m.name_ar ? `<span class="eg-en">${esc(m.name_en)}</span>` : ''}${m.variant_count > 1 && m.price_min !== m.price_max ? `<span class="eg-ram">${AR(m.variant_count)} نسخة من نفس الموديل بأسعار من ${AR(fmt(m.price_min))} لـ ${AR(fmt(m.price_max))} جنيه</span>` : ''}</td>
<td data-label="الذاكرة">${m.storage ? esc(cap(m.storage)) : '—'}${m.ram ? `<span class="eg-ram">رام ${esc(cap(m.ram))}</span>` : ''}</td>
<td data-label="السعر" class="eg-price">${AR(fmt(m.price))} <small>جنيه</small></td>
<td data-label="آخر تحديث">${arDate(m.date)}</td>
<td data-label="المنتج"><a href="${esc(m.url)}" rel="nofollow noopener" target="_blank">شوفه في المتجر</a></td></tr>`).join('');
  const jumSection = jumModels.length ? `<h2 style="font-size:1.1rem;margin:24px 0 10px">أسعار الموبايلات — آخر تحديث ${arDate(jum.as_of || data.as_of)}</h2>
<p class="eg-note">دي أسعار الموبايلات المعلنة، كل صف فيه سعر المنتج ولينك الصفحة وتاريخ آخر سحب. السعر بيتغير، اتأكد من المتجر قبل الشراء.</p><p class="eg-note">لو ميزانيتك محددة، شوف أدلة الفئات: <a href="/guides/best-phone-under-5000/">5 آلاف</a> · <a href="/guides/best-phone-under-10000/">10 آلاف</a> · <a href="/guides/best-phone-under-15000/">15 ألف</a> · <a href="/guides/best-phone-under-20000/">20 ألف</a> · <a href="/guides/best-phone-under-30000/">30 ألف</a> · <a href="/guides/best-phone-under-40000/">40 ألف</a> · <a href="/guides/best-phone-under-50000/">50 ألف</a> — نفس الأرقام دي مرتبة بإجابة مباشرة.</p>
<div class="eg-scroll" style="overflow-x:auto"><table class="eg-t"><thead><tr><th>الهاتف</th><th>الذاكرة</th><th>السعر</th><th>آخر تحديث</th><th>المنتج</th></tr></thead><tbody>${jumRows}</tbody></table></div>` : '';

  // Used / refurbished / ABM listings: their own section, never mixed into the new-price tables or ranges above.
  const usedRaw = [
    ...items.filter(r => r.cond === 'used').map(r => ({ brand: r.brand, store: r.store, name_ar: r.name_ar, name_en: r.name_en, storage: r.storage, ram: r.ram, price: r.price, date: r.date, url: r.url })),
    ...jumAll.filter(m => m.cond === 'used').map(m => ({ brand: m.brand, store: 'jumia', name_ar: m.name_ar, name_en: m.name_en, storage: m.storage, ram: m.ram, price: m.price, date: m.date || jum.as_of, url: m.url })),
  ].filter(x => x.name_ar && x.price > 0);
  // one row per listing: the same phone at the same price in the same store is one row, however many colours it has
  const usedSeen = new Set();
  const usedItems = usedRaw.filter(x => {
    const k = [x.store, x.name_ar, x.name_en || '', x.storage || '', x.ram || '', x.price].join('|').toLowerCase();
    if (usedSeen.has(k)) return false;
    usedSeen.add(k);
    return true;
  }).sort((a, b) => a.price - b.price);
  const usedRows = usedItems.map(r => `<tr class="eg-row" data-brand="${esc(r.brand)}" data-p="${r.price}" data-q="${esc((r.name_ar + ' ' + (r.name_en || '')).toLowerCase())}">
<td data-label="الهاتف"><b>${esc(r.name_ar)}</b><span class="eg-used">مستعمل/مجدّد</span>${r.name_en && r.name_en !== r.name_ar ? `<span class="eg-en">${esc(r.name_en)}</span>` : ''}</td>
<td data-label="الذاكرة">${r.storage ? esc(cap(r.storage)) : '—'}${r.ram ? `<span class="eg-ram">رام ${esc(cap(r.ram))}</span>` : ''}</td>
<td data-label="السعر" class="eg-price">${AR(fmt(r.price))} <small>جنيه</small></td>
<td data-label="آخر تحديث">${arDate(r.date)}</td>
<td data-label="المنتج">${r.url ? `<a href="${esc(r.url)}" rel="nofollow noopener" target="_blank">شوفه في المتجر</a>` : '—'}</td></tr>`).join('');
  const usedSection = usedItems.length ? `<h2 id="used" style="font-size:1.1rem;margin:24px 0 10px">مستعمل ومجدّد</h2>
<p class="eg-note">دي أجهزة مستعملة أو مجدّدة أو ABM، سعرها أقل من الجديد لأن حالتها مختلفة. أسعارها <b>مش</b> داخلة في أعلى/أقل/متوسط أسعار الجديد في الجداول فوق.</p>
<div class="eg-scroll" style="overflow-x:auto"><table class="eg-t"><thead><tr><th>الهاتف</th><th>الذاكرة</th><th>السعر</th><th>آخر تحديث</th><th>المنتج</th></tr></thead><tbody>${usedRows}</tbody></table></div>` : '';

  const phoneNews = articles.filter(a => a.category === 'phones').slice(0, 6);

  const body = `${CSS}
<div class="eg-wrap">
<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/category/phones/">هواتف ذكية</a> › أسعار الموبايلات</nav>
<h1>أسعار الموبايلات في مصر — الأكثر مبيعًا</h1>
<p>دي أكتر الموبايلات مبيعًا في مصر دلوقتي وأسعارها: أعلى سعر وأقل سعر والمتوسط لكل موديل بين المتاجر، محدّثة تلقائيًا كل يوم. آخر تحديث: <b>${arDate(bs.as_of || data.as_of)}</b> — ${AR(bsItems.length)} موديل.</p>
<p class="eg-note">الأسعار بتتغير باستمرار، واللي في الجدول هو اللي كان معلن يوم التحديث. أعلى سعر وأقل سعر هما أعلى وأقل سعر <b>للجديد</b> للموديل بين المتاجر، والمتوسط هو متوسط الاتنين. الأجهزة المستعملة والمجددة ليها قسم لوحدها تحت، ومش داخلة في المدى. السعر بيختلف حسب اللون والسعة والعروض والتقسيط، والسعر النهائي هو اللي يظهر وقت الشراء.</p>
<div class="eg-top eg-searchrow">
<span class="eg-searchbox"><svg class="eg-searchicon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20.5 20.5L16 16"/></svg><input class="eg-search" id="egSearch" type="search" placeholder="ابحث: آيفون 17، ريدمي، A37" aria-label="بحث في الأسعار — مثال: آيفون 17، ريدمي، A37"></span>
<span class="eg-count" id="egCount"></span>
</div>
<div class="eg-top eg-brandrow" id="egBrandRow">
<div class="eg-bscroll">${chips}</div>
${moreBrands}
</div>
<div class="eg-top" id="egRanges"><button class="eg-chip eg-rchip" aria-pressed="true" data-r="">أي سعر</button><button class="eg-chip eg-rchip" aria-pressed="false" data-r="0-10000">تحت ١٠</button><button class="eg-chip eg-rchip" aria-pressed="false" data-r="10000-20000">١٠–٢٠</button><button class="eg-chip eg-rchip" aria-pressed="false" data-r="20000-40000">٢٠–٤٠</button><button class="eg-chip eg-rchip" aria-pressed="false" data-r="40000-99999999">فوق ٤٠</button><span class="eg-unit">ألف</span></div>
<div id="egList">${sections}${jumSection}${usedSection}</div>
<p class="eg-note" id="egEmpty" style="display:none">لا يوجد موديل مطابق. جرّب كلمة أخرى أو اضغط «الكل».</p>
<h2>إزاي بنحدّث الأسعار؟</h2>
<p class="eg-note">بنقرأ السعر المعلن لكل موبايل من أكبر المتاجر المصرية مرة واحدة كل يوم، وبنجمع ترتيب «الأكثر مبيعًا» من كل متجر في ترتيب واحد. لو سعر اتغيّر بأكثر من ٣٠٪ في يوم، منعرضهوش ومنحتفظ بالسعر السابق لحد ما يتأكد. ولو السحب فشل بالكامل، الصفحة تفضل زي ما هي بآخر أسعار صحيحة.</p>
<h2>أسعار ومواصفات بالتفصيل</h2>
<p class="eg-note">لكل موبايل صفحة فيها المواصفات الكاملة من الموقع الرسمي للشركة المصنعة، ومقارنات مباشرة بين الموديلات المتقاربة.</p>
<ul><li><a href="/phones/">دليل الهواتف: الأسعار والمواصفات</a></li><li><a href="/compare/">مقارنات بين الهواتف</a></li><li><a href="/category/phones/">كل أخبار الهواتف</a></li></ul>
${phoneNews.length ? `<h2>آخر أخبار الموبايلات</h2><ul>${phoneNews.map(a => `<li><a href="${esc(a.path)}">${esc(a.title)}</a></li>`).join('')}</ul>` : ''}
<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.1rem">📲 عايز تعرف السعر أول ما يتغير؟</b><br><span style="font-size:.92rem;opacity:.92">كل أخبار الموبايلات والأسعار في قناة واحدة.</span><br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:10px 26px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div>
</div>
${jsonLdBest(bs)}
<script>
(function(){
 var rows=[].slice.call(document.querySelectorAll('.eg-row')),heads=[].slice.call(document.querySelectorAll('.eg-brand-h'));
 var q=document.getElementById('egSearch'),cnt=document.getElementById('egCount'),empty=document.getElementById('egEmpty'),brand='',range='';
 function apply(){
  var term=(q.value||'').trim().toLowerCase(),shown=0;
  rows.forEach(function(r){
   var okB=!brand||r.getAttribute('data-brand')===brand;
   var okQ=!term||r.getAttribute('data-q').indexOf(term)>-1;
   var okR=true;
   if(range){var pr=Number(r.getAttribute('data-p')||0),bb=range.split('-');okR=pr>=Number(bb[0])&&pr<Number(bb[1]);}
   var on=okB&&okQ&&okR;r.classList.toggle('eg-hide',!on);if(on)shown++;
  });
  heads.forEach(function(h){
   var b=h.getAttribute('data-brand'),any=rows.some(function(r){return r.getAttribute('data-brand')===b&&!r.classList.contains('eg-hide')});
   var tbl=h.nextElementSibling;h.classList.toggle('eg-hide',!any);if(tbl)tbl.classList.toggle('eg-hide',!any);
  });
  cnt.textContent=shown+' سعر';
  empty.style.display=shown?'none':'block';
 }
 document.querySelectorAll('.eg-chip:not(.eg-rchip)').forEach(function(c){
  c.addEventListener('click',function(){
   brand=c.getAttribute('data-brand')||'';
   document.querySelectorAll('.eg-chip:not(.eg-rchip)').forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});
   apply();
  });
 });
 document.querySelectorAll('.eg-rchip').forEach(function(c){
  c.addEventListener('click',function(){
   range=c.getAttribute('data-r')||'';
   document.querySelectorAll('.eg-rchip').forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});
   apply();
  });
 });
 var mb=document.getElementById('egMoreBrands'),brow=document.getElementById('egBrandRow');
 if(mb&&brow){mb.addEventListener('click',function(){
  var open=brow.classList.toggle('open');
  mb.setAttribute('aria-expanded',open?'true':'false');
  var t=mb.querySelector('.eg-more-txt');if(t)t.textContent=open?'أقل':'كل الماركات';
 });}
 q.addEventListener('input',apply);apply();
})();
</script>`;

  const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
  const headPart = shell.slice(0, shell.indexOf('<main'));
  const footPart = shell.slice(shell.indexOf('<footer'));
  const title = `أسعار الموبايلات في مصر ${new Date(data.as_of).getFullYear()} — محدّثة يوميًا | TD بالعربي`;
  const desc = `أكثر الموبايلات مبيعًا في مصر وأسعارها، محدّثة يوميًا: أعلى سعر وأقل سعر والمتوسط لكل موديل (${brands.slice(0, 5).map(b => BRANDS[b]?.ar || b).join('، ')}).`;
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${BASE}/prices/egypt/">\n<link rel="alternate" hreflang="ar-SA" href="${BASE}/prices/">\n<link rel="alternate" hreflang="ar-EG" href="${BASE}/prices/egypt/">\n<link rel="alternate" hreflang="x-default" href="${BASE}/prices/">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${BASE}/prices/egypt/">`);
  if (!h.includes('>أسعار الموبايلات</a>')) h = h.replace('<a href="/free-tools/">أدوات</a>', '<a href="/prices/">أسعار الموبايلات</a> <a href="/free-tools/">أدوات</a>');
  // Egypt lives at /prices/egypt/ now: /prices/ is the Saudi page (owner decision 11 Dec, Gulf first).
  // The switch is server-rendered links so each country keeps its own title, canonical and hreflang.
  const SWITCH = `<nav class="eg-switch" aria-label="الدولة"><a href="/prices/">السعودية</a><a href="/prices/egypt/" aria-current="page">مصر</a></nav>`;
  const SWITCH_CSS = `<style>.eg-switch{display:flex;gap:8px;margin:0 0 18px}.eg-switch a{flex:1;text-align:center;padding:12px 10px;border:1px solid #e5e7eb;border-radius:12px;font-weight:800;text-decoration:none;color:#0f172a;background:#fff}.eg-switch a[aria-current=page]{background:#0ea5e9;border-color:#0ea5e9;color:#fff}</style>`;
  // FAQ from the page's own rows: cheapest, dearest, count, currency, update date. Visible + FAQPage.
  const egItems = items.filter(r => Number(r.price) > 0).sort((a, b) => a.price - b.price);
  const cheap = egItems[0], dear = egItems[egItems.length - 1];
  const egFaq = [
    { q: 'إيه أرخص موبايل في مصر على الصفحة؟',
      a: `أرخص موديل في الصفحة هو ${cheap ? cheap.name_ar : '—'} بسعر ${cheap ? AR(fmt(cheap.price)) : '—'} جنيه، والأسعار محدّثة ${arDate(data.as_of)}. الأرقام بتتجمّع من المتاجر الرسمية، والسعر النهائي عند الشراء ممكن يختلف لو فيه عرض أو مصاريف شحن. والجدول مرتب من الأرخص للأغلى، ومجمّع من المتاجر الرسمية ومتجر تجزئة كبير.` },
    { q: 'إيه أغلى موديل في القائمة؟',
      a: `${dear ? dear.name_ar : '—'} هو أعلى سعر في الصفحة: ${dear ? AR(fmt(dear.price)) : '—'} جنيه. الصفحة فيها ${AR(fmt(egItems.length))} سعر لموديلات مختلفة، ومفيش سعر من غير مصدر، والموديل اللي مالوش سعر حقيقي من متجر مش بيتعرض. وتقدر تدوّر بالموديل أو الماركة من خانة البحث، وتشوف تاريخ آخر تحديث لكل سعر.` },
    { q: 'الأسعار دي بتتحدّث إمتى؟',
      a: `الصفحة بتتحدّث يوميًا؛ آخر تحديث ${arDate(data.as_of)}. السعر اللي بيتحرك أكتر من ٣٠٪ في يوم واحد بيتمسك عند الرقم القديم لحد ما يتأكد من المصدر، وبيتسجل في تنبيهات الأسعار بدل ما يتنشر. ولو المصادر كلها فشلت في يوم، الصفحة بتفضل على آخر أرقام مؤكدة بدل ما تنشر صفر.` },
    { q: 'الأسعار بالجنيه ولا بالريال؟',
      a: `الصفحة دي بالجنيه المصري. أسعار السعودية بالريال على /prices/ بنفس الطريقة ومحدّثة يوميًا كذلك، وتقدر تتنقل بين الصفحتين من زرار الدولة اللي فوق الجدول، وكل صفحة بتعرض تاريخ آخر تحديث ليها وعملتها. ولو بتقارن بين موديلين، صفحة المقارنات بتوضح الفرق في المواصفات والسعر جنب بعض.` },
  ];
  const egFaqHtml = `<section class="eg-faq" style="margin:26px 0;border:1px solid #e5e7eb;border-radius:14px;padding:16px 18px;background:#fff"><h2 style="margin-top:0;font-size:1.15rem">أسئلة سريعة عن الأسعار</h2>${egFaq.map(x => `<div style="margin:14px 0"><h3 style="font-size:1rem;margin:0 0 6px">${esc(x.q)}</h3><p style="margin:0;color:#475569;line-height:1.9">${esc(x.a)}</p></div>`).join('')}</section>`;
  const egFaqLd = `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: egFaq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) })}</script>`;
  h = h.replace('</head>', egFaqLd + '</head>');
  const html = h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:1000px;margin:0 auto">${SWITCH_CSS}${SWITCH}${body}${egFaqHtml}</div></div></main>\n` + footPart;
  fs.mkdirSync('prices/egypt', { recursive: true });
  fs.writeFileSync('prices/egypt/index.html', html);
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

const GULF_FILE = 'data/phones/gulf-prices.json';
const HOME_SAUDI_PICKS = [['infinix','Hot 50i'],['xiaomi','Redmi 15C'],['samsung','Galaxy A07'],['oppo','A5'],['honor','X6b'],['realme','C71']];
const SAUDI_BRAND_NAME = { infinix: 'Infinix', xiaomi: 'Xiaomi', samsung: 'Samsung', oppo: 'OPPO', honor: 'Honor', realme: 'realme' };

// Home prices block: Saudi first (the owner's call, 12 Dec 2026). Egypt stays as a small side
// link to /prices/egypt/. If the gulf file is missing or empty we fall back to the old Egypt block
// so the 02:17 price job can never leave the homepage without a prices section.
function saudiHomeRows() {
  const g = rj(GULF_FILE, { items: [] });
  const items = Array.isArray(g.items) ? g.items : [];
  if (!items.length) return [];
  const out = [];
  for (const [brand, model] of HOME_SAUDI_PICKS) {
    const hit = items.find(i => String(i.brand || '').toLowerCase() === brand && i.model === model && i.price && i.in_stock !== false);
    if (hit) out.push(hit);
  }
  return out;
}

function homeBlock(data) {
  const saudi = saudiHomeRows();
  if (saudi.length) {
    const rows = saudi.map(r => `<a class="td-prow" href="/prices/saudi/"><span class="nm">${esc((SAUDI_BRAND_NAME[String(r.brand || '').toLowerCase()] || r.brand) + ' ' + r.model)}<i>${r.storage ? esc(String(r.storage)) + 'GB' : ''}</i></span><b class="pr">${AR(fmt(r.price))} <small>ريال</small></b></a>`).join('');
    return `<!--PRICES-HOME-START--><section class="td-prices" id="prices-home" aria-label="أسعار الموبايلات في السعودية">
<div class="td-prices-h"><h2>أسعار الموبايلات في السعودية</h2><a class="td-prices-eg" href="/prices/egypt/">أسعار مصر ←</a></div>
<div class="td-prices-list">${rows}</div>
<div class="td-prices-f"><a class="on" href="/compare/">مقارنة الهواتف</a><a href="/prices/saudi/">كل الأسعار ←</a></div>
</section><!--PRICES-HOME-END-->`;
  }
  const bs = rj(BS, { as_of: today, items: [] });
  const items = (Array.isArray(bs.items) ? bs.items : []).filter(r => r.cond !== 'used');
  if (!items.length) return '';
  const pick = items.slice(0, 6);
  const rows = pick.map(r => `<a class="eg-hr" href="${cmpLink(r) || '/prices/'}"><span class="eg-hn">${esc(r.name_ar)}<i>${r.storage ? esc(cap(r.storage)) + ' · ' : ''}متوسط ${AR(fmt(r.avg))} جنيه${cmpLink(r) ? ' · ⚖️ قارن' : ''}</i></span><b class="eg-hp">${AR(fmt(r.low))} <small>جنيه</small></b></a>`).join('');
  return `<!--PRICES-HOME-START--><section class="eg-home" id="prices-home" aria-label="أسعار الموبايلات في مصر — الأكثر مبيعًا">
<div class="eg-home-h"><div><h2>أسعار الموبايلات في مصر — الأكثر مبيعًا</h2><span>أكتر الموبايلات مبيعًا في مصر دلوقتي وأسعارها · محدّثة ${arDate(bs.as_of || data.as_of)} · ${AR(items.length)} موديل</span></div><a href="/compare/" style="margin-inline-end:12px">⚖️ مقارنات الهواتف</a><a href="/prices/">كل الأسعار ←</a></div>
<div class="eg-hl">${rows}</div>
</section><!--PRICES-HOME-END-->`;
}

// The owner asked for the site-statistics block to go (8 Dec 2026): article counts and source
// counts are not worth a homepage section. The block is removed, and the CSS stays for anything
// that reuses .eg-stats later.
function statsBlock() {
  return '';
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

// The article pipeline grounds every phone claim on data/phones/prices.json, and that file only ever
// got a row from a hand-written per-model retailer spec: 4 of our 39 models had one, so the other 35
// had no price row and every candidate about them was filtered out for "no price row for this model"
// (owner via main, 20 Dec 2026). The daily Egypt scrape already holds a real recorded offer for each
// of them, so the Egypt rows are merged in here - read, update, write; Egypt only; the Saudi and UAE
// rows that scripts/phones.mjs --prices writes are never touched, and the workflow runs this after it.
const PRICES = 'data/phones/prices.json';
const MODELS = 'data/phones/models.json';
function writeModelPrices(items) {
  const models = rj(MODELS, []);
  if (!models.length || !items.length) return { rows: 0 };
  const NORM = s => String(s || '').toLowerCase().replace(/[^\w\u0600-\u06FF ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // The store writes the vendor name ("Xiaomi A7 Pro") where the model is filed under its own line
  // ("Redmi A7 Pro"), so the vendor words are dropped on both sides and the line is checked through an
  // alias instead. Without this, 30 of our own models matched and 9 did not (20 Dec 2026).
  const BRAND_WORDS = new Set(['apple', 'samsung', 'xiaomi', 'redmi', 'poco', 'oppo', 'vivo', 'honor', 'infinix', 'tecno', 'realme', 'itel', 'nokia', 'huawei', 'motorola', 'oneplus', 'google', 'hmd', 'nothing']);
  const ALIAS = { redmi: 'xiaomi', poco: 'xiaomi' };
  const vendor = s => { const w = NORM(s).split(' ')[0] || ''; return ALIAS[w] || w; };
  const toks = s => NORM(s).split(' ').filter(w => w.length > 1 && !BRAND_WORDS.has(w) && !['4g', '5g', 'lte'].includes(w));
  const LINE_WORDS = new Set(['pro', 'max', 'plus', 'ultra', 'fe', 'lite', 'mini', 'note', 'edge', 'fold', 'flip', 'se', 'prime', 'neo', 'برو', 'ماكس', 'بلس', 'الترا', 'نوت']);
  const LINE_MARK = new Set(['redmi', 'poco', 'iqoo', 't', 'c', 'y', 'a', 's', 'm']);
  const out = rj(PRICES, { as_of: today, models: {} });
  out.models = out.models || {};
  let rows = 0;
  const spread = [];
  // A row belongs to the most specific model it fits: "Xiaomi 17" and "Xiaomi Note 17" both fit the
  // row "Xiaomi Note 17 4G", and giving it to both mixes two phones into one price range (20 Dec 2026).
  const claims = new Map();
  for (const r of items) {
    if (r.cond === 'used' || !(r.price > 0)) continue;
    const rv = vendor(r.name_en || r.name_ar || '');
    const have = toks(r.name_en || r.name_ar);
    let bestM = null, bestLen = 0;
    for (const m of models) {
      const want = toks(m.name_en);
      if (!want.length || !want.some(w => /\d/.test(w))) continue;
      const mv = vendor(m.brand || m.name_en);
      if (mv && rv && mv !== rv) continue;
      if (!want.every(w => have.includes(w))) continue;
      if (want.length > bestLen) { bestM = m; bestLen = want.length; }
    }
    if (bestM) { const k = bestM.slug; if (!claims.has(k)) claims.set(k, new Set()); claims.get(k).add(r.key || r.url || String(r.price)); }
  }
  const ownedBy = new Map();
  for (const [slug, keys] of claims) for (const k of keys) { if (!ownedBy.has(k)) ownedBy.set(k, []); ownedBy.get(k).push(slug); }
  const sharedRows = [...ownedBy.values()].filter(v => v.length > 1).length;
  for (const m of models) {
    const want = toks(m.name_en);
    if (!want.length || !want.some(w => /\d/.test(w))) continue;
    const caps = (String((m.specs && m.specs.storage) || '').match(/\d+/g) || []).map(Number);
    const mv = vendor(m.brand || m.name_en);
    const hit = items.filter(r => {
      if (r.cond === 'used' || !(r.price > 0)) return false;
      const rv = vendor(r.name_en || r.name_ar || '');
      if (mv && rv && mv !== rv) return false;
      const have = toks(r.name_en || r.name_ar);
      if (!want.every(w => have.includes(w))) return false;
      // A line word on the row that the model does not carry means a different phone: "Xiaomi 17 Pro"
      // is not "Xiaomi 17", and giving it to the plain model produced a 190% spread (20 Dec 2026).
      if (have.some(w => LINE_WORDS.has(w) && !want.includes(w))) return false;
      // The product URL is the canonical name, and the store title sometimes is not: eight rows titled
      // "Xiaomi 17" were the Redmi 17 (12k-15k), which would have put a budget phone's price on the
      // flagship (owner via main, 20 Dec 2026). A line marker in the URL that the model does not carry
      // means a different phone, and the URL must name the model's own tokens.
      const slugRaw = NORM(String(r.url || '').replace(/^https?:\/\/[^/]+\//, '').replace(/[-_/]+/g, ' ')).split(' ').filter(w => w.length > 1);
      const slugToks = toks(slugRaw.join(' '));
      if (slugRaw.length) {
        const modelLine = /redmi/i.test(m.name_en) ? 'redmi' : /poco/i.test(m.name_en) ? 'poco' : null;
        if (modelLine) { if (!slugRaw.includes(modelLine)) return false; }
        else if (slugRaw.includes('redmi') || slugRaw.includes('poco')) return false;
        if (slugToks.length && !want.every(w => slugToks.includes(w))) return false;
        // A capacity conflict between the offer row and its own product URL is a different variant or a
        // different phone; the page itself has to settle it, so the row is left out until it does
        // (owner via main, 20 Dec 2026).
        const urlCaps = (String(r.url || '').match(/(\d{2,4})\s*gb/gi) || []).map(x => parseInt(x, 10)).filter(n => n >= 16);
        if (r.storage && urlCaps.length && !urlCaps.includes(+r.storage)) return false;
      }
      // 4G and 5G are two phones with one name: Redmi Note 17 came out 17,664 (4G) to 18,188 (5G) as
      // if it were one range (20 Dec 2026). The model's own network marker - from its name, or from the
      // chip in its official specs - decides which rows belong to it; a model with no marker takes only
      // rows that carry none, and gets no price row rather than a mixed one.
      const netOf = t => { const mm = String(t || '').toLowerCase().match(/\b(4g|5g)\b/); return mm ? mm[1] : ''; };
      const mnet = netOf(m.name_en) || netOf((m.specs || {}).chip);
      const rnet = netOf(r.name_en || r.name_ar);
      if (mnet && rnet && rnet !== mnet) return false;
      const owners = ownedBy.get(r.key || r.url || String(r.price)) || [];
      if (owners.length > 1 && !owners.every(o => o === m.slug)) return false;
      if (caps.length && r.storage && !caps.includes(+r.storage)) return false;
      return true;
    });
    // A row this script wrote must also be removable by it: a stale Egypt row outlived its offer and
    // kept a wrong price on the model (found on Xiaomi 17, 20 Dec 2026).
    const drop = () => { const cur = out.models[m.slug]; if (cur && cur.EG && cur.EG.source === 'egypt-catalog') delete cur.EG; };
    if (!hit.length) { drop(); continue; }
    // One row per model, and the number that answers "how much does it cost" is the base capacity's:
    // mixing 256GB with 1TB made a 48% spread look like a market range (owner via main, 20 Dec 2026).
    const caps2 = [...new Set(hit.map(r => +r.storage || 0).filter(Boolean))].sort((a, b) => a - b);
    let base = caps2.length > 1 ? hit.filter(r => (+r.storage || 0) === caps2[0]) : hit;
    // A model whose name carries no network marker can still be sold as 4G and 5G: keep the group the
    // store lists most often, and say so, instead of turning two phones into one range (20 Dec 2026).
    const netOf2 = t => { const mm = String(t || '').toLowerCase().match(/\b(4g|5g)\b/); return mm ? mm[1] : ''; };
    const nets = [...new Set(base.map(r => netOf2(r.name_en || r.name_ar)).filter(Boolean))];
    let netVariants = null;
    if (nets.length > 1) {
      const cnt = {}; for (const r of base) { const n = netOf2(r.name_en || r.name_ar); if (n) cnt[n] = (cnt[n] || 0) + 1; }
      const pick = Object.entries(cnt).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
      base = base.filter(r => { const n = netOf2(r.name_en || r.name_ar); return !n || n === pick; });
      netVariants = nets.sort();
    }
    const vals = (base.length ? base : hit).map(r => r.price);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    // A spread wider than 40% on one model is not market movement on a phone: it is two different
    // versions matched on the same name (Smart 10 vs Smart 10 HD, 64GB vs 256GB). An average of those
    // is a number nobody should act on, so the model keeps no price row and the reason is recorded
    // (owner via main, 20 Dec 2026).
    if (lo > 0 && hi / lo > 1.4) { spread.push({ slug: m.slug, min: lo, max: hi, n: vals.length, pct: Math.round((hi / lo - 1) * 100) }); drop(); continue; }
    out.models[m.slug] = out.models[m.slug] || {};
    // A range that spans two memory configurations is said so, not left to look like one version
    // (owner via main, 20 Dec 2026): vivo Y11D 128GB is sold at 4GB and 6GB RAM at 10,399 and 13,999.
    const rams = [...new Set((base.length ? base : hit).map(r => r.ram).filter(Boolean))].sort((a, b) => a - b);
    out.models[m.slug].EG = { currency: 'EGP', min: lo, max: hi, n: vals.length, source: 'egypt-catalog', date: today, ...(rams.length > 1 ? { ram_variants: rams } : {}), ...(netVariants ? { net_variants: netVariants } : {}) };
    rows++;
  }
  fs.writeFileSync(PRICES, JSON.stringify(out, null, 1) + '\n');
  fs.writeFileSync('data/phones/prices-spread.json', JSON.stringify({ at: today, note: 'models left without an Egypt price row because the offers disagreed by more than 40%', models: spread }, null, 1) + '\n');
  for (const s2 of spread) console.log(`[prices] spread too wide, no row: ${s2.slug} ${s2.min}-${s2.max} (${s2.pct}%)`);
  return { rows, spread: spread.length };
}

function build() {
  const data = rj(DATA, { as_of: today, items: [], sources: [] });
  if (!data.items || !data.items.length) { console.log('[prices] no data - page not built'); return; }
  const mp = writeModelPrices(data.items);
  console.log(`[prices] model price rows: ${mp.rows} Egypt row(s) written to prices.json`);
  const list = rj('data/articles/list.json', []);
  const articles = Array.isArray(list) ? list : (list.articles || []);
  const r = buildPage(data, articles);
  patchHome(data, articles);
  addToPagesJson();
  console.log(`[prices] built /prices/ with ${r.items} rows; homepage blocks updated`);
}

if (process.argv.includes('--fetch')) await fetchAll();
if (process.argv.includes('--build')) build();
