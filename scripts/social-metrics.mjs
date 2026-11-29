// Daily numbers snapshot for FB / IG / Telegram, stored in the worker KV, compared with the baseline taken before the Reels/Stories plan.
// Usage: node scripts/social-metrics.mjs --baseline | --report     (tokens are read from the vault files, never printed)
import fs from 'node:fs';
const V = '/home/sandbox/.vault/';
const rd = n => fs.readFileSync(V + n + '/password', 'utf8').trim();
const FB = rd('facebook-page-token-td-d892cc'), CF = rd('cloudflare-api-token-td-bot-e43d1e');
const G = 'https://graph.facebook.com/v21.0/', P = '994129860452027', IG = '17841414476167218', W = 'https://td-bot.td-arabi.workers.dev';
const ACC = 'bf3f4d5c30022c3f7e41d61eb08c90c5', NS = 'a075f1b2d78941188cde4af2c31a2354';
const j = async u => (await fetch(u)).json().catch(() => ({}));
const kvGet = async k => { const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/storage/kv/namespaces/${NS}/values/${k}`, { headers: { authorization: 'Bearer ' + CF } }); return r.ok ? r.json() : null; };
const kvPut = (k, v) => fetch(`https://api.cloudflare.com/client/v4/accounts/${ACC}/storage/kv/namespaces/${NS}/values/${k}`, { method: 'PUT', headers: { authorization: 'Bearer ' + CF }, body: JSON.stringify(v) });
const cairo = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
const today = cairo(new Date()), yest = cairo(new Date(Date.now() - 864e5));
const sum = a => a.reduce((x, y) => x + (y || 0), 0);
async function snap() {
  const st = await j(W + '/stats');
  const s = Math.floor(Date.now() / 1000) - 8 * 86400, u = Math.floor(Date.now() / 1000);
  const igReach = await j(`${G}${IG}/insights?metric=reach&period=day&since=${s}&until=${u}&access_token=${FB}`);
  const days = Object.fromEntries((igReach.data?.[0]?.values || []).map(v => [v.end_time.slice(0, 10), v.value]));
  const tv = async (m, since) => (await j(`${G}${IG}/insights?metric=${m}&period=day&metric_type=total_value&since=${since}&until=${u}&access_token=${FB}`)).data?.[0]?.total_value?.value ?? null;
  const d1 = u - 86400, d7 = u - 7 * 86400;
  const last = await j(W + '/videolast');
  const slots = {};
  for (const [k, v] of Object.entries(last)) {
    if (!v || v.date !== today) continue;
    const o = { ig: null, fb: v.fb ? 'posted' : v.fb_error ? 'fb error' : null };
    if (v.ig) { const m = await j(`${G}${v.ig}/insights?metric=reach,views&access_token=${FB}`); const g = n => m.data?.find(x => x.name === n)?.values?.[0]?.value; o.ig = { reach: g('reach') ?? null, views: g('views') ?? null }; }
    slots[k] = o;
  }
  const fbp = await j(`${G}${P}?fields=followers_count&access_token=${FB}`);
  return { date: today, at: new Date().toISOString(),
    fb: { followers: fbp.followers_count ?? st.facebook?.followers, posts_24h: st.facebook?.posts?.last_24h, reactions_7d: st.facebook?.reactions_on_posts?.last_7d, comments_7d: st.facebook?.comments?.last_7d, shares: st.facebook?.shares_on_posts },
    ig: { followers: st.instagram?.followers, media: st.instagram?.media_count, reach_today: days[today] ?? null, reach_yesterday: days[yest] ?? null, reach_7d: sum(Object.values(days).slice(-7)), views_1d: await tv('views', d1), views_7d: await tv('views', d7) },
    tg: { members: st.telegram?.members }, slots };
}
const mode = process.argv[2];
const now = await snap();
if (mode === '--baseline') { await kvPut('metrics-baseline', now); console.log('baseline saved', JSON.stringify(now)); }
else {
  const base = await kvGet('metrics-baseline'), prev = await kvGet('metrics-' + yest);
  await kvPut('metrics-' + today, now);
  console.log(JSON.stringify({ now, yesterday: prev, baseline: base }, null, 1));
}
