// td-publish-keeper: an independent publish trigger that lives outside GitHub Actions and outside td-bot.
// Cron fires every 10 minutes. Inside a slot window it checks the repo (the single source of truth) and
// dispatches generate.yml only when that slot has no published article and no run is queued or running.
const REPO = 'OsamaELfeky567/techdosenews';
const SLOT_HOURS = [7, 13, 19];   // Cairo publish slots (three a day since 8 Dec)
const SLOT_MIN = 17;                          // slots start at :17
const WINDOW_MIN = 35;                        // act only inside slot+30..slot+35

const cairo = (d) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  const o = {}; for (const p of parts) o[p.type] = p.value; return o;
};

async function newestArticleTs() {
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/articles/index.json?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
  if (!r.ok) return { error: 'index ' + r.status };
  const a = await r.json();
  const ts = a.map((x) => new Date(x.date || 0).getTime()).filter((t) => t > 0);
  return { ts: ts.length ? Math.max(...ts) : 0, count: a.length };
}

async function lastRuns(token, n = 6) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/generate.yml/runs?per_page=${n}`, {
    headers: { authorization: 'Bearer ' + token, 'user-agent': 'td-publish-keeper', accept: 'application/vnd.github+json' },
  });
  if (!r.ok) return { error: 'runs ' + r.status };
  return { runs: (await r.json()).workflow_runs || [] };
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

  if (!force) {
    if (!SLOT_HOURS.includes(hour)) { out.action = 'idle: not a slot hour'; return out; }
    if (minute < SLOT_MIN + 30 || minute > SLOT_MIN + WINDOW_MIN) { out.action = 'idle: outside this layer window (slot+30..slot+35)'; return out; }
  }

  const slotStart = force ? Date.now() - 3600e3 : now.getTime() - (minute - SLOT_MIN) * 60000;
  const art = await newestArticleTs();
  if (art.error) { out.action = 'skip: cannot read the article index (' + art.error + ')'; return out; }
  out.newestArticle = new Date(art.ts).toISOString();
  if (!force && art.ts >= slotStart - 5 * 60000) { out.action = 'skip: slot already published'; return out; }

  const rr = await lastRuns(env.GH_DISPATCH_TOKEN);
  if (rr.error) { out.action = 'skip: cannot list runs (' + rr.error + ')'; return out; }
  const live = rr.runs.find((x) => x.status === 'queued' || x.status === 'in_progress');
  if (live) { out.action = 'skip: run ' + live.id + ' is ' + live.status; return out; }

  out.recent = rr.runs.slice(0, 3).map((x) => x.id + ':' + x.status + ':' + x.conclusion);
  out.dispatchStatus = await dispatch(env.GH_DISPATCH_TOKEN, !!force);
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
      return Response.json({ ok: true, cairo: p.hour + ':' + p.minute, newestArticle: art.ts ? new Date(art.ts).toISOString() : null, slotHours: SLOT_HOURS });
    }
    if (u.pathname === '/run') {
      if (u.searchParams.get('key') !== env.KEEPER_KEY) return new Response('no', { status: 403 });
      const out = await tick(env, u.searchParams.get('force') === '1');
      return Response.json(out);
    }
    return new Response('td-publish-keeper', { status: 200 });
  },
};
