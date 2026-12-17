// Applies the hand-written editorial layers in data/editorial-layers.json to data/articles/index.json.
// Each layer is judged by scripts/lib/editorial-layer.mjs - the same judge the generator uses - so the
// archive and the pipeline can never drift apart. Without --apply nothing is written (dry report).
// Usage: node scripts/editorial-backfill.mjs [--apply] [--only=art-id,art-id] [--limit=N]
import fs from 'fs';
import { layerProblem } from './lib/editorial-layer.mjs';

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ONLY = new Set((args.find((x) => x.startsWith('--only=')) || '').replace('--only=', '').split(',').map((s) => s.trim()).filter(Boolean));
const LIMIT = +(args.find((x) => x.startsWith('--limit=')) || '').replace('--limit=', '') || 0;

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const index = rj('data/articles/index.json', []);
const layers = rj('data/editorial-layers.json', {});
const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const byId = new Map(index.map((a) => [a.id, a]));

const applied = [], skipped = [], unknown = [];
let n = 0;
for (const [id, layer] of Object.entries(layers)) {
  if (ONLY.size && !ONLY.has(id)) continue;
  if (LIMIT && n >= LIMIT) break;
  const a = byId.get(id);
  if (!a) { unknown.push(id); continue; }
  n++;
  const sourceText = [a.title, a.excerpt, strip(a.body), a.source_title, a.analysis].filter(Boolean).join(' ');
  const others = applied.map((x) => x.text).concat(index.filter((x) => x.id !== id && x.analysis_added).map((x) => x.analysis));
  const problem = layerProblem(layer, { sourceText, articleLink: a.link, others });
  if (problem) { skipped.push([a.no, a.title.slice(0, 50), problem]); continue; }
  applied.push({ id, no: a.no, title: a.title, text: layer.text, facts: layer.facts, added: layer.added || '' });
  if (APPLY) {
    a.analysis = String(layer.text).replace(/\s+/g, ' ').trim();
    a.analysis_facts = (layer.facts || []).map((f) => ({ name: f.name, url: f.url, value: f.value || '', as_of: f.as_of || '' }));
    a.analysis_added = String(layer.added || '');
    a.analysis_verified_at = String(layer.verified_at || new Date().toISOString().slice(0, 10));
  }
}
if (APPLY) fs.writeFileSync('data/articles/index.json', JSON.stringify(index, null, 1));
console.log(`${APPLY ? 'applied' : 'would apply'}: ${applied.length}`);
for (const x of applied.slice(0, 5)) console.log('  ok', x.no, x.title.slice(0, 60), '|', x.added);
if (skipped.length) { console.log(`rejected: ${skipped.length}`); for (const s of skipped) console.log('  x', ...s); }
if (unknown.length) console.log('layers for ids not in index:', unknown.length, unknown.slice(0, 5));
const done = index.filter((a) => a.analysis_added).length;
console.log(`articles with a verified layer now: ${done}`);
