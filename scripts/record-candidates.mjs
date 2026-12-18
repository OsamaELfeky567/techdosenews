#!/usr/bin/env node
// Turn one publish run's console output into a record of what it refused, and why.
//
// Owner via main, 18 Dec 2026: while QUESTION_ONLY=1 is on, we need to see exactly what the switch
// keeps out and what the quality gates reject - otherwise "the quota is capped" is a guess.
//
// Reads .run/generate.log (the generate step is piped through tee) and appends to
// data/health/candidates.json, one block per Cairo day, keeping a week.
//
// Usage: node scripts/record-candidates.mjs [.run/generate.log]

import fs from 'node:fs';

const SRC = process.argv[2] || '.run/generate.log';
const OUT = process.env.CAND_LOG || 'data/health/candidates.json';
const MAX_ITEMS = 300;

let text = '';
try { text = fs.readFileSync(SRC, 'utf8'); } catch (e) { console.log('record-candidates: no log (' + e.message + ')'); process.exit(0); }
if (!text.trim()) { console.log('record-candidates: empty log'); process.exit(0); }

const now = new Date();
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

let db = { days: {} };
try { db = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { db = { days: {} }; }
db.days = db.days || {};
const d = (db.days[day] = db.days[day] || { runs: 0, rejected: [], counts: {}, ai_failures: {}, question_only: [], statuses: {} });

d.runs += 1;

// "  rejected: thin body 512w"  /  "  rejected: duplicate per AI"
for (const m of text.matchAll(/^\s+rejected:\s*(.+)$/gm)) {
  const reason = m[1].trim().slice(0, 160);
  if (d.rejected.length < MAX_ITEMS) d.rejected.push({ at: now.toISOString(), reason });
  const key = reason.split('(')[0].replace(/\d+/g, 'N').trim().slice(0, 70);
  d.counts[key] = (d.counts[key] || 0) + 1;
}

// "QUESTION_ONLY: 3 of 47 candidates kept (question-shaped only)"
for (const m of text.matchAll(/QUESTION_ONLY:\s*(\d+)\s*of\s*(\d+)\s*candidates kept/g)) {
  d.question_only.push({ at: now.toISOString(), kept: +m[1], dropped: Math.max(0, +m[2] - +m[1]), total: +m[2] });
}

// "  AI failed gemini:gemini-3.5-flash-lite 429 ..."
for (const m of text.matchAll(/^\s+AI failed\s+(\S+)\s+(.+)$/gm)) {
  const prov = m[1].slice(0, 60);
  const why = m[2].slice(0, 120);
  const key = prov + ' :: ' + (/429/.test(why) ? '429' : /503/.test(why) ? '503' : /quota|exceed/i.test(why) ? 'quota' : 'other');
  d.ai_failures[key] = (d.ai_failures[key] || 0) + 1;
}

// the run's own verdict: "slot summary: {...}" carries status and counts
const sm = text.match(/slot summary:\s*(\{.*\})/);
if (sm) {
  try {
    const s = JSON.parse(sm[1]);
    d.statuses[s.status || 'unknown'] = (d.statuses[s.status || 'unknown'] || 0) + 1;
    d.last = { at: now.toISOString(), status: s.status || null, candidates: s.candidates ?? null, tried: s.tried ?? null, rejected: s.rejected ?? null };
  } catch (e) { /* the summary is a nicety */ }
}

const keys = Object.keys(db.days).sort();
while (keys.length > 7) delete db.days[keys.shift()];
db.updated = now.toISOString();
fs.writeFileSync(OUT, JSON.stringify(db, null, 1) + '\n');
console.log('record-candidates:', JSON.stringify({ day, runs: d.runs, rejected: d.rejected.length, question_only: d.question_only.slice(-1)[0] || null }));
