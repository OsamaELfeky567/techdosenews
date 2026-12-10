// Post a TD-Arabi article to X (@td_arabi) through the Buffer API.
//
// Why Buffer: X's own API needs a paid tier for posting, while Buffer's free plan
// (10 posts in a channel's queue, API included) covers what we need. The Buffer
// API key lives in the repo secret BUFFER_API_KEY and nowhere else.
//
// Used two ways:
//   1. imported by scripts/notify.mjs, which runs at the end of every publish
//      (postArticleToX({url,title,summary,id}))
//   2. standalone, for a manual re-post or a test:
//      node scripts/x-post.mjs --url https://td-arabi.com/news/<slug>/ --title "..." [--summary "..."] [--dry-run]
//
// Nothing here throws into the publish pipeline: a Buffer outage must never fail
// a publish. Every failure is logged and reported as {ok:false}.

import { pathToFileURL } from 'url';

const API = 'https://api.buffer.com';
const X_URL_WEIGHT = 23;   // X counts every link as 23 characters, however long it is
const MAX_TEXT = 275;      // 280 minus a safety margin

async function gql(query, variables = {}) {
  const key = process.env.BUFFER_API_KEY;
  if (!key) throw new Error('BUFFER_API_KEY is not set');
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    const msg = (body.errors || []).map(e => e.message).join('; ') || 'HTTP ' + res.status;
    const err = new Error('Buffer API: ' + msg);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body.data;
}

// title, a blank line, as much of the summary as fits, then the link
export function composePost(title, summary, url) {
  let t = String(title || '').replace(/\s+/g, ' ').trim();
  let s = String(summary || '').replace(/\s+/g, ' ').trim();
  let room = MAX_TEXT - X_URL_WEIGHT - 2;            // 2 for the newlines before the link
  if (t.length > room) t = t.slice(0, Math.max(0, room - 1)).trim() + '…';
  room -= t.length;
  let out = t;
  if (s && room > 60) {
    const sMax = Math.min(s.length, room - 2);
    out += '\n\n' + (s.length > sMax ? s.slice(0, sMax - 1).trim() + '…' : s);
  }
  return out + '\n\n' + url;
}

async function findOrgAndChannel() {
  const data = await gql(`query { account { organizations { id name } } }`);
  const orgs = data?.account?.organizations || [];
  if (!orgs.length) throw new Error('no Buffer organization on this account');
  const org = orgs[0];
  const chans = await gql(
    `query ($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name displayName service isQueuePaused } }`,
    { org: org.id }
  );
  const list = chans?.channels || [];
  // X shows up as "twitter" in Buffer's service field; accept either spelling
  const x = list.find(c => /^(twitter|x)$/i.test(String(c.service || '')) || /x\.com|twitter/i.test(String(c.name || '') + ' ' + String(c.displayName || '')));
  if (!x) throw new Error('no X channel connected in Buffer (channels: ' + list.map(c => c.service + ':' + c.name).join(', ') + ')');
  return { org, channel: x, channels: list };
}

async function alreadyPosted(orgId, channelId, url) {
  const slug = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/\/+$/, '');
  const data = await gql(
    `query ($org: OrganizationId!, $ch: [ChannelId!]) {
       posts(input: { organizationId: $org, filter: { channelIds: $ch } }) {
         edges { node { id text status createdAt } }
       }
     }`,
    { org: orgId, ch: [channelId] }
  );
  const nodes = (data?.posts?.edges || []).map(e => e.node);
  const hit = nodes.find(n => String(n.text || '').includes(slug));
  return hit || null;
}

// The free plan allows 10 scheduled posts per channel. When the queue is full we
// still publish the article, but send it now instead of queueing it, so a busy
// day never silently drops the X post.
async function queueState(channelId) {
  try {
    const data = await gql(
      `query ($ch: [ChannelId!]) { dailyPostingLimits(input: { channelIds: $ch }) { channelId isAtLimit scheduled } }`,
      { ch: [channelId] }
    );
    const row = (data?.dailyPostingLimits || []).find(r => r.channelId === channelId);
    return row || null;
  } catch (e) {
    return null;   // limits query is a nicety, never a blocker
  }
}

export async function postArticleToX(article, opts = {}) {
  const log = opts.log || console.log;
  const { url, title, summary } = article || {};
  if (!url || !title) { log('x-post: missing url or title, skipped'); return { ok: false, reason: 'missing_input' }; }
  const text = composePost(title, summary, url);
  if (opts.dryRun) { log('x-post DRY RUN text:\n' + text); return { ok: true, dryRun: true, text }; }

  try {
    const { org, channel } = await findOrgAndChannel();
    log(`x-post: channel ${channel.name || channel.displayName} (${channel.service}) ${channel.id}${channel.isQueuePaused ? ' [QUEUE PAUSED]' : ''}`);

    const dup = await alreadyPosted(org.id, channel.id, url);
    if (dup) { log(`x-post: already posted as ${dup.id} (${dup.status}), skipped`); return { ok: true, skipped: 'duplicate', postId: dup.id }; }

    const limits = await queueState(channel.id);
    const mode = limits?.isAtLimit ? 'shareNow' : 'addToQueue';
    log(`x-post: mode=${mode}` + (limits ? ` (queue scheduled=${limits.scheduled} atLimit=${limits.isAtLimit})` : ''));

    const data = await gql(
      `mutation ($input: CreatePostInput!) {
         createPost(input: $input) {
           ... on PostActionSuccess { post { id text status dueAt } }
           ... on MutationError { message }
         }
       }`,
      { input: { channelId: channel.id, text, schedulingType: 'automatic', mode } }
    );
    const out = data?.createPost;
    if (out?.message) { log('x-post: Buffer rejected the post: ' + out.message); return { ok: false, reason: 'mutation_error', message: out.message }; }
    const post = out?.post;
    log(`x-post: created ${post?.id} status=${post?.status} dueAt=${post?.dueAt || '-'} mode=${mode}`);
    return { ok: true, postId: post?.id, status: post?.status, dueAt: post?.dueAt, mode, text };
  } catch (e) {
    log('x-post error: ' + e.message);
    return { ok: false, reason: 'exception', message: e.message };
  }
}

// standalone CLI
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : undefined; };
  const res = await postArticleToX(
    { url: arg('url'), title: arg('title'), summary: arg('summary') },
    { dryRun: process.argv.includes('--dry-run') }
  );
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : 1);
}
