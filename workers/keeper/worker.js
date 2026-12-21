// td-publish-keeper: an independent publish trigger that lives outside GitHub Actions and outside td-bot.
// Cron fires every 10 minutes. Inside a slot window it checks the repo (the single source of truth) and
// dispatches generate.yml only when that slot has no published article and no run is queued or running.
import { newestAgeMinutes } from '../../worker/publish-pace.js';

const REPO = 'OsamaELfeky567/techdosenews';
// 20 Dec 2026 (owner via main): the day's six articles are spread across 07:00-21:00, so this layer can no
// longer act on three fixed hours. It is now a safety net for the plan: it dispatches only when the day has
// fewer articles than the plan had planned by now, and only 20+ minutes after that planned time, so td-bot
// always gets the first attempt and this layer never pulls a publish forward.
const SLOT_MIN = 17;                          // kept for /health output only
const LATE_MIN = 20;                          // wait this long after a planned time before stepping in
const GIVE_UP_MIN = 150;                      // stop retrying a planned time this long after it

const cairo = (d) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  const o = {}; for (const p of parts) o[p.type] = p.value; return o;
};

async function newestArticleTs() {
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/articles/index.json?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
  if (!r.ok) return { error: 'index ' + r.status };
  const a = await r.json();
  const ts = a.map((x) => new Date(x.date || 0).getTime()).filter((t) => t > 0);
  return { ts: ts.length ? Math.max(...ts) : 0, count: a.length, index: a };
}

async function lastRuns(token, n = 6) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/generate.yml/runs?per_page=${n}`, {
    headers: { authorization: 'Bearer ' + token, 'user-agent': 'td-publish-keeper', accept: 'application/vnd.github+json' },
  });
  if (!r.ok) return { error: 'runs ' + r.status };
  return { runs: (await r.json()).workflow_runs || [] };
}

// Owner via main, 21 Dec 2026: two producer runs 72 seconds apart lost an article, because the GitHub runs
// list lags a fresh dispatch. This worker and td-bot share one KV lock, written the moment a run is dispatched.
const GEN_LOCK_MIN = 9;
async function genLockAge(env) {
  try {
    const v = env.SUBS && await env.SUBS.get('gen:lock');
    if (!v) return null;
    const age = (Date.now() - Number(v)) / 60000;
    return age < GEN_LOCK_MIN ? Math.max(0, Math.round(age)) : null;
  } catch (e) { return null; }
}
async function genLockSet(env) {
  try { if (env.SUBS) await env.SUBS.put('gen:lock', String(Date.now()), { expirationTtl: 1800 }); } catch (e) {}
}

async function dispatch(token, forceInput) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/generate.yml/dispatches`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'user-agent': 'td-publish-keeper', accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { via: 'keeper', ...(forceInput ? { force: '1' } : {}) } }),
  });
  return r.status;
}

async function tick(env, force) {
  const now = new Date();
  const p = cairo(now);
  const hour = +p.hour, minute = +p.minute;
  const out = { at: now.toISOString(), cairo: p.hour + ':' + p.minute, action: null };

  const nowMin = hour * 60 + minute;
  if (!force) {
    // Event driven (owner, 20 Dec 23:54): this layer only steps in when nothing has published for a while,
    // so td-bot always gets the first attempt and no schedule is imposed.
    if (minute % 10 > 4) { out.action = 'idle: not its tick'; return out; }
  }

  const art = await newestArticleTs();
  if (art.error) { out.action = 'skip: cannot read the article index (' + art.error + ')'; return out; }
  out.newestArticle = new Date(art.ts).toISOString();
  if (!force) {
    const age = newestAgeMinutes(art.index);
    out.newestAgeMin = age;
    if (age != null && age < 30) { out.action = 'skip: an article landed ' + age + ' minutes ago'; return out; }
  }

  const held = await genLockAge(env);
  if (held !== null) { out.action = 'skip: producer lock held (' + held + ' min)'; return out; }

  const rr = await lastRuns(env.GH_DISPATCH_TOKEN);
  if (rr.error) { out.action = 'skip: cannot list runs (' + rr.error + ')'; return out; }
  const live = rr.runs.find((x) => x.status === 'queued' || x.status === 'in_progress');
  if (live) { out.action = 'skip: run ' + live.id + ' is ' + live.status; return out; }

  out.recent = rr.runs.slice(0, 3).map((x) => x.id + ':' + x.status + ':' + x.conclusion);
  out.dispatchStatus = await dispatch(env.GH_DISPATCH_TOKEN, !!force);
  if (out.dispatchStatus === 204) await genLockSet(env);
  out.action = out.dispatchStatus === 204 ? 'dispatched' : 'dispatch failed ' + out.dispatchStatus;
  return out;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env, false).then((r) => console.log('keeper:', JSON.stringify(r))).catch((e) => console.log('keeper failed:', e.message)));
  },
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/health') {
      const art = await newestArticleTs();
      const p = cairo(new Date());
      return Response.json({ ok: true, cairo: p.hour + ':' + p.minute, newestArticle: art.ts ? new Date(art.ts).toISOString() : null, mode: 'event-driven' });
    }
    if (u.pathname === '/run') {
      if (u.searchParams.get('key') !== env.KEEPER_KEY) return new Response('no', { status: 403 });
      const out = await tick(env, u.searchParams.get('force') === '1');
      return Response.json(out);
    }
    return new Response('td-publish-keeper', { status: 200 });
  },
};

// This bundle shares worker/publish-pace.js with td-bot: a change to the plan or the cap must redeploy this
// worker too, or the safety net keeps the old schedule (20 Dec 2026).
