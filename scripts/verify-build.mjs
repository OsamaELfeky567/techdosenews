#!/usr/bin/env node
// Live verification after a batch commit (owner via main, 21 Dec 2026).
//
// After commit-batch.mjs pushes, this script answers one question: did the site actually go live with it?
// It waits for the GitHub Pages build of that commit, opens the URLs of the articles published in the last few
// hours, and if a page is 404 or still the old version it waits for one more build and tries exactly once more.
// Every run appends one record to data/health/pages-builds.json, so the daily report can state the failure rate
// instead of guessing.
//
// Usage:  node scripts/verify-build.mjs [--commit <sha>] [--wait-minutes 12] [--hours 6]
// Env:    GITHUB_TOKEN (the workflow's own token, needs pages:read and contents:read) or GH_TOKEN.
//
// Exit code 0 always: this is a report, not a gate.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const REPO = process.env.GITHUB_REPOSITORY || 'OsamaELfeky567/techdosenews';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const SITE = 'https://td-arabi.com';
const API = 'https://api.github.com';
const WAIT_MIN = +(arg('wait-minutes', 12));
const HOURS = +(arg('hours', 6));
const OUT = 'data/health/pages-builds.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...a) { console.log('verify-build:', ...a); }
function headSha() { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return ''; } }

async function api(path) {
  const r = await fetch(API + path, {
    headers: { authorization: 'Bearer ' + TOKEN, accept: 'application/vnd.github+json', 'user-agent': 'td-verify-build' },
  });
  if (!r.ok) throw new Error(path + ' -> HTTP ' + r.status);
  return r.json();
}

// wait until the Pages build for this commit is finished (built or errored), or the deadline passes
async function waitForBuild(sha, deadline) {
  let last = null;
  while (Date.now() < deadline) {
    try {
      const builds = await api('/repos/' + REPO + '/pages/builds?per_page=10');
      const mine = (builds || []).find((b) => (b.commit || '').startsWith(sha.slice(0, 7)) || (b.commit || '') === sha);
      const latest = (builds || [])[0] || null;
      last = { mine: mine ? mine.status : null, latest: latest ? { commit: (latest.commit || '').slice(0, 8), status: latest.status } : null };
      if (mine && (mine.status === 'built' || mine.status === 'errored')) return { status: mine.status, build: mine, waited: true };
      // a newer build started after ours: Pages has moved on, ours will never be reported
      if (!mine && latest && (latest.commit || '').slice(0, 7) !== sha.slice(0, 7) && latest.status === 'built') return { status: 'superseded', build: latest, waited: true };
    } catch (e) { log('build poll error:', e.message); }
    await sleep(15000);
  }
  return { status: 'timeout', build: null, waited: true, last };
}

// the articles published recently, as {title, url}
function recentArticles() {
  let list = [];
  try { list = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8')); } catch { return []; }
  const cut = Date.now() - HOURS * 3600e3;
  return (Array.isArray(list) ? list : [])
    .filter((a) => a && a.path && (Date.parse(a.date) || 0) >= cut)
    .map((a) => ({ title: String(a.title || ''), url: SITE + a.path, path: a.path }));
}

async function checkPage(art) {
  try {
    const r = await fetch(art.url + '?v=' + Date.now(), { headers: { 'user-agent': 'td-verify-build' }, redirect: 'follow' });
    if (r.status !== 200) return { ...art, state: 'http ' + r.status };
    const html = await r.text();
    const probe = art.title.slice(0, 24);
    if (probe && !html.includes(probe)) return { ...art, state: 'old-version' };
    return { ...art, state: 'ok' };
  } catch (e) { return { ...art, state: 'error: ' + e.message }; }
}

async function main() {
  const sha = arg('commit', '') || headSha();
  if (!sha) { log('no commit to verify'); return; }
  log('commit ' + sha.slice(0, 8) + ', waiting up to ' + WAIT_MIN + ' min for the Pages build');
  const first = await waitForBuild(sha, Date.now() + WAIT_MIN * 60e3);
  log('build: ' + first.status + (first.last ? ' ' + JSON.stringify(first.last) : ''));

  const arts = recentArticles();
  log('articles from the last ' + HOURS + 'h: ' + arts.length);
  let results = [];
  for (const a of arts) results.push(await checkPage(a));
  let bad = results.filter((r) => r.state !== 'ok');

  // one more build, then exactly one retry (owner's rule: retry once, log the failure)
  if (bad.length && first.status !== 'timeout') {
    log('retry after one more build for ' + bad.length + ' page(s)');
    await sleep(60e3);
    await waitForBuild(sha, Date.now() + WAIT_MIN * 60e3);
    const retried = [];
    for (const b of bad) retried.push(await checkPage(b));
    const still = retried.filter((r) => r.state !== 'ok');
    results = results.filter((r) => r.state === 'ok').concat(retried);
    bad = still;
  }

  const rec = {
    at: new Date().toISOString(),
    commit: sha.slice(0, 8),
    build: first.status,
    checked: results.length,
    ok: results.length - bad.length,
    failed: bad.map((b) => ({ path: b.path, state: b.state })),
    retried: bad.length > 0,
  };
  let db = { updated_at: '', records: [] };
  try { db = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { }
  if (!Array.isArray(db.records)) db.records = [];
  db.records.unshift(rec);
  db.records = db.records.slice(0, 300);
  const total = db.records.length;
  const failed = db.records.filter((r) => (r.failed || []).length).length;
  db.updated_at = rec.at;
  db.summary = { records: total, records_with_failures: failed, failure_rate: total ? +(failed / total * 100).toFixed(1) : 0 };
  try { fs.mkdirSync('data/health', { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(db, null, 1) + '\n', 'utf8'); } catch (e) { log('could not write ' + OUT + ': ' + e.message); }
  log('result: ' + rec.ok + '/' + rec.checked + ' page(s) live, build ' + rec.build + ', ' + OUT + ' now ' + total + ' record(s), ' + db.summary.failure_rate + '% with failures');
  if (bad.length) log('still not live: ' + bad.map((b) => b.path + ' (' + b.state + ')').join(', '));
}

main().catch((e) => { log('failed: ' + e.message); process.exit(0); });
