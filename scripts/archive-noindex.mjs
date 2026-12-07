// Marks every archived article noindex (owner decision 8 Dec 2026: archived pages stay live and
// reachable, but out of Google's index and out of the sitemap). Data-driven, so a rebuild keeps it.
// Reversible: node scripts/archive-noindex.mjs --off
import fs from 'fs';
const FILE = 'data/articles/archive.json';
const off = process.argv.includes('--off');
const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
let n = 0;
for (const a of list) {
  const want = !off;
  if (a.noindex !== want) { a.noindex = want; n++; }
}
fs.writeFileSync(FILE, JSON.stringify(list, null, 2) + '\n');
console.log(`archive noindex ${off ? 'off' : 'on'}: ${n} entries changed, ${list.filter(a => a.noindex).length}/${list.length} marked`);
