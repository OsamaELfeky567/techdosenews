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
