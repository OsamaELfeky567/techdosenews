#!/usr/bin/env node
// The day's AI calls are one pool (owner via main, 18 Dec 2026). The free quotas are daily, so a morning
// run that spends everything turns every afternoon run into a fake outage. This gate spreads the pool over
// the publishing day and records what was spent.
//
//   node scripts/ai-budget.mjs gate    -> prints defer/tight/candidates to $GITHUB_OUTPUT. Exit code is
//                                         always 0: waiting for quota is not a failure.
//                                         19 Dec 2026 (owner via main): a tight pool no longer stops the
//                                         run. Behind the pacing curve the gate answers tight=true and
//                                         candidates=1, and the run publishes with one candidate instead of
//                                         three; only an exhausted pool (calls >= the day's budget) defers.
//   node scripts/ai-budget.mjs spend   -> adds this run's AI calls (from .run/result.json) to the day.
//   node scripts/ai-budget.mjs status  -> prints the day's line (for the health check and the report).
//
// Rule (owner via main, 18 Dec 2026): every numeric limit in this pipeline is built on real consumption,
// never on failed attempts. The budget is charged on calls that came back with text (result.json ai_calls);
// a 401, a 429 or a network failure returned nothing and must not spend the day's allowance. The real
// governor is the provider's own 429, not this number.
//
// Env: AI_DAILY_BUDGET (default 600), BUDGET_TZ_OFFSET_MIN (default 120 = Cairo), BUDGET_WINDOW_START (7),
//      BUDGET_WINDOW_END (23), GITHUB_OUTPUT, FORCE=1 (a forced run skips the gate but still spends).

import fs from 'node:fs';

const FILE = 'data/ai-budget.json';
const readRaw = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };
// One number for the whole pipeline (18 Dec 2026): this gate defaulted to 600 while scripts/generate.mjs
// defaulted to 300, so the gate launched runs the script then deferred (and, until today, crashed on).
// Same resolution order in both: env, then the budget file, then 300.
const BUDGET = +(process.env.AI_DAILY_BUDGET || readRaw().budget || 300);
const TZ_MIN = +(process.env.BUDGET_TZ_OFFSET_MIN || 120);
const WSTART = +(process.env.BUDGET_WINDOW_START || 7);
const WEND = +(process.env.BUDGET_WINDOW_END || 23);

const now = () => new Date(Date.now() + TZ_MIN * 60000);
const day = () => now().toISOString().slice(0, 10);
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };
const write = (v) => { try { fs.mkdirSync('data', { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(v, null, 1) + '\n'); } catch (e) { console.error('ai-budget: write failed', e.message); } };

function state() {
  const s = read();
  if (s.day !== day()) return { day: day(), calls: 0, deferred_runs: 0, runs: 0, budget: BUDGET };
  return { day: s.day, calls: +(s.calls || 0), deferred_runs: +(s.deferred_runs || 0), runs: +(s.runs || 0), budget: BUDGET };
}
function allowance() {
  const t = now();
  const h = t.getUTCHours() + t.getUTCMinutes() / 60;
  const frac = Math.min(1, Math.max(0, (h - WSTART) / (WEND - WSTART)));
  return Math.floor(BUDGET * frac);
}

const cmd = process.argv[2] || 'status';
const s = state();
const line = allowance();

if (cmd === 'gate') {
  const forced = ['1', 'true'].includes(String(process.env.FORCE || ''));
  // Two different states, two different answers. `hard` means the day's pool is actually gone, so there is
  // nothing to spend and the run waits. `tight` means the run is behind the pacing curve: it still publishes,
  // with one candidate instead of three, because a site that publishes nothing is worse than a cheap article.
  const hard = s.calls >= BUDGET;
  const tight = !hard && s.calls >= line;
  const defer = !forced && hard;
  const candidates = (!defer && tight) ? 1 : '';
  if (defer) {
    s.deferred_runs = +(s.deferred_runs || 0) + 1;
    write(s);
  } else if (tight) {
    s.tight_runs = +(s.tight_runs || 0) + 1;
    write(s);
  }
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `defer=${defer}\ntight=${tight}\ncandidates=${candidates}\nused=${s.calls}\nallowance=${line}\nbudget=${BUDGET}\n`);
  }
  console.log('ai-budget: ' + s.calls + '/' + BUDGET + ' calls today, ' + line + ' allowed by this hour -> ' +
    (defer ? 'deferring this run (pool spent)' : (tight ? 'running with 1 candidate (pacing)' : 'running')));
  process.exit(0);
}

if (cmd === 'spend') {
  let calls = 0;
  let status = '';
  try {
    const r = JSON.parse(fs.readFileSync('.run/result.json', 'utf8'));
    calls = +(r.ai_calls || 0);
    status = String(r.status || '');
  } catch (e) { /* a run that never wrote a result spent nothing worth counting */ }
  if (calls > 0) {
    const cur = state();
    cur.calls = +(cur.calls || 0) + calls;
    cur.runs = +(cur.runs || 0) + 1;
    if (status === 'deferred_quota') cur.deferred_runs = +(cur.deferred_runs || 0) + 1;
    write(cur);
    console.log('ai-budget: this run spent ' + calls + ' calls (' + status + ') -> ' + cur.calls + '/' + BUDGET + ' today');
  } else {
    console.log('ai-budget: this run spent no AI calls (' + (status || 'no result') + ')');
  }
  process.exit(0);
}

console.log(JSON.stringify({ ...s, allowance: line, remaining: Math.max(0, BUDGET - s.calls) }));
