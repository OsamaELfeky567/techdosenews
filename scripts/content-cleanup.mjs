// Removes the filler sections and filler sentences the owner's audit found (item 3) from published
// bodies, and reports what it removed. Without --apply it only reports.
// Usage: node scripts/content-cleanup.mjs [--apply] [--limit=N] [--all]
import fs from 'fs';
import { stripFiller, fillerSentenceRatio } from './lib/content-quality.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ALL = args.includes('--all');
const LIMIT = +(args.find((x) => x.startsWith('--limit=')) || '').replace('--limit=', '') || 0;
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const index = rj('data/articles/index.json', []);
const words = (h) => String(h || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;

const scope = ALL ? index : index.slice(0, LIMIT || 100);
let touched = 0, sections = 0, sentences = 0, under = 0, before = 0, after = 0;
const dropped = [];
for (const a of scope) {
  const b = String(a.body || '');
  const w0 = words(b);
  const r = stripFiller(b);
  if (!r.removedSections && !r.removedSentences) continue;
  const w1 = words(r.html);
  touched++; sections += r.removedSections; sentences += r.removedSentences; before += w0; after += w1;
  if (w1 < 650) { under++; dropped.push([a.no, w0, w1, a.title.slice(0, 50)]); }
  if (APPLY) {
    a.body = r.html;
    a.filler_cleaned = { at: new Date().toISOString().slice(0, 10), sections: r.removedSections, sentences: r.removedSentences, words_before: w0, words_after: w1 };
  }
}
if (APPLY) fs.writeFileSync('data/articles/index.json', JSON.stringify(index, null, 2));
console.log(`${APPLY ? 'cleaned' : 'would clean'}: ${touched} article(s) | sections removed: ${sections} | sentences removed: ${sentences}`);
console.log(`words: ${before} -> ${after} (${before ? Math.round((1 - after / before) * 100) : 0}% less)`);
console.log(`under 650 words after cleaning: ${under}`);
for (const d of dropped.slice(0, 10)) console.log('  ', d[0], d[1], '->', d[2], d[3]);
