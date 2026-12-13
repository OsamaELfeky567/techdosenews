// Self-hosted hero images for the home page. The hero was the LCP element and it came straight from
// images.pexels.com: the browser could not start that fetch until the JSON arrived and the JS rendered
// the card. Here the newest articles' photos are copied to /images/hero as sized WebP (Pexels encodes
// them on request, so no local encoder is needed), and the home page preloads the top one.
// Usage: node scripts/hero-assets.mjs [count]   (default 4)
import fs from 'fs';
import path from 'path';

const N = +(process.argv[2] || 4);
const SIZES = [{ w: 1200, h: 675, tag: '1200' }, { w: 720, h: 405, tag: '720' }];
const UA = 'Mozilla/5.0 (compatible; TDArabiBot/2.0; +https://td-arabi.com)';

let arts = [];
try { arts = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8')); } catch (e) { console.error('no index', e.message); process.exit(0); }
arts = (Array.isArray(arts) ? arts : []).filter(a => a && a.image).slice(0, N);

fs.mkdirSync('images/hero', { recursive: true });
const out = {};
try { out = JSON.parse(fs.readFileSync('data/hero.json', 'utf8')); } catch {}

for (const a of arts) {
  const src = String(a.image || '');
  if (!/^https?:/.test(src)) continue;
  // only Pexels takes resize params; our own og cards are already sized and hosted here
  if (!/images\.pexels\.com/.test(src)) continue;
  const base = src.split('?')[0];
  const made = {};
  for (const s of SIZES) {
    const url = `${base}?auto=compress&cs=tinysrgb&fm=webp&w=${s.w}&h=${s.h}&fit=crop&dpr=1`;
    const file = `images/hero/${a.id}-${s.tag}.webp`;
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA } });
      if (!r.ok) { console.error('fetch failed', r.status, url.slice(0, 80)); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 2000) { console.error('too small', buf.length, url.slice(0, 80)); continue; }
      fs.writeFileSync(file, buf);
      made['w' + s.w] = '/' + file;
    } catch (e) { console.error('hero fetch error', e.message); }
  }
  if (made.w1200) out[a.id] = { ...made, at: new Date().toISOString() };
}
fs.writeFileSync('data/hero.json', JSON.stringify(out, null, 1));
console.log('hero assets:', Object.keys(out).length, 'articles,', fs.readdirSync('images/hero').length, 'files');
