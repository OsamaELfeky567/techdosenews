#!/usr/bin/env node
// TD-Arabi daily platform health check (owner via main, 18 Dec 2026).
//
// One question per platform: did today's expected post go out? If not, repair it here when the
// repair is free and safe (re-post through the worker's own endpoints, or dispatch the workflow
// that owns that slot). Whatever cannot be repaired is written down with the reason.
//
// Output: data/health/latest.json (machine + human readable) and one appended row in
// docs/HEALTH-LOG.md. Both are committed by .github/workflows/health-check.yml, so the record
// is readable at https://td-arabi.com/data/health/latest.json and in the repo.
//
// Read-only sources: data/articles/index.json, data/videos.json, the td-bot worker's public
// /stats, the public Telegram channel preview, and the YouTube Data API.
// Repairs: POST /tgpost, POST /fbpost (both idempotent per article URL), dispatch carousel.yml.
//
// Env: GITHUB_TOKEN (contents+actions write), YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN
//      (optional: only for the YouTube channel reads; skipped when missing).

import fs from 'node:fs';
import path from 'node:path';

const REPO = 'OsamaELfeky567/techdosenews';
const W = 'https://td-bot.td-arabi.workers.dev';
const SITE = 'https://td-arabi.com';
const TG_CHANNEL = 'TDArabi_News';
const YT_STICKMAN = 'UCOvbtKmi6YOa1bHOCdXRIIA';
const YT_TD = 'UCCwdA7MxZ_O1vhlrem2j6zA';
const OUT_DIR = 'data/health';
const OUT_FILE = path.join(OUT_DIR, 'latest.json');
const LOG_FILE = 'data/health/HEALTH-LOG.md';
const HOUR = 3600e3;

const now = new Date();
const cairo = (d = now) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const o = {}; for (const x of p) o[x.type] = x.value; return o;
};
const c = cairo();
const TODAY = `${c.year}-${c.month}-${c.day}`;
const CAIRO_NOW = `${c.hour}:${c.minute}`;
const hrs = (iso) => { const t = Date.parse(iso || ''); return isNaN(t) ? null : Math.round(((now - t) / HOUR) * 10) / 10; };
const log = (...a) => console.log('[health]', ...a);

// ---- 1. the site: an article published in the last 12 hours ----
async function checkSite() {
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/articles/index.json?t=${Date.now()}`);
  if (!r.ok) return { key: 'site', ok: false, reason: 'article index unreadable (HTTP ' + r.status + ')', repair: null };
  const idx = await r.json();
  const dates = idx.map((a) => a.date).filter(Boolean).sort();
  const newest = dates[dates.length - 1] || null;
  const age = hrs(newest);
  const dayOf = (iso) => { const d = new Date(iso); if (isNaN(d)) return null; const p = cairo(d); return `${p.year}-${p.month}-${p.day}`; };
  const yp = cairo(new Date(now.getTime() - 86400e3));
  const YESTERDAY = `${yp.year}-${yp.month}-${yp.day}`;
  const todayCount = idx.filter((a) => dayOf(a.date) === TODAY).length;
  const last24 = idx.filter((a) => { const t = Date.parse(a.date); return !isNaN(t) && now - t < 86400e3; }).length;
  const yest = idx.filter((a) => dayOf(a.date) === YESTERDAY).length;
  const ok = age != null && age < 12;
  return {
    key: 'site', ok, newest, age_hours: age, today: todayCount, yesterday: yest, last_24h: last24, target_per_day: '3-4', total: idx.length,
    newest_url: newest ? (idx.filter((a) => a.date === newest)[0] || {}).techdose_link || null : null,
    reason: ok ? null : `no article published in the last 12h (newest is ${age}h old)`,
    repair: ok ? null : 'generate.yml is dispatched by the td-bot worker every 40 minutes; nothing to do here',
  };
}

// ---- 2. Telegram: a channel post in the last 12 hours ----
async function checkTelegram(site) {
  let posts = [];
  try {
    const r = await fetch(`https://t.me/s/${TG_CHANNEL}?t=${Date.now()}`, { headers: { 'user-agent': 'Mozilla/5.0 (td-arabi-health)' } });
    const html = await r.text();
    posts = [...html.matchAll(/<time[^>]*datetime="([^"]+)"/g)].map((m) => m[1]).sort();
  } catch (e) {
    return { key: 'telegram', ok: false, reason: 'channel preview unreadable: ' + e.message, repair: null };
  }
  if (!posts.length) return { key: 'telegram', ok: false, reason: 'channel preview returned no posts', repair: null };
  const newest = posts[posts.length - 1];
  const age = hrs(newest);
  const ok = age != null && age < 12;
  const out = { key: 'telegram', ok, newest, age_hours: age, posts_on_page: posts.length, repair: null,
    reason: ok ? null : `no channel post in the last 12h (newest is ${age}h old)` };
  // Repair: the newest article was never announced -> post it through the worker (idempotent per URL).
  if (!ok && site && site.newest_url) {
    try {
      const res = await fetch(W + '/tgpost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: site.newest_url }) });
      const j = await res.json().catch(() => ({}));
      out.repair = { action: 'tgpost', url: site.newest_url, status: res.status, ok: !!j.ok, detail: j.skipped || j.error || (j.message_id ? 'message ' + j.message_id : '') };
    } catch (e) { out.repair = { action: 'tgpost', ok: false, detail: e.message }; }
  }
  return out;
}

// ---- 3. Facebook: a page post in the last 24 hours ----
async function checkFacebook(site) {
  let s = null;
  try { const r = await fetch(W + '/stats?t=' + Date.now()); s = await r.json(); }
  catch (e) { return { key: 'facebook', ok: false, reason: 'worker /stats unreadable: ' + e.message, repair: null }; }
  const fb = (s && s.facebook) || {};
  const posts = fb.posts || {};
  const ok = (posts.last_24h || 0) > 0;
  const out = { key: 'facebook', ok, last_24h: posts.last_24h ?? null, last_7d: posts.last_7d ?? null, followers: fb.followers ?? null, repair: null,
    reason: ok ? null : 'no Facebook page post in the last 24h' };
  if (!ok && site && site.newest_url) {
    try {
      const res = await fetch(W + '/fbpost', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: site.newest_url }) });
      const j = await res.json().catch(() => ({}));
      out.repair = { action: 'fbpost', url: site.newest_url, status: res.status, ok: !!j.ok, detail: j.skipped || j.error || j.id || '' };
    } catch (e) { out.repair = { action: 'fbpost', ok: false, detail: e.message }; }
  }
  return out;
}

// ---- 4. Instagram: the nightly carousel ----
async function checkInstagram() {
  let s = null;
  try { const r = await fetch(W + '/stats?t=' + Date.now()); s = await r.json(); }
  catch (e) { return { key: 'instagram', ok: false, reason: 'worker /stats unreadable: ' + e.message, repair: null }; }
  const ig = (s && s.instagram) || {};
  const last = ig.last_carousel || {};
  const age = last.date ? hrs(last.at || (last.date + 'T18:45:00Z')) : null;
  const ok = !!last.ok && age != null && age < 30;
  const out = { key: 'instagram', ok, last_carousel: last.date || null, last_status: last.status || null, permalink: last.permalink || null, followers: ig.followers ?? null, repair: null,
    reason: ok ? null : 'no Instagram carousel in the last 30h' };
  if (!ok) {
    out.repair = await dispatch('carousel.yml');
  }
  return out;
}

// ---- 5. X: no read path from here ----
async function checkX() {
  // scripts/x-post.mjs writes data/social/x-last.json after every successful Buffer post, because the
  // Buffer key and the post ids live only in the worker. A post per article, so a stale record means X
  // has stopped taking articles.
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/social/x-last.json?t=${Date.now()}`);
    if (!r.ok) return { key: 'x', ok: null, measured: false, reason: 'no X record yet (data/social/x-last.json is missing; it appears after the first post through the new ledger)', repair: null };
    const j = await r.json();
    const age = hrs(j.at);
    const ok = age != null && age < 26;
    return { key: 'x', ok, measured: true, last_at: j.at || null, last_url: j.url || null, age_hours: age, posts_recorded: Array.isArray(j.recent) ? j.recent.length : 1,
      reason: ok ? null : `no X post in the last 26h (last is ${age}h old)`,
      repair: ok ? null : 'check BUFFER_API_KEY in the td-bot worker and the Buffer free-plan queue' };
  } catch (e) {
    return { key: 'x', ok: null, measured: false, reason: 'X record unreadable: ' + e.message, repair: null };
  }
}

// ---- 6. YouTube (TD): the nightly news roundup video ----
async function checkYoutubeTd() {
  let v = [];
  try { v = JSON.parse(fs.readFileSync('data/videos.json', 'utf8')); } catch (e) { return { key: 'youtube_td', ok: false, reason: 'data/videos.json unreadable', repair: null }; }
  if (!Array.isArray(v) || !v.length) return { key: 'youtube_td', ok: false, reason: 'no videos in the library', repair: null };
  const newest = v.map((x) => x.date).filter(Boolean).sort().pop();
  const age = newest ? hrs(newest + 'T19:30:00Z') : null;
  const ok = age != null && age < 36;
  return { key: 'youtube_td', ok, last_date: newest || null, age_hours: age, count: v.length,
    reason: ok ? null : 'no news video in the last 36h (the evening roundup slot is empty)',
    repair: ok ? null : 'news-video.yml is dispatched by the td-bot worker at 21:30 Cairo; nothing to do here' };
}

// ---- 7. TikTok ----
function checkTikTok() {
  // The account exists (@tdarabi, 3 videos) but the upload is done by hand through the browser:
  // there is no token and no API path, so nothing here can confirm today's upload.
  return { key: 'tiktok', ok: null, measured: false, exists: true,
    reason: 'the account exists (@tdarabi) but the upload is manual through the browser - no token, no API path, so today\'s post cannot be confirmed from here',
    repair: 'needs a free automated route (or the browser upload stays a daily manual step)' };
}

// ---- 8. Stickman: the last episode that actually went public ----
async function ytToken() {
  const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;
  if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) return null;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  });
  const j = await r.json().catch(() => ({}));
  return j.access_token || null;
}
async function uploadsOf(channelId, token, n = 5) {
  const playlist = 'UU' + channelId.slice(2);
  const r = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=${n}&playlistId=${playlist}`, { headers: { authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
  return (j.items || []).map((it) => ({
    title: (it.snippet && it.snippet.title) || '',
    published: (it.snippet && it.snippet.publishedAt) || null,
  }));
}
async function checkStickman() {
  const token = await ytToken();
  if (!token) return { key: 'stickman', ok: null, measured: false, reason: 'YouTube credentials are not set in this workflow', repair: null };
  try {
    const up = await uploadsOf(YT_STICKMAN, token, 5);
    if (!up.length) return { key: 'stickman', ok: false, measured: true, reason: 'the channel returned no uploads', repair: null };
    const newest = up[0];
    const age = hrs(newest.published);
    // the schedule is a long video every day at 19:00 Cairo and a Short at 10:00
    const ok = age != null && age < 26;
    return {
      key: 'stickman', ok, measured: true, newest_title: newest.title, newest_published: newest.published, age_hours: age,
      recent: up.slice(0, 3).map((u) => u.published),
      reason: ok ? null : `no new upload in the last 26h (newest is ${age}h old) - the daily 19:00 slot looks empty`,
      repair: ok ? null : 'needs Osama/Instinct: schedule the next episode in YouTube Studio (a scheduled slot is not visible to this check)',
      note: 'scheduled (private/upcoming) videos are not visible here; this reads what is already public',
    };
  } catch (e) {
    return { key: 'stickman', ok: null, measured: false, reason: 'YouTube read failed: ' + e.message, repair: null };
  }
}

// ---- 8b. volume: 3-4 quality articles a day is the owner's target for AdSense ----
// Owner via main, 18 Dec 2026: 1-3 a day is the chosen direction (quality over quantity) and the slot
// gate that produces it stays. What must not happen is quietly sliding under 3. This says so out loud,
// with the number of publish runs in the same window so a thin day can be read against its cause.
async function checkVolume(site) {
  const target = 3;
  const n = site.last_24h || 0;
  const ok = n >= target;
  let runs = null;
  try {
    const token = process.env.GITHUB_TOKEN;
    const since = now.getTime() - 86400e3;
    let total = 0, failed = 0, empty = 0;
    for (const wf of ['generate.yml', 'trend-desk.yml']) {
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${wf}/runs?per_page=60`, {
        headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'user-agent': 'td-arabi-health' },
      });
      const j = await r.json().catch(() => ({}));
      for (const run of (j.workflow_runs || [])) {
        if (Date.parse(run.created_at) < since) continue;
        total++;
        if (run.conclusion === 'failure') failed++;
      }
    }
    runs = { total, failed };
  } catch (e) { runs = { error: e.message }; }
  return {
    key: 'volume', ok, last_24h: n, target: '3-4', runs_24h: runs,
    reason: ok ? null : `only ${n} article(s) in the last 24h against the 3-4 target`
      + (runs && !runs.error ? ` (${runs.total} publish runs in that window, ${runs.failed} failed)` : ''),
    repair: ok ? null : 'read the publish runs for the cause: Gemini 503/429, no candidate past the quality gates, or the slot gate',
  };
}

// ---- 8c. what the pipeline refused today (data/health/candidates.json) ----
// Written by scripts/record-candidates.mjs from each publish run's log. It is the answer to "is
// QUESTION_ONLY costing us stories?" - kept vs dropped, and the reasons the quality gates gave.
async function candidatesSummary() {
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/health/candidates.json?t=${Date.now()}`);
    if (!r.ok) return null;
    const j = await r.json();
    const yp = cairo(new Date(now.getTime() - 86400e3));
    const yKey = `${yp.year}-${yp.month}-${yp.day}`;
    const d = (j.days && (j.days[TODAY] || j.days[yKey])) || null;
    if (!d) return null;
    const q = (d.question_only || []).reduce((a, x) => ({ kept: a.kept + x.kept, dropped: a.dropped + x.dropped }), { kept: 0, dropped: 0 });
    const top = Object.entries(d.counts || {}).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} x${v}`);
    const ai = Object.entries(d.ai_failures || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} x${v}`);
    return { day: d === (j.days && j.days[TODAY]) ? TODAY : yKey, runs: d.runs || 0, question_only: q, top_rejections: top, ai_failures: ai, statuses: d.statuses || {} };
  } catch (e) { return { error: e.message }; }
}

// ---- 8d. can the pipeline read our own pages? ----
// 18 Dec 2026: Cloudflare's Bot fight mode started answering 403 to the worker and to every script that
// read an article page, which silently killed per-article posts on Telegram, Facebook and X for over an
// hour. Nothing in the check noticed. This probe reads the newest article the same way the pipeline does.
async function checkPageRead(site) {
  const url = site && site.newest_url;
  if (!url) return { key: 'page_read', ok: null, measured: false, reason: 'no article URL to probe' };
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'td-arabi-health' } });
    const ok = r.ok;
    return {
      key: 'page_read', ok, status: r.status, url,
      reason: ok ? null : `the site answered ${r.status} to a plain request - every per-article post fails behind this`,
      repair: ok ? null : 'check the zone: Bot fight mode / a WAF challenge on td-arabi.com',
    };
  } catch (e) {
    return { key: 'page_read', ok: false, reason: 'page fetch failed: ' + e.message, repair: null };
  }
}

// ---- 9. the worker itself: everything above depends on it ----
// td-bot is the only scheduler left (GitHub's cron is dead in this repo), so a dead worker means
// nothing publishes anywhere and no alert would say so. /health answers, /stats carries the time
// of the last stats refresh; a stale timestamp means the cron has stopped ticking.
async function checkWorker() {
  try {
    const h = await fetch(W + '/health', { headers: { 'user-agent': 'td-arabi-health' } });
    const hj = await h.json().catch(() => ({}));
    if (!h.ok || hj.ok !== true) return { key: 'worker', ok: false, reason: 'the worker did not answer /health (HTTP ' + h.status + ')', repair: null };
    let age = null;
    try { const s = await (await fetch(W + '/stats?t=' + Date.now())).json(); age = hrs(s && s.updated); } catch (e) {}
    const ok = age == null ? true : age < 2.5;
    return {
      key: 'worker', ok, stats_age_hours: age,
      reason: ok ? null : `the worker answers but its cron looks stopped (stats last refreshed ${age}h ago)`,
      repair: ok ? null : 'needs Osama/Instinct: check the td-bot worker in the Cloudflare dashboard',
    };
  } catch (e) {
    return { key: 'worker', ok: false, reason: 'the worker is unreachable: ' + e.message, repair: 'needs Osama/Instinct: the Cloudflare worker is down - nothing publishes while it is' };
  }
}

// ---- repair helper: dispatch a workflow ----
async function dispatch(wf) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return { action: 'dispatch ' + wf, ok: false, detail: 'no GITHUB_TOKEN' };
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${wf}/dispatches`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'user-agent': 'td-arabi-health', 'content-type': 'application/json' },
      body: JSON.stringify({ ref: 'main' }),
    });
    return { action: 'dispatch ' + wf, status: r.status, ok: r.status === 204 };
  } catch (e) { return { action: 'dispatch ' + wf, ok: false, detail: e.message }; }
}

// ---- run ----
const site = await checkSite();
const results = [site];
results.push(await checkTelegram(site));
results.push(await checkFacebook(site));
results.push(await checkInstagram());
results.push(await checkX());
results.push(await checkYoutubeTd());
results.push(checkTikTok());
results.push(await checkStickman());
results.push(await checkVolume(site));
results.push(await checkPageRead(site));

// ---- AI budget (owner via main, 18 Dec 2026) ----
// The day's AI calls are a pool shared by every run. This is the number the owner asked for in the daily
// report: how much of the pool is spent, and how many runs stood down waiting for it instead of failing.
{
  let b = {};
  try { b = JSON.parse(fs.readFileSync('data/ai-budget.json', 'utf8')); } catch (e) { b = {}; }
  const budget = +(b.budget || 300);
  const calls = +(b.calls || 0);
  const deferred = +(b.deferred_runs || 0);
  const today = new Date(Date.now() + 120 * 60000).toISOString().slice(0, 10);
  const fresh = b.day === today;
  results.push({
    key: 'ai_budget',
    ok: fresh ? calls < budget : true,
    measured: fresh,
    calls: fresh ? calls : 0,
    budget,
    deferred_runs: fresh ? deferred : 0,
    reason: fresh ? (calls + '/' + budget + ' AI calls used today, ' + deferred + ' run(s) deferred for quota') : 'no budget record for today yet',
    repair: null,
  });
}
results.push(await checkWorker());

const broken = results.filter((r) => r.ok === false);
const unmeasured = results.filter((r) => r.ok === null);
const repaired = results.filter((r) => r.repair && r.repair.ok === true);
const overall = broken.length === 0 ? 'ok' : (site.ok ? 'degraded' : 'broken');

const alerts = broken.map((r) => `${r.key}: ${r.reason}` + (r.repair && r.repair.ok ? ' (repaired)' : ''));
const candidates = await candidatesSummary();
const report = {
  date: TODAY,
  checked_at: now.toISOString(),
  cairo_time: CAIRO_NOW,
  overall,
  summary: `${results.length - broken.length - unmeasured.length}/${results.length} platforms published on time`
    + (broken.length ? `, ${broken.length} down` : '') + (unmeasured.length ? `, ${unmeasured.length} not measurable` : ''),
  repaired: repaired.map((r) => r.key),
  alerts,
  candidates,
  platforms: Object.fromEntries(results.map((r) => [r.key, r])),
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 1) + '\n');

// one row per day in a markdown log the owner can read straight from the repo
const mark = (v) => (v === true ? '✅' : v === false ? '❌' : '➖');
const workerNote = report.platforms.worker && report.platforms.worker.ok === false ? 'الووركر: ' + report.platforms.worker.reason + ' | ' : '';
const row = `| ${TODAY} ${CAIRO_NOW} | ${mark(site.ok)} | ${mark(report.platforms.telegram.ok)} | ${mark(report.platforms.facebook.ok)} | ${mark(report.platforms.instagram.ok)} | ${mark(report.platforms.youtube_td.ok)} | ${mark(report.platforms.stickman.ok)} | ${mark(report.platforms.x.ok)} | ${mark(report.platforms.tiktok.ok)} | ${workerNote}${repaired.length ? 'repaired: ' + repaired.map((r) => r.key).join(', ') : (broken.length ? broken.map((r) => r.key + ' (' + r.reason + ')').join('; ') : '-')} |`;
const HEAD = [
  '# TD بالعربي - الفحص اليومي للمنصات',
  '',
  'سطر واحد كل يوم ٧ الصبح (القاهرة). ✅ نشر في وقته، ❌ واقف، ➖ مفيش طريقة للقياس.',
  'التفاصيل الكاملة: [data/health/latest.json](../data/health/latest.json)',
  '',
  '| التاريخ | الموقع | تيليجرام | فيسبوك | إنستجرام | يوتيوب (الموجز) | ستيكمان | X | تيك توك | الحالة / الإصلاح |',
  '|---|---|---|---|---|---|---|---|---|---|',
].join('\n');
let logBody = '';
try { logBody = fs.readFileSync(LOG_FILE, 'utf8'); } catch (e) { logBody = HEAD + '\n'; }
if (!logBody.includes('| التاريخ |')) logBody = HEAD + '\n';
if (!logBody.includes(`| ${TODAY} `)) logBody = logBody.replace(/\s*$/, '\n') + row + '\n';
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
fs.writeFileSync(LOG_FILE, logBody);

for (const r of results) log(r.key.padEnd(11), r.ok === true ? 'OK' : r.ok === false ? 'DOWN' : 'n/a', r.reason || '', r.repair && r.repair.ok ? '-> repaired' : '');
log('overall:', overall, '|', report.summary);
if (alerts.length) { log('RED:'); for (const a of alerts) log('  -', a); } else log('RED: none');
log('written:', OUT_FILE, 'and', LOG_FILE);
