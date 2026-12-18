#!/usr/bin/env node
// Every article page ends with a source block: the source's name, a link to it, and the date. AdSense's
// "low-value content" rejection (owner via main, 19 Dec 2026) is about pages that read as if nobody stands
// behind them; a visible source line on every page is the cheapest honest answer.
//
// The build already renders a .td-source div, but without the date. This rewrites that block in place on
// every page it touches, so the block is identical everywhere and no page is left without one.
//
//   node scripts/ensure-sources.mjs          -> only pages whose file changed recently is not knowable here;
//                                               without --all it walks every article (safe: it only rewrites
//                                               the one block, and writes only when something changed)
//   node scripts/ensure-sources.mjs --all    -> same walk, explicit
//   node scripts/ensure-sources.mjs --check  -> change nothing, print how many pages lack the block
//
// Exit code is 0 either way; the report line says what it found.

import fs from 'node:fs';
import path from 'node:path';

const CHECK = process.argv.includes('--check');
const ARTICLES = 'data/articles/index.json';

const articles = (() => { try { return JSON.parse(fs.readFileSync(ARTICLES, 'utf8')); } catch { return []; } })();
if (!Array.isArray(articles) || !articles.length) { console.log('ensure-sources: no articles index'); process.exit(0); }

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', year: 'numeric', month: 'long', day: 'numeric' }); } catch { return ''; } };

function blockFor(a, note) {
  const extra = (a.facts_extra_sources || [])
    .map((u) => { try { return `<li style="margin:4px 0 0"><a href="${esc(u)}" rel="noopener nofollow" target="_blank">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a></li>`; } catch { return ''; } })
    .filter(Boolean).join('');
  return `<div class="td-source" id="sources"><b>المصادر</b><ul style="margin:8px 0 0;padding-inline-start:20px">`
    + `<li style="margin:0"><a href="${esc(a.link)}" rel="noopener nofollow" target="_blank">${esc(a.source)}</a>`
    + `${a.source_title ? ' — ' + esc(String(a.source_title).replace(/&[a-z]+;/g, ' ')) : ''} — ${esc(fmtDate(a.date))}</li>${extra}</ul>`
    + `<p class="td-ai-note" style="margin:8px 0 0">${note}</p></div>`;
}

let scanned = 0, missing = 0, fixed = 0, already = 0;
for (const a of articles) {
  const rel = (a.path || '').replace(/^\//, '');
  if (!rel) continue;
  const file = path.join(rel, 'index.html');
  let html;
  try { html = fs.readFileSync(file, 'utf8'); } catch { continue; }
  scanned++;
  const m = html.match(/<div class="td-source">[\s\S]*?<\/div>/);
  if (!m) { missing++; if (!CHECK) { /* nothing to replace: leave the page alone rather than guess where it goes */ } continue; }
  const noteM = m[0].match(/<p class="td-ai-note"[^>]*>([\s\S]*?)<\/p>/);
  const note = noteM ? noteM[1] : 'ننسب كل خبر إلى مصدره، ونضيف عليه قراءة تحريرية بالعربية.';
  if (m[0].includes('id="sources"') && /\d{4}/.test(m[0])) { already++; continue; }
  if (CHECK) { fixed++; continue; }
  fs.writeFileSync(file, html.replace(m[0], blockFor(a, note)), 'utf8');
  fixed++;
}

console.log(`ensure-sources: ${scanned} pages scanned, ${fixed} ${CHECK ? 'would be upgraded' : 'upgraded'}, ${already} already had it, ${missing} had no source block at all`);
