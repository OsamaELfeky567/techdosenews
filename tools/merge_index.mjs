// Union-merge data/articles/index.json between HEAD and origin/main during a
// conflict: keeps every entry from both sides (ours wins on the same id),
// preserving all fields. Used by the workflows when two runs push at once.
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const P = 'data/articles/index.json';
const read = (rev) => {
  try {
    const raw = execSync(`git show ${rev}:${P}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const j = JSON.parse(raw);
    return Array.isArray(j) ? j : (j.articles || []);
  } catch (e) {
    console.error(`skip ${rev}: ${e.message.split('\n')[0]}`);
    return [];
  }
};

const ours = read('HEAD');
const theirs = read('origin/main');
const byId = new Map();
const key = (a) => a.id || a.techdose_link || a.title;
for (const a of theirs) { const k = key(a); if (k) byId.set(k, a); }
for (const a of ours) { const k = key(a); if (k) byId.set(k, a); }
const merged = [...byId.values()].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
writeFileSync(P, JSON.stringify(merged, null, 2) + '\n', 'utf8');
console.log(`merged index.json: ours=${ours.length} theirs=${theirs.length} total=${merged.length}`);
