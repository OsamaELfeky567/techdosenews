// Daily duplicate sweep. Read-only: it never edits, merges or deletes anything.
// Owner instruction via main 12 Dec 2026: cover the last seven days, group by event, and report only the
// groups where more than one article is still live, with the ids, so the merge is one step when a person
// decides to do it. Merging is a judgement call, so this tool only reports.
// Usage: node tools/dup-sweep.mjs [--days 7] [--json]
import fs from 'fs';
import { sameEvent } from '../scripts/lib/same-event.mjs';

const args = process.argv.slice(2);
const DAYS = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : 7;
const JSON_OUT = args.includes('--json');

const arts = [];
for (const f of ['data/articles/index.json', 'data/articles/archive.json']) {
  try { for (const a of JSON.parse(fs.readFileSync(f, 'utf8'))) arts.push({ ...a, _src: f }); } catch (e) { console.error('read failed', f, e.message); }
}
const live = arts.filter(a => a.status !== 'deleted' && a.path && a.date);
const cutoff = Date.now() - DAYS * 86400e3;
const recent = live.filter(a => (Date.parse(a.date) || 0) >= cutoff);

// union-find over same-event pairs inside the window
const parent = new Map(recent.map(a => [a.id, a.id]));
const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
for (let i = 0; i < recent.length; i++) {
  for (let j = i + 1; j < recent.length; j++) {
    if (sameEvent(recent[i], recent[j], live)) union(recent[i].id, recent[j].id);
  }
}
const groups = new Map();
for (const a of recent) {
  const r = find(a.id);
  if (!groups.has(r)) groups.set(r, []);
  groups.get(r).push(a);
}
const dupes = [...groups.values()]
  .filter(g => g.length > 1)
  .map(g => ({
    count: g.length,
    articles: g.sort((x, y) => (x.date || '').localeCompare(y.date || '')).map(a => ({
      id: a.id, path: a.path, date: a.date, title: a.title,
      words: String(a.body || '').split(/\s+/).filter(Boolean).length,
    })),
  }))
  .sort((a, b) => b.count - a.count);

const out = { at: new Date().toISOString(), window_days: DAYS, articles_in_window: recent.length, duplicate_groups: dupes.length, groups: dupes };
if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
console.log('duplicate sweep: ' + recent.length + ' articles in the last ' + DAYS + ' days, ' + dupes.length + ' duplicate group(s)');
for (const g of dupes) {
  console.log('\n### ' + g.count + ' articles on one event');
  for (const a of g.articles) console.log('  ' + a.id + '  ' + a.date.slice(0, 16) + '  ' + a.words + 'w  ' + a.path + '\n      ' + a.title);
}
process.exit(0);
