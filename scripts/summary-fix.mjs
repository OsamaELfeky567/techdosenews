// Audit 18 Dec, item 3: a summary that says "يتراوح السعر بين أسعار محددة" tells the reader nothing.
// Where an article's excerpt has no figure and no named entity, it is replaced with the first sentence of
// that same article that carries a figure (the article's own verified sentence, nothing invented).
// Usage: node scripts/summary-fix.mjs [--apply] [--limit=N]
import fs from 'fs';
import { summaryProblem } from './lib/content-quality.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const LIMIT = +(args.find((x) => x.startsWith('--limit=')) || '').replace('--limit=', '') || 100;
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const index = rj('data/articles/index.json', []);
const sentences = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').split(/(?<=[.!؟])\s+/).map(s => s.trim()).filter(Boolean);

let failed = 0, fixed = 0;
const unfixed = [];
for (const a of index.slice(0, LIMIT)) {
  const problem = summaryProblem(a.excerpt, a.tags);
  if (!problem) continue;
  failed++;
  const pick = sentences(a.body).find(s => /\d/.test(s) && s.length >= 60 && s.length <= 220);
  if (!pick) { unfixed.push([a.no, a.title.slice(0, 45)]); continue; }
  fixed++;
  if (APPLY) a.excerpt = pick.replace(/\s+/g, ' ').trim();
}
if (APPLY) fs.writeFileSync('data/articles/index.json', JSON.stringify(index, null, 2));
console.log(`${APPLY ? 'fixed' : 'would fix'}: ${fixed} of ${failed} vague summaries | no numeric sentence to use: ${unfixed.length}`);
for (const u of unfixed.slice(0, 8)) console.log('  ', ...u);
