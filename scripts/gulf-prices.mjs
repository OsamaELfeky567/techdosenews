// Gulf phone prices (Saudi Arabia first): the Gulf-first counterpart of scripts/egypt-prices.mjs.
// Source: extra.com (Saudi Arabia), read from its own product sitemap and each product page's schema.org
// Product JSON-LD, so nothing is scraped from a search page and robots.txt stays respected.
// Usage: node scripts/gulf-prices.mjs --fetch [--limit N] | --build
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (compatible; TDArabi Bot/2.0; +https://td-arabi.com)';
const OUT = 'data/phones/gulf-prices.json';
const URLS = 'data/phones/gulf-urls.txt';
const SITEMAP_INDEX = 'https://www.extra.com/en-sa/sitemap.xml';
const SITE = 'https://www.extra.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10); // Riyadh date (UTC+3)
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

async function get(u, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-SA,en;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;
    } catch { /* retry */ }
    await sleep(1200);
  }
  return null;
}

// ---------- 1. product URLs from the site's own sitemap ----------
async function fetchUrls() {
  const idx = await get(SITEMAP_INDEX);
  if (!idx) throw new Error('sitemap index unreachable');
  const maps = [...idx.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).filter(u => /Product-en-SAR/.test(u));
  const seen = new Set();
  for (const m of maps) {
    const xml = await get(m);
    if (!xml) continue;
    for (const l of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = l[1];
      if (/mobiles-tablets\/mobiles\/smartphone\//.test(u)) seen.add(u);
    }
    await sleep(250);
  }
  const list = [...seen].sort();
  fs.writeFileSync(URLS, list.join('\n') + '\n');
  return list;
}

// ---------- 2. one product page -> one row ----------
const BRANDS = [
  ['apple', 'Apple', 'آبل'], ['samsung', 'Samsung', 'سامسونج'], ['xiaomi', 'Xiaomi', 'شاومي'], ['honor', 'HONOR', 'هونر'],
  ['oppo', 'OPPO', 'أوبو'], ['vivo', 'vivo', 'فيفو'], ['realme', 'realme', 'ريلمي'], ['infinix', 'Infinix', 'إنفينكس'],
  ['oneplus', 'OnePlus', 'ون بلس'], ['huawei', 'HUAWEI', 'هواوي'], ['nothing', 'Nothing', 'ناثينج'], ['motorola', 'Motorola', 'موتورولا'],
  ['nokia', 'Nokia', 'نوكيا'], ['tecno', 'TECNO', 'تكنو'], ['itel', 'itel', 'آيتل'], ['google', 'Google', 'جوجل'],
];
const brandOf = s => { const t = String(s || '').toLowerCase(); const hit = BRANDS.find(([k]) => t.includes(k)); return hit ? hit[1] : null; };
const arOf = b => (BRANDS.find(([, en]) => en === b) || [null, null, b])[2];

function parseProduct(html, url) {
  const blocks = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const b of blocks) {
    let d; try { d = JSON.parse(b); } catch { continue; }
    const arr = Array.isArray(d) ? d : [d];
    for (const o of arr) {
      if (!o || o['@type'] !== 'Product') continue;
      const offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      const price = offers && +(offers.price ?? offers.lowPrice);
      if (!(price > 100)) continue;
      const name = String(o.name || '').trim();
      const brand = brandOf(o.brand?.name) || brandOf(name) || brandOf(url);
      if (!brand) continue;
      // storage: the LAST "N GB/TB" in the name is the capacity; an earlier "N GB RAM" is memory
      const gb = [...name.matchAll(/(\d{1,4})\s*(GB|TB)/gi)].map(m => ({ n: +m[1] * (/TB/i.test(m[2]) ? 1024 : 1), at: m.index }));
      const ramM = name.match(/(\d{1,2})\s*GB\s*RAM/i);
      const ram = ramM ? +ramM[1] : null;
      const storage = gb.length ? gb[gb.length - 1].n : null;
      const model = name
        .replace(/^\s*(apple|samsung|xiaomi|honor|oppo|vivo|realme|infinix|oneplus|huawei|nothing|motorola|nokia|tecno|itel|google)\s+/i, '')
        .replace(/[,(].*$/, '')
        .replace(/\b\d{1,4}\s*(GB|TB)\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      return { url, sku: String(o.sku || ''), name, brand, model, ram, storage, price, currency: offers.priceCurrency || 'SAR', in_stock: /InStock|OnlineOnly/i.test(String(offers.availability || '')) };
    }
  }
  return null;
}

// The crawl is deliberately resumable: every run is bounded by --attempts (pages actually fetched, not
// rows kept) and continues from the cursor the previous run left, merging rows by sku. A single run that
// chases a row target can take many minutes and die half way, so progress is saved after every bounded pass.
async function fetchPrices(limit, { from = 0, attempts = 0, match = '' } = {}) {
  let urls = [];
  if (fs.existsSync(URLS)) urls = fs.readFileSync(URLS, 'utf8').split('\n').filter(Boolean);
  if (!urls.length) urls = await fetchUrls();
  // --match walks one brand's slice of the catalog instead of the whole list in order: the sitemap is
  // grouped by brand, so a sequential crawl spends its passes on dead 404 blocks while Samsung sits at
  // position 1049. Each match keeps its own cursor in data/phones/gulf-cursors.json.
  if (match) urls = urls.filter(u => new RegExp(match, 'i').test(u));
  urls = urls.slice(from);
  const prev = rj(OUT, { items: [] });
  const byKey = new Map((prev.items || []).map(r => [r.sku || r.url, r]));
  const rows = [];
  let tried = 0, failed = 0;
  for (const u of urls) {
    if (rows.length >= limit) break;
    if (attempts && tried >= attempts) break;
    tried++;
    const html = await get(u, 1);
    if (!html) { failed++; await sleep(900); continue; }
    const p = parseProduct(html, u);
    if (p && p.in_stock) { byKey.set(p.sku || p.url, p); rows.push(p); } else failed++;
    await sleep(900);   // be a good citizen: one page per second
  }
  const items = [...byKey.values()];
  const out = { as_of: today, generated_at: new Date().toISOString(), source: 'extra.com (Saudi Arabia)', currency: 'SAR',
    tried, failed, added: rows.length, count: items.length, cursor: from + tried, urls_total: urls.length + from, items };
  fs.mkdirSync('data/phones', { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  return out;
}

if (process.argv.includes('--fetch')) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? +process.argv[i + 1] : d; };
  const prev = rj(OUT, {});
  const mArg = process.argv.indexOf('--match');
  const match = mArg > 0 ? String(process.argv[mArg + 1] || '') : '';
  const CUR = 'data/phones/gulf-cursors.json';
  const cursors = rj(CUR, {});
  const key = match || 'all';
  const from = arg('--from', match ? (cursors[key] || 0) : (prev.cursor || 0));
  const out = await fetchPrices(arg('--limit', 400), { from, attempts: arg('--attempts', 0), match });
  if (match) {
    cursors[key] = out.cursor;
    fs.writeFileSync(CUR, JSON.stringify(cursors, null, 1) + '\n');
  }
  console.log(JSON.stringify({ ok: true, match: key || null, tried: out.tried, failed: out.failed, added: out.added, rows: out.count, cursor: out.cursor, urls_total: out.urls_total, as_of: out.as_of }));
}
if (process.argv.includes('--urls')) {
  const l = await fetchUrls();
  console.log(JSON.stringify({ ok: true, urls: l.length }));
}
