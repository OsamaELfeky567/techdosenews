// Removes empty list items, paragraphs and headings from published article bodies and collapses
// duplicate rows for the same article. Empty nodes come from the generator emitting <li></li> for
// bullets whose text was dropped; they render as blank bullets on the live page.
// Read-only with respect to text: it only deletes nodes that have no text at all.
import { readFileSync, writeFileSync } from 'node:fs';

const DB = 'data/articles/index.json';
const arts = JSON.parse(readFileSync(DB, 'utf8'));
const isEmpty = (inner) => !String(inner).replace(/<[^>]+>|&nbsp;|&#160;|\s/g, '').trim();

let removedNodes = 0;
const touched = [];
for (const a of arts) {
  let body = a.body || '';
  if (!body) continue;
  let before = body;
  for (const tag of ['li', 'p', 'h2', 'h3']) {
    body = body.replace(new RegExp(`<${tag}[^>]*>((?:(?!</${tag}>).)*?)</${tag}>`, 'gs'), (m, inner) => {
      if (isEmpty(inner)) { removedNodes++; return ''; }
      return m;
    });
  }
  // an emptied <ul>/<ol> left behind is noise too
  body = body.replace(/<(ul|ol)[^>]*>\s*<\/(ul|ol)>/g, '');
  if (body !== before) { a.body = body; touched.push(a.path); }
}

// duplicate rows for one article: merge them, keeping every non-empty field
const byId = new Map();
const dupes = [];
for (const a of arts) {
  const prev = byId.get(a.id);
  if (!prev) { byId.set(a.id, a); continue; }
  const keep = { ...prev };
  for (const [k, v] of Object.entries(a)) {
    const empty = v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    if (empty) continue;
    const cur = keep[k];
    const curEmpty = cur === null || cur === undefined || cur === '' || (Array.isArray(cur) && !cur.length);
    if (curEmpty) keep[k] = v;
  }
  byId.set(a.id, keep);
  dupes.push(a.path);
}
const out = [...byId.values()];
writeFileSync(DB, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({ articles: arts.length, afterDedupe: out.length, duplicateRows: dupes.length, removedEmptyNodes: removedNodes, articlesTouched: [...new Set(touched)].length, touched: [...new Set(touched)].slice(0, 25) }, null, 1));
