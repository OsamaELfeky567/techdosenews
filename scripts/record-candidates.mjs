#!/usr/bin/env node
// Turn one publish run's console output into a record of what it refused, and why.
//
// Owner via main, 18 Dec 2026: while QUESTION_ONLY=1 is on, we need to see exactly what the switch
// keeps out and what the quality gates reject - otherwise "the quota is capped" is a guess.
//
// 19 Dec 2026 (content-machine task agent): the AdSense work needs two numbers the log already writes but
// nothing kept - how many drafts got past the opening gate against how many it refused (opening_gate), and
// the shape of every answer (drafts: finishReason + chars), so a draft cut at the token ceiling is never
// read as a lazy one. Both are accumulated per day; drafts keep the last 500 of the day.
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
d.runs_list = d.runs_list || [];
let thisRun = { at: now.toISOString(), tried: null, rejected: 0, status: null, question_only: null };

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
  // 18 Dec 2026: "other" hid the actual error, so a model that failed six times looked like a mystery.
  // Keep a short tail of the message so the next run says what it was.
  const tag = /429/.test(why) ? '429' : /503/.test(why) ? '503' : /quota|exceed/i.test(why) ? 'quota' : 'other';
  const tail = tag === 'other' ? ' (' + why.replace(/\s+/g, ' ').slice(0, 70) + ')' : '';
  const key = prov + ' :: ' + tag + tail;
  d.ai_failures[key] = (d.ai_failures[key] || 0) + 1;
}

// ---- opening gate: refused vs passed (19 Dec 2026) ----
// "  opening gate: the first two sentences run 63 words before the answer" is a refusal;
// "  opening gate pass" is a draft that cleared it and went on to the quality check.
d.opening_gate = d.opening_gate || { passed: 0, rejected: 0, reasons: {} };
let gateRejected = 0, gatePassed = 0;
for (const m of text.matchAll(/^\s+opening gate:\s*(.+)$/gm)) {
  gateRejected += 1;
  const k = m[1].trim().replace(/\d+/g, 'N').slice(0, 70);
  d.opening_gate.reasons[k] = (d.opening_gate.reasons[k] || 0) + 1;
}
for (const m of text.matchAll(/^\s+opening gate pass\s*$/gm)) gatePassed += 1;
d.opening_gate.rejected += gateRejected;
d.opening_gate.passed += gatePassed;
const gateTried = d.opening_gate.passed + d.opening_gate.rejected;
d.opening_gate.share_passed = gateTried ? Math.round((d.opening_gate.passed / gateTried) * 1000) / 10 : null;

// ---- shape of every answer: finishReason + chars (19 Dec 2026) ----
// "  gemini <model> finishReason=STOP chars=4210". MAX_TOKENS means the draft was cut at the ceiling.
d.drafts = d.drafts || [];
for (const m of text.matchAll(/^\s+gemini\s+(\S+)\s+finishReason=(\S+)\s+chars=(\d+)\s*$/gm)) {
  d.drafts.push({ at: now.toISOString(), model: m[1].slice(0, 40), finish: m[2], chars: +m[3] });
}
if (d.drafts.length > 500) d.drafts = d.drafts.slice(-500);

// the run's own verdict: "slot summary: {...}" carries status and counts
const sm = text.match(/slot summary:\s*(\{.*\})/);
if (sm) { try { const s0 = JSON.parse(sm[1]); thisRun.tried = s0.tried ?? null; thisRun.status = s0.status || null; } catch (e) {} }
const q0 = (d.question_only || []).slice(-1)[0];
if (q0 && q0.at === thisRun.at) thisRun.question_only = { kept: q0.kept, dropped: q0.dropped };
thisRun.rejected = d.rejected.filter((x) => x.at === thisRun.at).length;
if (gateTried) thisRun.opening_gate = { passed: gatePassed, rejected: gateRejected };
if (thisRun.rejected || thisRun.tried || thisRun.status || gateTried) d.runs_list.push(thisRun);
if (d.runs_list.length > 40) d.runs_list = d.runs_list.slice(-40);
// rolling ratio: how much of what the run actually tried the quality gates refused
const tried = d.runs_list.reduce((a, r) => a + (r.tried || 0), 0);
const rej = d.runs_list.reduce((a, r) => a + (r.rejected || 0), 0);
d.quality_rejection = { tried, rejected: rej, share: tried ? Math.round((rej / tried) * 1000) / 10 : null };
if (sm) {
  try {
    const s = JSON.parse(sm[1]);
    // Owner via main, 18 Dec 2026: a run that stopped because every provider was out of quota is waiting,
    // not broken. Record it as deferred so no report calls it an outage.
    const quotaOnly = s.status === 'ai_failed' && Object.keys(d.ai_failures).length > 0 &&
      Object.keys(d.ai_failures).every((k) => /429|503|quota|exceed|high demand|other/.test(k)) &&
      !Object.keys(d.ai_failures).some((k) => /HTTP 4(0[0-8]|1[0-9])|empty|parse/i.test(k));
    if (quotaOnly) { s.status = 'deferred_quota'; thisRun.status = 'deferred_quota'; }
    d.statuses[s.status || 'unknown'] = (d.statuses[s.status || 'unknown'] || 0) + 1;
    d.last = { at: now.toISOString(), status: s.status || null, candidates: s.candidates ?? null, tried: s.tried ?? null, rejected: s.rejected ?? null };
  } catch (e) { /* the summary is a nicety */ }
}

const keys = Object.keys(db.days).sort();
while (keys.length > 7) delete db.days[keys.shift()];
db.updated = now.toISOString();
fs.writeFileSync(OUT, JSON.stringify(db, null, 1) + '\n');
console.log('record-candidates:', JSON.stringify({ day, runs: d.runs, rejected: d.rejected.length, opening_gate: { passed: d.opening_gate.passed, rejected: d.opening_gate.rejected, share: d.opening_gate.share_passed }, drafts: d.drafts.length, question_only: d.question_only.slice(-1)[0] || null }));
