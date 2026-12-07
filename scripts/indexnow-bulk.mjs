// Bulk IndexNow submission for every URL in the live article sitemap.
// Manual only: Actions tab -> "IndexNow bulk submit" -> Run workflow.
// Reads the deployed sitemap, never a hardcoded list.
const SITEMAP_URL = process.env.SITEMAP_URL || 'https://td-arabi.com/sitemap-articles.xml';
const HOST = 'td-arabi.com';
const KEY = '30b3490761e54946bcce8a978d5d218c';
const KEY_LOCATION = 'https://' + HOST + '/' + KEY + '.txt';
const ENDPOINT = 'https://api.indexnow.org/indexnow';
const DRY_RUN = process.env.DRY_RUN === '1';
const BATCH = 500;

const res = await fetch(SITEMAP_URL, { headers: { 'cache-control': 'no-cache' } });
if (!res.ok) {
  console.error('sitemap fetch failed: ' + res.status + ' ' + SITEMAP_URL);
  process.exit(1);
}
const xml = await res.text();
const found = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
const urls = [...new Set(found.filter((u) => u.startsWith('https://' + HOST + '/')))];
console.log('sitemap: ' + SITEMAP_URL);
console.log('loc entries: ' + found.length + ', unique ' + HOST + ' urls: ' + urls.length);
if (urls.length === 0) {
  console.error('no urls found in sitemap, aborting');
  process.exit(1);
}
if (DRY_RUN) {
  console.log('dry run, first 5: ' + urls.slice(0, 5).join(' '));
  process.exit(0);
}

let ok = 0;
let failed = 0;
for (let i = 0; i < urls.length; i += BATCH) {
  const batch = urls.slice(i, i + BATCH);
  const body = { host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList: batch };
  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });
    console.log('batch ' + (i / BATCH + 1) + ': ' + batch.length + ' urls -> HTTP ' + r.status);
    if (r.status === 200 || r.status === 202) ok += batch.length;
    else failed += batch.length;
  } catch (e) {
    console.log('batch ' + (i / BATCH + 1) + ' error: ' + e.message);
    failed += batch.length;
  }
  await new Promise((r) => setTimeout(r, 1500));
}
console.log('done: accepted ' + ok + ', failed ' + failed);
if (failed > 0) process.exit(1);
