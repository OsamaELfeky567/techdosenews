#!/usr/bin/env node
// Puts the Adsterra units on every page of the site (owner via main, 19 Dec 2026: maximum density,
// no popunder, no interstitial, no adult unit, nothing that covers the article).
//
// Runs last in the build, after every generator, so generated and hand-written pages get the same
// units. Idempotent: each run removes what it injected before and injects again from the current
// page structure, so a regenerated page is never double-loaded.
//
//   node scripts/ads-inject.mjs            -> all pages
//   node scripts/ads-inject.mjs --dry      -> report what would change
//   node scripts/ads-inject.mjs path...    -> only these files
import fs from 'node:fs';
import path from 'node:path';

const KEY_728 = 'dc29c63238688f937f7bb9cfb4bf3962';
const KEY_320 = 'e797c00bb296e776bcd5d4a7d65bddd5';
const KEY_300 = '8650abbaa1fd85a5ced9afc2f1f57777';
const NATIVE = '5a8e96f7f589c7a6be9c50d6b2c532ea';
const DRY = process.argv.includes('--dry');

const CSS = `<style data-tdads="css">
.td-ad{margin:18px auto;text-align:center;max-width:100%;overflow:hidden}
.td-ad-label{font-size:.62rem;color:#94a3b8;letter-spacing:.08em;margin-bottom:4px}
.td-ad-box{display:flex;justify-content:center;overflow:hidden}
.td-native{min-height:280px}
.td-ad-728{min-height:114px}
.td-ad-300{min-height:274px}
.td-side-ad{margin:0 0 18px}
.td-anchor{display:none}
@media(max-width:960px){
  .td-ad-728{display:none}
  .td-anchor{display:block;position:fixed;left:0;right:0;bottom:0;z-index:60;margin:0;min-height:66px;
    background:#0b1530f2;border-top:1px solid #1e293b;padding:4px 0 env(safe-area-inset-bottom,0)}
  body{padding-bottom:72px}
}
</style>`;

const banner = (size, key) => {
  const [w, h] = size.split('x');
  return `<div class="td-ad td-ad-${w}" data-ad="banner-${size}" data-tdads="1" style="min-height:${+h + 24}px"><div class="td-ad-label">إعلان</div><div class="td-ad-box"><script>atOptions={'key':'${key}','format':'iframe','height':${h},'width':${w},'params':{}};</script><script src="https://www.highperformanceformat.com/${key}/invoke.js"></script></div></div>`;
};
const native = () => `<div class="td-ad td-native" data-ad="native" data-tdads="1" style="min-height:280px"><div class="td-ad-label">إعلان</div><script async fetchpriority="low" data-cfasync="false" src="https://bauval.org/21/${NATIVE}"></script><div id="container-${NATIVE}"></div></div>`;
const anchor = () => `<div class="td-anchor" data-ad="anchor" data-tdads="1"><div class="td-ad-label">إعلان</div><div class="td-ad-box"><script>atOptions={'key':'${KEY_320}','format':'iframe','height':50,'width':320,'params':{}};</script><script src="https://www.highperformanceformat.com/${KEY_320}/invoke.js"></script></div></div>`;

// strip anything this script injected on an earlier run
const strip = html => html
  .replace(/<style data-tdads="css">[\s\S]*?<\/style>\s*/g, '')
  .replace(/<script src="\/js\/ads\.js" defer><\/script>\s*/g, '')
  .replace(/<div class="td-ad[^"]*" data-ad="[^"]*" data-tdads="1"[\s\S]*?<\/div><\/div>\s*/g, '')
  .replace(/<div class="td-ad td-native" data-ad="native" data-tdads="1"[\s\S]*?<div id="container-[a-f0-9]+"><\/div><\/div>\s*/g, '')
  .replace(/<div class="td-anchor" data-ad="anchor" data-tdads="1">[\s\S]*?<\/div><\/div>\s*/g, '');

const insertAfterFirst = (html, needle, block) => {
  const i = html.indexOf(needle);
  if (i === -1) return null;
  const j = i + needle.length;
  return html.slice(0, j) + block + html.slice(j);
};
const insertBefore = (html, needle, block) => {
  const i = html.lastIndexOf(needle);
  if (i === -1) return null;
  return html.slice(0, i) + block + html.slice(i);
};

function articleBody(html) {
  // natives after the first paragraph, in the middle, and at the end of the article body
  const open = html.indexOf('class="sb-article-body"');
  if (open === -1) return null;
  const start = html.indexOf('>', open) + 1;
  const end = html.indexOf('</div>', start);
  if (start < 1 || end < 0) return null;
  let body = html.slice(start, end);
  const ps = [];
  let k = body.indexOf('</p>');
  while (k !== -1) { ps.push(k + 4); k = body.indexOf('</p>', k + 4); }
  if (!ps.length) return null;
  const marks = [ps[0], ps[Math.floor(ps.length / 2)], ps[ps.length - 1]].filter((v, i, a) => a.indexOf(v) === i);
  let out = '', last = 0;
  for (const m of marks) { out += body.slice(last, m) + native(); last = m; }
  out += body.slice(last);
  return html.slice(0, start) + out + html.slice(end);
}

function transform(rel, html) {
  if (!/<main[\s>]/.test(html)) return null;                       // nothing to put units in
  if (/http-equiv="refresh"/i.test(html)) return null;             // redirect stub
  let out = strip(html);
  const isArticle = /class="sb-article-body"/.test(out);
  let before = out;

  if (isArticle) {
    const withBody = articleBody(out);
    if (withBody) out = withBody;
    // desktop sidebar: 300x250 at the top of the sticky column
    const side = out.indexOf('class="td-side"');
    if (side !== -1) {
      const j = out.indexOf('>', side) + 1;
      out = out.slice(0, j) + `<div class="td-side-ad">${banner('300x250', KEY_300)}</div>` + out.slice(j);
    }
    out = insertBefore(out, '</main>', `<div class="td-ad-wrap">${banner('728x90', KEY_728)}</div>`) || out;
  } else {
    // hub, category, home, prices, compare, tools: one banner at the top, a native and a box at the end
    const m = out.indexOf('<main');
    const j = m === -1 ? -1 : out.indexOf('>', m) + 1;
    if (j > 0) out = out.slice(0, j) + `<div class="td-ad-wrap">${banner('728x90', KEY_728)}${banner('320x50', KEY_320)}</div>` + out.slice(j);
    out = insertBefore(out, '</main>', `${native()}${banner('300x250', KEY_300)}`) || out;
  }
  out = insertBefore(out, '</body>', anchor()) || out;
  if (!/js\/ads\.js/.test(out)) out = insertBefore(out, '</head>', `${CSS}<script src="/js/ads.js?v=2" defer></script>`) || out;
  else out = insertBefore(out, '</head>', CSS) || out;
  return out === before ? null : out;
}

const files = [];
function walk(dir) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'admin', 'report', 'data', 'assets', 'downloads'].includes(d.name)) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p);
    else if (d.name.endsWith('.html') && d.name !== '404.html') files.push(p);
  }
}
if (process.argv.slice(2).filter(a => !a.startsWith('--')).length) files.push(...process.argv.slice(2).filter(a => !a.startsWith('--')));
else walk('.');

let changed = 0, skipped = 0;
for (const f of files) {
  const html = fs.readFileSync(f, 'utf8');
  const out = transform(f, html);
  if (!out) { skipped++; continue; }
  changed++;
  if (!DRY) fs.writeFileSync(f, out, 'utf8');
}
console.log(`ads-inject: ${changed} page(s) ${DRY ? 'would change' : 'changed'}, ${skipped} skipped, ${files.length} html files`);
