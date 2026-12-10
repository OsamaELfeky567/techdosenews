// Big-batch narration with edge-tts: ar-EG-SalmaNeural, 32 kbps mono, uploaded to the audio-<year>
// GitHub release and served through the worker proxy as audio/mpeg.
// Owner decision 10 Dec 2026: whole catalogue, newest first, batches of 50, verify every file
// (200 + audio/mpeg + md5 match) and never publish a player for a file that failed.
// Usage: node scripts/tts-edge-batch.mjs [--limit 50] [--bitrate 32] [--voice ar-EG-SalmaNeural]
//                                        [--concurrency 6] [--dry-run] [--no-upload]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? (process.argv[i + 1] || '') : d; };
const flag = n => process.argv.includes('--' + n);
const LIMIT = Number(arg('limit', '50')) || 50;
const BITRATE = Number(arg('bitrate', '32')) || 32;
const VOICE = arg('voice', 'ar-EG-SalmaNeural');
const CONC = Number(arg('concurrency', '6')) || 6;
const DRY = flag('dry-run');
const NO_UPLOAD = flag('no-upload');
const OUT = arg('out', '/tmp/tts-edge');
const OWNER = 'OsamaELfeky567', REPO = 'techdosenews';
const GH = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const PROXY = 'https://td-bot.td-arabi.workers.dev/audio/';
const INDEX = 'data/articles/index.json';
const FAILS = 'data/articles/tts-edge-failures.json';

fs.mkdirSync(OUT, { recursive: true });
const dec = s => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
const plain = h => dec(String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const md5 = f => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const dur = f => { try { return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', f]).toString().trim()); } catch { return 0; } };

function run(cmd, args) {
  return new Promise(res => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('close', c => res(c === 0));
    p.on('error', () => res(false));
  });
}
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// The catalogue is index.json (live articles) plus archive.json (older ones): 351 articles in all.
const BUCKETS = [INDEX, 'data/articles/archive.json'].map(f => ({ f, arr: JSON.parse(fs.readFileSync(f, 'utf8')) }));
const fails = (() => { try { return JSON.parse(fs.readFileSync(FAILS, 'utf8')); } catch { return {}; } })();
const published = [];
for (const b of BUCKETS) for (const a of b.arr) if (a && a.id && (a.status || 'published') === 'published' && a.body) { a.__bucket = b; published.push(a); }
published.sort((a, b) => new Date(b.date) - new Date(a.date));
const pick = published.filter(a => !(a.audio && a.audio.url) && !fails[a.id]).slice(0, LIMIT);
if (!pick.length) { console.log(JSON.stringify({ ok: true, done: 0, note: 'nothing left' })); process.exit(0); }
if (DRY) { console.log(JSON.stringify({ ok: true, dry_run: true, pick: pick.map(a => ({ id: a.id, date: a.date, title: a.title.slice(0, 50) })) }, null, 1)); process.exit(0); }

// ---- 1) text ----
for (const a of pick) fs.writeFileSync(path.join(OUT, a.id + '.txt'), plain(a.body) + '\n', 'utf8');

// ---- 2) synthesize + encode ----
const results = await pool(pick, CONC, async a => {
  const raw = path.join(OUT, a.id + '.raw.mp3');
  const fin = path.join(OUT, a.id + '.mp3');
  if (!fs.existsSync(fin)) {
    if (!fs.existsSync(raw)) {
      const ok = await run('python3', ['-m', 'edge_tts', '--voice', VOICE, '--file', path.join(OUT, a.id + '.txt'), '--write-media', raw]);
      if (!ok) return { id: a.id, error: 'tts' };
    }
    const ok = await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-ac', '1', '-b:a', BITRATE + 'k', fin]);
    if (!ok) return { id: a.id, error: 'ffmpeg' };
    fs.rmSync(raw, { force: true });
  }
  const d = dur(fin);
  if (!d || d < 30) return { id: a.id, error: 'bad audio' };
  return { id: a.id, file: fin, dur: Math.round(d), size: fs.statSync(fin).size };
});

// ---- 3) upload + verify ----
let releaseId = null;
async function gh(pathname, opts = {}) {
  const r = await fetch(`https://api.github.com${pathname}`, {
    ...opts,
    headers: { Authorization: `Bearer ${GH}`, Accept: 'application/vnd.github+json', 'User-Agent': 'td-arabi-bot', ...(opts.headers || {}) },
  });
  return r;
}
async function ensureRelease() {
  const tag = `audio-${new Date().getUTCFullYear()}`;
  const r = await gh(`/repos/${OWNER}/${REPO}/releases/tags/${tag}`);
  if (r.ok) return (await r.json()).id;
  const c = await gh(`/repos/${OWNER}/${REPO}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, name: `Article narration ${tag}`, body: 'Article narration (mp3). Served to the site through the worker proxy as audio/mpeg.' }) });
  if (!c.ok) throw new Error('release create ' + c.status + ' ' + (await c.text()).slice(0, 200));
  return (await c.json()).id;
}
async function assets() {
  const out = {};
  for (let page = 1; page <= 20; page++) {
    const r = await gh(`/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?per_page=100&page=${page}`);
    if (!r.ok) break;
    const j = await r.json();
    if (!j.length) break;
    for (const x of j) out[x.name] = x;
    if (j.length < 100) break;
  }
  return out;
}
let done = 0, failed = 0, batchBytes = 0;
const notes = [];
if (!NO_UPLOAD) {
  if (!GH) throw new Error('GITHUB_TOKEN missing');
  releaseId = await ensureRelease();
  const have = await assets();
  for (const r of results) {
    if (r.error) { failed++; fails[r.id] = { at: new Date().toISOString(), error: r.error }; notes.push({ id: r.id, error: r.error }); continue; }
    const a = published.find(x => x.id === r.id);
    const name = r.id + '.mp3';
    let asset = have[name];
    if (!asset) {
      const up = await fetch(`https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=${name}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${GH}`, 'Content-Type': 'audio/mpeg', 'Content-Length': String(r.size), 'User-Agent': 'td-arabi-bot' },
        body: fs.readFileSync(r.file),
      });
      if (up.status === 422) { // already uploaded by an earlier run
        const again = await assets(); asset = again[name];
      } else if (up.ok) {
        asset = await up.json();
      } else {
        failed++; fails[r.id] = { at: new Date().toISOString(), error: 'upload ' + up.status }; notes.push({ id: r.id, error: 'upload ' + up.status }); continue;
      }
    }
    if (!asset) { failed++; fails[r.id] = { at: new Date().toISOString(), error: 'no asset' }; continue; }
    // verify through our own origin: 200 + audio/mpeg + identical bytes
    let okProxy = false;
    try {
      const pr = await fetch(PROXY + name, { headers: { 'User-Agent': 'td-arabi-bot' } });
      const ct = pr.headers.get('content-type') || '';
      if (pr.ok && ct.includes('audio/mpeg')) {
        const buf = Buffer.from(await pr.arrayBuffer());
        okProxy = crypto.createHash('md5').update(buf).digest('hex') === md5(r.file);
      }
    } catch (e) { notes.push({ id: r.id, error: 'proxy ' + String(e.message || e).slice(0, 60) }); }
    if (!okProxy) { failed++; fails[r.id] = { at: new Date().toISOString(), error: 'proxy verify' }; continue; }
    a.audio = { url: asset.browser_download_url, dur: r.dur, size: r.size, voice: VOICE, provider: 'edge', bitrate: BITRATE + 'k', at: new Date().toISOString() };
    done++; batchBytes += r.size;
    delete fails[r.id];
  }
} else {
  for (const r of results) { if (r.error) { failed++; notes.push({ id: r.id, error: r.error }); } else { done++; batchBytes += r.size; } }
}

for (const b of BUCKETS) { for (const a of b.arr) delete a.__bucket; fs.writeFileSync(b.f, JSON.stringify(b.arr, null, 2) + '\n'); }
fs.writeFileSync(FAILS, JSON.stringify(fails, null, 2) + '\n');
const totalAll = published.reduce((s, a) => s + ((a.audio && a.audio.url && a.audio.size) || 0), 0);
const remaining = published.filter(a => !(a.audio && a.audio.url)).length;
console.log(JSON.stringify({ ok: true, voice: VOICE, bitrate: BITRATE, batch: pick.length, done, failed, batch_mb: +(batchBytes / 1048576).toFixed(1), catalogue_mb: +(totalAll / 1048576).toFixed(0), narrated_total: published.length - remaining, remaining, notes: notes.slice(0, 10) }, null, 1));
