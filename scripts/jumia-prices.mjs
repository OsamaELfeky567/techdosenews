// أسعار الموبايلات من جوميا مصر (jumia.com.eg): سحب يومي لصفحات قسم الموبايلات، بوت معرّف، أقل من ٢٠٠ طلب/دقيقة.
// Usage: node scripts/jumia-prices.mjs [--max-pages N] [--dry]
// قواعد robots جوميا: السحب مسموح لبوت معرّف باسمه ورابط/إيميل تواصل وبأقل من ٢٠٠ طلب في الدقيقة.
// السكربت بيستخدم UA معرّف + تأخير ١.٣ ثانية بين الصفحات (~٤٦ طلب/دقيقة)، وبيقف فورًا لو جوميا ردت 403/429.
// ممنوع أي سعر مُخترع: كل صف لازم يكون له سعر معلن ظاهر في صفحة القسم، وموديل بدون سعر حقيقي مايتكتبش.
import fs from 'fs';
import path from 'path';

const UA = 'TDArabiPriceBot/1.0 (+https://td-arabi.com/prices/; osamaelfeky.fl@gmail.com)';
const LIST = 'https://www.jumia.com.eg/mobile-phones/';
const DELAY_MS = 1300;               // ≈46 طلب/دقيقة، والحد المسموح أقل من ٢٠٠
const OUT = process.env.JUMIA_OUT || 'data/phones/jumia-prices.json';
const STORE_ID = 'jumia';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cairoDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const today = cairoDate();
const nowIso = new Date().toISOString();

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
  // titles that name the model line instead of the brand ("iPhone 17 Pro Max", "Galaxy A17")
  if (/iphone|آيفون|ايفون|أيفون/.test(s)) return 'apple';
  if (/galaxy|جالاكسي|جلاكسى|جالكسي/.test(s)) return 'samsung';
  return null;
};


// ---------- نفس دوال التطبيع المستخدمة في scripts/egypt-prices.mjs (لازم المفاتيح تتطابق بين المتاجر) ----------
const WORDMAP = [[/جالاكسي|جلاكسى|جالكسي/g, 'galaxy'], [/آيفون|ايفون|أيفون/g, 'iphone'], [/ريد\s?مي/g, 'redmi'], [/برو\s?ماكس/g, 'pro max'], [/برو/g, 'pro'], [/بلس|بلاس/g, 'plus'], [/الترا|ألترا/g, 'ultra'], [/لايت/g, 'lite'], [/ايدج|إيدج/g, 'edge'], [/فولد/g, 'fold'], [/فليب/g, 'flip'], [/نوت/g, 'note']];
const COLOR_RE = /(أسود|اسود|ابيض|أبيض|ازرق|أزرق|أخضر|اخضر|بنفسجي|ذهبي|فضي|رمادي|وردي|احمر|أحمر|تيتانيوم|black|white|blue|green|purple|gold|silver|grey|gray|pink|red|titanium|light|dark|midnight|space|starlight|navy|cream|mint)/gi;
const VENDOR_RE = /\b(samsung|apple|xiaomi|oppo|realme|honor|infinix|tecno|vivo|nokia|motorola|huawei|itel|nothing|hmd|google|oneplus)\b/gi;
function modelSlug(r) {
  let s = ' ' + String(r.name_ar || '').toLowerCase() + ' ';
  for (const [re, to] of WORDMAP) s = s.replace(re, to);
  s = s.replace(/[\u0600-\u06ff]+/g, ' ');
  s = s.replace(VENDOR_RE, ' ').replace(COLOR_RE, ' ');
  s = s.replace(/\b\d+\s*(gb|tb)\b/g, ' ').replace(/\b\d+\s*\/\s*\d+\b/g, ' ');
  s = s.replace(/\b(32|64|128|256|512|1024)\b/g, ' ');
  s = s.replace(/[^a-z0-9+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}
const modelKeyOf = r => `${r.brand}|${modelSlug(r)}|${r.storage || ''}`;

// نفس قوائم الاستبعاد المستخدمة في scripts/egypt-prices.mjs
const NOT_PHONE = /(كيبل|جراب|شاحن|سماع[هة]|ساع[هة]|تابلت|تاب|باور|بطاري[هة]|كارت|ميموري|هولدر|ستاند|محول|أدابتر|ادابتر|سكرين|حماية|حمايه|كفر)/i;
const EN_NOT_PHONE = /(case|cover|charger|cable|earbuds|earpods|airpods|pods|pencil|buds|headphone|watch|band|tag|tablet|ipad|power\s?bank|battery|holder|screen protector|protector|tempered|glass|adapter|memory card|keyboard|mouse|speaker|tv|monitor|laptop|stylus|sim card|selfie stick|tripod)/i;

// ---------- parsing ----------
const unesc = s => String(s || '')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/gi, "'").replace(/&nbsp;/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ');
const num = t => { const m = String(t || '').replace(/[^\d.,]/g, '').replace(/,/g, ''); const v = parseFloat(m); return Number.isFinite(v) ? v : null; };

// كلمات إنجليزي زايدة في عناوين جوميا: اللون، "Mobile Phone"، "with charger"، نسخ عالمي/شرق أوسط، إلخ
const JUM_COLOR = /\b(black|white|blue|green|purple|violet|indigo|gold|silver|grey|gray|pink|red|orange|yellow|brown|beige|teal|aqua|lime|coral|rose|navy|cream|mint|lavender|lavander|titanium|graphite|obsidian|ceramic|jade|pearl|diamond|marble|cosmic|midnight|starlight|space|deep|dark|light|desert|sprout|shadow|ocean|sky|cloud|frost|storm|jet|champagne|nebula|marlin|twilight|emerald|phantom|sunrise|sunset|mocha|icy|aurora|classic|denim|star|starlight|titan|plum|sage|alpine|natural|mystic|glacier|meteor|slate|sand|sierra|orchid|forest|burgundy|wine|bronze|copper|steel|ice|snow|pearl|matte|glossy|gradient)\b/gi;
const JUM_REGION = /\b(middle\s*east(?:ern)?|international|global|usa?|us\s*version|china|hk|uae|ksa|eu\s*version|dual\s*sim|single\s*sim|esim|e-sim|with\s*charger|without\s*charger|no\s*charger|activated|pta)\b/i;
const JUM_BAD = /\b(refurbished|refurb|renewed|open\s*box|used|pre-?owned|like\s*new|second\s*hand|for\s*parts|damaged|locked|demo)\b/i;
// كلمات بتقفل اسم الموديل: بعدها كلام مواصفات أو لون، مش جزء من الاسم
const CUT_W = /\b(android|ios|ram|rom|storage|mah|battery|camera|display|screen|os|upgrades?|dual|single|sim|smartphone|mobile|phone|volte|nfc|warranty|local|version|global|international|official|original|sealed|edition|with|without|free|gift|bundle|charger|adapter|case|cover|protector|glass|selfie|ois|hz|amoled|oled|lcd|ghz|snapdragon|mediatek|helio|dimensity|exynos|inch|inches|ai|translator|year|months?|cellular|unlocked)\b/i;
// لاحقات موديل مسموح بيها بعد رقم الموديل
const MODEL_OK = /^(pro|max|plus|ultra|lite|note|edge|fold|flip|neo|prime|mini|se|fe|gt|power|play|mate|nova|reno|camon|spark|hot|smart|go|star|ace|one|air|x|y|z|a|c|s|t|i|e|v|k|m)$/i;

function jumiaHead(title) {
  const t = unesc(title).replace(/\u00a0/g, ' ');
  const net = /\b5g\b/i.test(t) ? '5G' : (/\b4g\b/i.test(t) ? '4G' : (/\bLTE\b/i.test(t) ? 'LTE' : ''));
  let s = t.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*["”]/g, ' ').replace(/(\d+(?:\.\d+)?)\s*[-\s]*(?:inch(?:es)?|بوصة)\b/gi, ' ');
  s = s.replace(/(\d{1,4})\s*(?:gb|tb)\b/gi, ' ').replace(/(\d{2,4})\s*g\b/gi, ' ').replace(/(\d{4,5})\s*mah\b/gi, ' ');
  const cut = s.match(new RegExp('[,،|+؛;]|\\s[-–—]\\s|' + CUT_W.source, 'i'));
  if (cut && cut.index > 0) s = s.slice(0, cut.index);
  const mah = new Set((t.match(/(\d{4,5})\s*mah/gi) || []).map(x => x.replace(/\D/g, '')));
  const toks = s.split(/[\s\-–—/+]+/).filter(Boolean).filter(x => !mah.has(x));
  const out = [];
  let seenDigit = false;
  for (const tk of toks) {
    if (/^(2g|3g|4g|5g|lte)$/i.test(tk)) continue;
    if (seenDigit && /^[A-Za-z]+$/.test(tk) && !MODEL_OK.test(tk)) break;   // كلمة لون/ماركتنج بعد رقم الموديل
    if (/\d/.test(tk)) seenDigit = true;
    out.push(tk);
    if (out.length >= 6) break;
  }
  let name = out.join(' ');
  if (net && !/\b(4G|5G|LTE)\b$/i.test(name)) name += ' ' + net;
  return name.replace(/\s+/g, ' ').trim();
}

function parseListing(html) {
  const rows = [];
  for (const m of html.matchAll(/<article[^>]*class="[^"]*\bprd\b[^"]*"[\s\S]*?<\/article>/g)) {
    const a = m[0];
    const coreTag = (a.match(/<a[^>]*class="core"[^>]*>/) || [])[0] || '';
    const href = (coreTag.match(/href="([^"]+)"/) || [])[1];
    const title = unesc((a.match(/<h3 class="name">([\s\S]*?)<\/h3>/) || [])[1] || '');
    const priceRaw = (a.match(/<div class="prc[^"]*">([\s\S]*?)<\/div>/) || [])[1];
    const oldRaw = (a.match(/<div class="old">([\s\S]*?)<\/div>/) || [])[1];
    const price = num(priceRaw), oldPrice = num(oldRaw);
    if (!href || !title || !(price > 0)) continue;
    rows.push({
      title,
      url: href.startsWith('http') ? href : 'https://www.jumia.com.eg' + href,
      sku: unesc((a.match(/data-gtm-id="([^"]+)"/) || [])[1] || ''),
      brandRaw: unesc((a.match(/data-gtm-brand="([^"]+)"/) || [])[1] || ''),
      price, oldPrice,
      rating: parseFloat((a.match(/<span class="rv-avg">([\s\S]*?)<\/span>/) || [])[1]) || null,
      reviews: parseInt(String((a.match(/<span class="rv-cnt">\(?([\d,]+)\)?<\/span>/) || [])[1] || '').replace(/,/g, ''), 10) || 0,
      position: parseInt((a.match(/data-gtm-position="(\d+)"/) || [])[1] || '0', 10) || 0,
      image: unesc((a.match(/data-src="(https:\/\/eg\.jumia\.is[^"]+)"/) || [])[1] || ''),
    });
  }
  return rows;
}

// ---------- network ----------
class Blocked extends Error {}
async function getPage(n) {
  const url = n <= 1 ? LIST : `${LIST}?page=${n}`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    let r;
    try {
      r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en,ar;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(45000) });
    } catch (e) {
      lastErr = e; await sleep(3000 * (attempt + 1)); continue;
    }
    if (r.status === 403 || r.status === 429 || r.status === 503) {
      const body = await r.text().catch(() => '');
      if (/captcha|verify|access denied|blocked|robot/i.test(body) || r.status !== 503) {
        throw new Blocked(`جوميا ردت ${r.status} — السحب اتوقف فورًا بدون أي محاولة لف حول الحظر`);
      }
      lastErr = new Error('HTTP ' + r.status);
      await sleep(5000 * (attempt + 1)); continue;
    }
    if (!r.ok) { lastErr = new Error('HTTP ' + r.status); await sleep(2500 * (attempt + 1)); continue; }
    return await r.text();
  }
  throw lastErr || new Error('fetch failed');
}

// ---------- main ----------
async function scrape(maxPages) {
  const first = await getPage(1);
  const found = parseInt((first.match(/\(([\d,]+)\s+products?\s+found\)/i) || [])[1]?.replace(/,/g, '') || '0', 10);
  const perPage = 40;
  const pages = Math.min(maxPages, Math.max(1, Math.ceil(found / perPage)));
  const listings = [];
  const seenSku = new Set();
  const pushAll = html => { for (const r of parseListing(html)) { if (seenSku.has(r.sku)) continue; seenSku.add(r.sku); listings.push(r); } };
  pushAll(first);
  for (let p = 2; p <= pages; p++) {
    await sleep(DELAY_MS);
    const html = await getPage(p);
    const got = parseListing(html);
    if (!got.length) { console.error(`[jumia] page ${p} returned no products — stopping paging`); break; }
    pushAll(html);
    if (p % 10 === 0) console.log(`[jumia] page ${p}/${pages} — ${listings.length} listings so far`);
  }
  return { listings, found, pages };
}

function buildModels(listings, prev) {
  const prevByKey = new Map((prev.models || []).map(m => [m.model_key, m]));
  const groups = new Map();
  let skipped = { brand: 0, junk: 0, price: 0, bad: 0, dup: 0 };
  for (const L of listings) {
    if (JUM_BAD.test(L.title)) { skipped.bad++; continue; }
    const head = jumiaHead(L.title);
    if (EN_NOT_PHONE.test(head) || NOT_PHONE.test(head)) { skipped.junk++; continue; }
    if (!(L.price >= 1500) || L.price > 1000000) { skipped.price++; continue; }
    const brand = brandKeyOf(L.brandRaw) || brandKeyOf(L.title);
    if (!brand) { skipped.brand++; continue; }
    const caps = takeCaps(L.title);
    if (!caps.storage) {
      const g = L.title.match(/(?:^|[^\d])(\d{2,4})\s*g\b/i);   // "128G" بدل "128GB"
      if (g && Number(g[1]) >= 16) caps.storage = Number(g[1]);
    }
    let cleaned = spell(cleanTitle(head)).replace(/(^|\s)(\S+)(\s+\2)(?=\s|$)/g, '$1$2').replace(/(^|\s)(\S+)(\s+\2)(?=\s|$)/g, '$1$2').replace(/\s+/g, ' ').trim();
    if (cleaned.replace(/[^\u0621-\u064aa-zA-Z0-9]/g, '').length < 3) { skipped.brand++; continue; }
    if (!cleaned.startsWith(BRANDS[brand].ar)) cleaned = `${BRANDS[brand].ar} ${cleaned}`;
    const row = {
      brand, name_ar: cleaned,
      name_en: englishName(cleaned, BRANDS[brand].en),
      ram: caps.ram, storage: caps.storage,
      price: Math.round(L.price), old_price: L.oldPrice ? Math.round(L.oldPrice) : null,
      url: L.url, sku: L.sku, rating: L.rating, reviews: L.reviews, position: L.position,
      image: L.image, region: JUM_REGION.test(L.title) ? (L.title.match(JUM_REGION) || [''])[0].trim() : null,
      title: L.title,
    };
    row.model_key = modelKeyOf(row);
    if (!groups.has(row.model_key)) groups.set(row.model_key, []);
    groups.get(row.model_key).push(row);
  }
  const models = [];
  for (const [key, arr] of groups) {
    // النسخة الأشهر = الأكتر تقييمات، وبعدها الأقرب لأول الصفحة
    const ranked = arr.slice().sort((a, b) => (b.reviews - a.reviews) || (a.position - b.position));
    const pick = ranked[0];
    const prices = arr.map(r => r.price);
    const prevRow = prevByKey.get(key);
    models.push({
      model_key: key,
      brand: pick.brand,
      name_ar: pick.name_ar,
      name_en: pick.name_en,
      ram: pick.ram, storage: pick.storage,
      price: pick.price,
      old_price: pick.old_price,
      discount_pct: pick.old_price && pick.old_price > pick.price ? Math.round((1 - pick.price / pick.old_price) * 1000) / 10 : null,
      currency: 'EGP',
      store: STORE_ID,
      url: pick.url,
      sku: pick.sku,
      available: true,
      rating: pick.rating,
      reviews: pick.reviews,
      rank: pick.position,
      region: pick.region,
      variant_count: arr.length,
      price_min: Math.min(...prices),
      price_max: Math.max(...prices),
      // الفرق بين النسخ (لون/بائع/نسخة إقليمية) بيتكتب صريح بدل ما يتحول لمدى وهمي
      variant_note: arr.length > 1 && Math.min(...prices) !== Math.max(...prices)
        ? `${arr.length} نسخ من نفس الموديل في جوميا بأسعار من ${Math.min(...prices)} لـ ${Math.max(...prices)} جنيه (الفرق ${Math.max(...prices) - Math.min(...prices)} جنيه)`
        : null,
      other_skus: arr.length > 1 ? arr.slice(1, 5).map(r => ({ sku: r.sku, price: r.price, url: r.url, region: r.region })) : [],
      date: today,
      first_seen: prevRow?.first_seen || today,
      prev_price: prevRow && prevRow.price !== pick.price ? prevRow.price : null,
      prev_date: prevRow && prevRow.price !== pick.price ? prevRow.date : null,
      title: pick.title,
    });
  }
  models.sort((a, b) => (a.rank - b.rank) || a.price - b.price);
  return { models, skipped };
}

async function main() {
  const argv = process.argv;
  const dry = argv.includes('--dry');
  const mp = argv.indexOf('--max-pages');
  const maxPages = mp > -1 ? parseInt(argv[mp + 1], 10) : 60;
  const prev = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { return {}; } })();
  const cacheIdx = argv.indexOf('--cache');
  const fromIdx = argv.indexOf('--from');
  let listings, found, pages;
  if (fromIdx > -1) {
    const c = JSON.parse(fs.readFileSync(argv[fromIdx + 1], 'utf8'));
    ({ listings, found, pages } = c);
    console.log(`[jumia] using cached listings from ${argv[fromIdx + 1]} (${listings.length} listings)`);
  } else {
    ({ listings, found, pages } = await scrape(maxPages));
    if (cacheIdx > -1) fs.writeFileSync(argv[cacheIdx + 1], JSON.stringify({ listings, found, pages }));
  }
  const { models, skipped } = buildModels(listings, prev);
  console.log(`[jumia] ${listings.length} listings from ${pages} page(s) (category says ${found}) → ${models.length} models; skipped ${JSON.stringify(skipped)}`);
  const out = {
    as_of: today,
    generated_at: nowIso,
    source: {
      name: 'جوميا مصر',
      id: STORE_ID,
      url: LIST,
      currency: 'EGP',
      method: 'صفحات قسم الموبايلات العامة، بوت معرّف (TDArabiPriceBot) بتأخير ١.٣ ثانية بين الصفحات (~٤٦ طلب/دقيقة، وحد جوميا أقل من ٢٠٠)',
      robots: 'https://www.jumia.com.eg/robots.txt',
      listings_seen: listings.length,
      pages_fetched: pages,
    },
    count: models.length,
    models,
  };
  if (dry) { console.log(JSON.stringify(models.slice(0, 5), null, 1)); return out; }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  const changed = models.filter(m => m.prev_price !== null).length;
  console.log(`[jumia] wrote ${OUT}: ${models.length} models, ${changed} price change(s) vs previous run, as_of ${today}`);
  return out;
}

main().catch(e => {
  if (e instanceof Blocked) { console.error('[jumia] BLOCKED: ' + e.message); process.exit(3); }
  console.error('[jumia] FAILED: ' + (e && e.message ? e.message : e));
  process.exit(1);
});
