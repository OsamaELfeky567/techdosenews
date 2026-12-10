// One number per published article, in the order the stories were published.
//
// Two runs that start close together can both read data/article-counter.json before the other
// one pushes, so two articles end up with the same number (by 10 Dec 2026 there were twelve
// duplicated numbers and four gaps). The number is display-only: it must never change a slug, a
// URL or the order of the archive, so this script only rewrites `no` (and the counter) and
// freezes the layout variant that the article page derives from the number, so a renumber never
// moves a published page.
//
//   node tools/renumber-articles.mjs            # report only
//   node tools/renumber-articles.mjs --write    # rewrite the numbers and the counter
//   node tools/renumber-articles.mjs --assign   # same as --write, used inside the publish loop
import fs from 'node:fs';

const WRITE = process.argv.includes('--write') || process.argv.includes('--assign');
const INDEX = 'data/articles/index.json';
const ARCHIVE = 'data/articles/archive.json';
const COUNTER = 'data/article-counter.json';
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const wj = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');

const index = rj(INDEX, []);
const archive = rj(ARCHIVE, []);
if (!index.length) { console.log('renumber: no articles, nothing to do'); process.exit(0); }

// the same article can sit in both files after a merge; the index copy wins
const byId = new Map();
for (const a of [...archive, ...index]) if (a && a.id && !byId.has(a.id)) byId.set(a.id, a);
const all = [...byId.values()];

const before = new Map(all.map(a => [a.id, a.no]));
const dupes = {};
for (const a of all) { const n = before.get(a.id); if (n == null) continue; dupes[n] = (dupes[n] || 0) + 1; }
const dupList = Object.entries(dupes).filter(([, c]) => c > 1).map(([n, c]) => n + 'x' + c);
const maxNo = Math.max(0, ...all.map(a => Number(a.no) || 0));
const gaps = [];
for (let n = 1; n <= maxNo; n++) if (!dupes[n]) gaps.push(n);

// chronological order; a tie keeps the lower number first so the assignment is stable
const sorted = all.slice().sort((a, b) =>
  (new Date(a.date || 0) - new Date(b.date || 0)) ||
  ((Number(a.no) || 0) - (Number(b.no) || 0)) ||
  String(a.id).localeCompare(String(b.id)));

let moved = 0;
sorted.forEach((a, i) => {
  // freeze the variant the page was rendered with (no % 3) before the number moves
  if (a.layout_variant == null) a.layout_variant = Math.abs(Number(a.no) || 0) % 3;
  const want = i + 1;
  if (Number(a.no) !== want) { a.no = want; moved++; }
});

const next = sorted.length + 1;
console.log('renumber: articles', all.length, '| range before 1-' + maxNo, '| duplicates', dupList.length ? dupList.join(',') : 'none',
  '| gaps', gaps.length ? gaps.join(',') : 'none');
console.log('renumber: numbers moved', moved, '| range after 1-' + sorted.length, '| counter next', next, '| mode', WRITE ? 'write' : 'report');

if (!WRITE) process.exit(0);
wj(INDEX, index);
wj(ARCHIVE, archive);
wj(COUNTER, { next });
console.log('renumber: written');
