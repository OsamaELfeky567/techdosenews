// Merge a duplicate article into the canonical one: keep the canonical URL, turn the duplicate into a
// redirect stub (canonical + noindex,follow + instant meta refresh + JS replace) and drop it from the data.
// Owner instruction via main 12 Dec 2026: one event, one article, one URL.
// Usage: node tools/merge-duplicate.mjs <duplicatePath> <canonicalPath> [--apply]
import fs from 'fs';
import path from 'path';

const [dupPath, keepPath, ...flags] = process.argv.slice(2);
if (!dupPath || !keepPath) { console.error('usage: node tools/merge-duplicate.mjs <duplicatePath> <canonicalPath> [--apply]'); process.exit(1); }
const APPLY = flags.includes('--apply');
const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const files = ['data/articles/index.json', 'data/articles/archive.json'];
let dup = null, keep = null;
for (const f of files) {
  for (const a of JSON.parse(fs.readFileSync(f, 'utf8'))) {
    if (a.path === dupPath) dup = a;
    if (a.path === keepPath) keep = a;
  }
}
if (!dup) { console.error('duplicate not found in data: ' + dupPath); process.exit(1); }
if (!keep) { console.error('canonical not found in data: ' + keepPath); process.exit(1); }

const stub = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(keep.title)} | TD بالعربي</title>
<meta http-equiv="refresh" content="0; url=${keepPath}">
<link rel="canonical" href="https://td-arabi.com${keepPath}">
<meta name="robots" content="noindex, follow">
<meta property="og:title" content="${esc(keep.title)}">
<meta property="og:url" content="https://td-arabi.com${keepPath}">
<style>body{font-family:system-ui,sans-serif;direction:rtl;background:#0b1530;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px}a{color:#38bdf8}</style>
</head>
<body>
<div>
<p>الخبر ده اتدمج في المقال الكامل.</p>
<p><a href="${keepPath}">روح للمقال الكامل: ${esc(keep.title)}</a></p>
</div>
<script>location.replace("${keepPath}");</script>
</body>
</html>
`;
const dir = path.join('news', dupPath.replace(/^\/news\//, '').replace(/\/$/, ''));
console.log('merge', dupPath, '->', keepPath, APPLY ? '(applying)' : '(dry run)');
if (!APPLY) process.exit(0);

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'index.html'), stub);
fs.writeFileSync(path.join(dir, '.redirect'), `301-target: ${keepPath}\napproved: 2026-12-12 (owner via main: one event, one article, one URL)\n`);

for (const f of files) {
  const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
  const out = arr.filter(a => a.path !== dupPath);
  if (out.length !== arr.length) fs.writeFileSync(f, JSON.stringify(out, null, 1));
}
const logPath = 'data/seo/merges.json';
let log = []; try { log = JSON.parse(fs.readFileSync(logPath, 'utf8')); } catch {}
log.unshift({ at: new Date().toISOString(), duplicate: dupPath, canonical: keepPath, duplicate_title: dup.title, duplicate_words: String(dup.body || '').split(/\s+/).length, canonical_words: String(keep.body || '').split(/\s+/).length });
fs.writeFileSync(logPath, JSON.stringify(log.slice(0, 200), null, 1));
console.log('stub written:', path.join(dir, 'index.html'));
