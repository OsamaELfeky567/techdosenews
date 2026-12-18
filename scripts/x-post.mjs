// Post a TD-Arabi article to X (@td_arabi).
//
// The posting itself lives in the Cloudflare worker that already holds every other social
// token for this site (worker/worker.js, POST /xpost): it reads the article's own og:title /
// og:description, keeps one post per URL, and talks to Buffer with the BUFFER_API_KEY worker
// secret. Nothing about X or Buffer is stored in this repo.
//
// Used two ways:
//   1. imported by scripts/notify.mjs, which runs at the end of every publish
//   2. standalone, for a manual re-post or a test:
//      node scripts/x-post.mjs --url https://td-arabi.com/news/<slug>/ [--dry-run]
//
// Never throws into the publish pipeline: a failure is logged and returned as {ok:false}.

import { pathToFileURL } from 'url';
import fs from 'node:fs';
import path from 'node:path';

// 18 Dec 2026: leave a record the daily health check can read. Without it the check had no way to
// tell whether X had posted, because the Buffer key and the post ids live only in the worker's KV.
const LEDGER = process.env.X_LEDGER || 'data/social/x-last.json';
function record(body, url) {
  try {
    const prev = (() => { try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { return {}; } })();
    const row = { at: new Date().toISOString(), url, post_id: body.post_id || null, status: body.status || null, mode: body.mode || null };
    const recent = [row, ...(Array.isArray(prev.recent) ? prev.recent : [])].slice(0, 20);
    fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
    fs.writeFileSync(LEDGER, JSON.stringify({ ...row, recent }, null, 1) + '\n');
  } catch (e) { log_safe(e); }
}
const log_safe = (e) => console.log('x-post: ledger write failed: ' + e.message);

const ENDPOINT = process.env.XPOST_ENDPOINT || 'https://td-bot.td-arabi.workers.dev/xpost';

export async function postArticleToX(article, opts = {}) {
  const log = opts.log || console.log;
  const url = (article || {}).url;
  if (!url) { log('x-post: missing url, skipped'); return { ok: false, reason: 'missing_input' }; }
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, dry_run: !!opts.dryRun }),
    });
    const body = await res.json().catch(() => ({}));
    log('x-post: ' + JSON.stringify(body).slice(0, 400));
    if (body && body.ok && !body.dry_run && !opts.dryRun) record(body, url);
    return body;
  } catch (e) {
    log('x-post error: ' + e.message);
    return { ok: false, reason: 'exception', message: e.message };
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : undefined; };
  const res = await postArticleToX({ url: arg('url') }, { dryRun: process.argv.includes('--dry-run') });
  process.exit(res && res.ok ? 0 : 1);
}
