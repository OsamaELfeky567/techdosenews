const https = require('https');
const fs = require('fs');
const path = require('path');

const INDEX_PATH = path.join(__dirname, '..', 'data', 'articles', 'index.json');
const STATE_PATH = path.join(__dirname, '..', 'data', 'indexnow-submitted.json');
const BASE = 'https://td-arabi.com';
const HOST = 'td-arabi.com';
const KEY = '30b3490761e54946bcce8a978d5d218c';
const KEY_LOCATION = 'https://td-arabi.com/30b3490761e54946bcce8a978d5d218c.txt';
const INDEXNOW_URL = 'https://api.indexnow.org/indexnow';
const BATCH_SIZE = 100;

// Owner decision 10 Dec 2026: submit only what is new on each run. Re-sending the whole
// catalogue every publish (1.4K URLs in 19 h) looks like spam to the search engines.
//   node scripts/submit-indexnow.js              -> new articles vs HEAD~1 (what the workflow does)
//   node scripts/submit-indexnow.js --urls a,b   -> exactly these URLs
//   node scripts/submit-indexnow.js --all        -> the whole catalogue, manual use only
const argv = process.argv.slice(2);
const flagAll = argv.includes('--all');
const urlsArgIdx = argv.indexOf('--urls');
const explicit = urlsArgIdx > -1
  ? String(argv[urlsArgIdx + 1] || '').split(/[\s,]+/).filter(Boolean)
  : String(process.env.INDEXNOW_URLS || '').split(/[\s,]+/).filter(Boolean);

const readIndex = (file) => {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(raw) ? raw : (raw.articles || []);
};
const urlOf = (a) => (a && a.path ? `${BASE}${a.path}` : a && a.id ? `${BASE}/article.html?id=${a.id}` : '');

// Which article ids have already been sent to IndexNow. Comparing ids (not commits) keeps the
// "new only" rule correct whatever order the workflow's own bot commits land in.
function readState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    return { ids: Array.isArray(s.ids) ? s.ids : [], updated: s.updated || null };
  } catch (e) {
    return { ids: [], updated: null };
  }
}
function writeState(ids) {
  const trimmed = ids.slice(-5000);
  fs.writeFileSync(STATE_PATH, JSON.stringify({ updated: new Date().toISOString(), ids: trimmed }, null, 1) + '\n');
}

function newUrls(state) {
  const done = new Set(state.ids);
  const now = readIndex(INDEX_PATH).filter((a) => a && a.status === 'published' && a.id && !done.has(a.id));
  return now.map((a) => ({ id: a.id, url: urlOf(a) })).filter((x) => x.url);
}

function submitBatch(urls) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      host: HOST,
      key: KEY,
      keyLocation: KEY_LOCATION,
      urlList: urls,
    });

    const urlObj = new URL(INDEXNOW_URL);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log(`  Submitted ${urls.length} URLs -> HTTP ${res.statusCode}`);
          resolve();
        } else {
          console.error(`  FAILED (${res.statusCode}): ${body.slice(0, 200)}`);
          reject(new Error(`IndexNow returned ${res.statusCode}`));
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

(async () => {
  const state = readState();
  let picked; // [{id, url}]
  if (flagAll) {
    picked = readIndex(INDEX_PATH).filter((a) => a && a.status === 'published').map((a) => ({ id: a.id, url: urlOf(a) }));
    console.log(`IndexNow: --all requested, ${picked.length} catalogue URLs`);
  } else if (explicit.length) {
    picked = explicit.map((u) => ({ id: '', url: u }));
    console.log(`IndexNow: ${picked.length} URL(s) given on the command line`);
  } else {
    picked = newUrls(state);
    console.log(`IndexNow: ${picked.length} article(s) not submitted before`);
  }

  // Never submit the legacy article.html?id= duplicates: they are noindex copies and teaching
  // Bing/Yandex to crawl them is what kept the real /news/<slug>-<id>/ pages out of the index.
  const byUrl = new Map();
  for (const p of picked) {
    if (!p.url || !p.url.startsWith(`${BASE}/`) || p.url.includes('/article.html')) continue;
    byUrl.set(p.url, p.id || '');
  }
  const urls = [...byUrl.keys()];
  if (!urls.length) {
    console.log('IndexNow: nothing new to submit');
    process.exit(0);
  }
  console.log(`Submitting ${urls.length} URLs in batches of ${BATCH_SIZE}...`);

  let success = 0;
  let failed = 0;
  const sentIds = [];

  for (let i = 0; i < urls.length; i += BATCH_SIZE) {
    const batch = urls.slice(i, i + BATCH_SIZE);
    try {
      await submitBatch(batch);
      success += batch.length;
      for (const u of batch) { const id = byUrl.get(u); if (id) sentIds.push(id); }
    } catch (e) {
      failed += batch.length;
      console.error(`  Batch ${i / BATCH_SIZE + 1} failed: ${e.message}`);
    }
  }

  if (sentIds.length) writeState([...state.ids, ...sentIds]);

  if (failed === 0) {
    console.log(`IndexNow: All ${success} URLs submitted successfully`);
    process.exit(0);
  } else {
    console.error(`IndexNow: ${success} OK, ${failed} FAILED`);
    process.exit(1);
  }
})().catch((e) => {
  console.error('IndexNow fatal:', e.message);
  process.exit(1);
});
