#!/usr/bin/env node
// Builds workers/old-links-redirect/map.json: every old /article.html?id=... id, split into the ones
// that have an article today (redirect) and the ones that were archived or deleted (gone -> 410).
// Run: node scripts/old-links-map.mjs   (generate.yml can run it after a publish; it is idempotent)
import fs from 'node:fs';

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const redirect = rj('data/articles/url-map.json', {});
const ids = f => {
  const d = rj(f, []);
  const arr = Array.isArray(d) ? d : (d.articles || d.items || []);
  return arr.map(a => a && a.id).filter(Boolean);
};
const gone = [...new Set([...ids('data/articles/archive.json'), ...ids('data/deleted-articles.json')])]
  .filter(id => !redirect[id]);

const out = { generated: new Date().toISOString(), redirect, gone };
fs.mkdirSync('workers/old-links-redirect', { recursive: true });
fs.writeFileSync('workers/old-links-redirect/map.json', JSON.stringify(out) + '\n');
console.log(JSON.stringify({ redirect: Object.keys(redirect).length, gone: gone.length }));
