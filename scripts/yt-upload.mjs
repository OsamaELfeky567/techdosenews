#!/usr/bin/env node
// YouTube upload for the TD-Arabi sync pipeline.
// The workflow permits only narrated daily and weekly briefs. Every file upload passes the
// fail-closed audio, mean-level, and audio/video-duration gate before any YouTube API write.
// YouTube title, description and tags are generated from the verified nightly-brief metadata.
//
// Two-phase on purpose, so the public minute matches the Facebook + Instagram post:
//   1) node yt-upload.mjs --file out.mp4 --meta out.json --key 2026-12-15-evening --privacy private
//      -> uploads, sets the thumbnail, prints {"video_id": "...", "state": "private"}
//   2) node yt-upload.mjs --publish <video_id>            (run right after the FB/IG post returns ok)
//   2b) node yt-upload.mjs --verify <video_id>            read-only: exit non-zero unless YouTube says public
//
// 16 Dec 2026: this token can upload but videos.update returns 403 insufficient scopes, so the
// private-then-publish pair silently left every video Private. Workflows now upload with
// --privacy public after the post and confirm with --verify. --publish stays for a token that allows it.
//
// Idempotent: --ledger data/youtube-posted.json records every key; a key already in the ledger is
// never uploaded twice (exit 0 with {"skipped": "already uploaded"}).
//
// Env: YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN  (OAuth for Osama's Google account)
import fs from 'node:fs';
import path from 'node:path';
import { inspectVideoAudio, serializeMediaReport } from './lib/video-audio-gate.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const flag = n => process.argv.includes('--' + n);
const die = (m, code = 1) => { console.error('yt-upload: ' + m); process.exit(code); };

const FILE = arg('file', '');
const META = arg('meta', '');
const KEY = arg('key', '');
const PRIVACY = arg('privacy', 'private');
const LEDGER = arg('ledger', 'data/youtube-posted.json');
const PUBLISH = arg('publish', '');
const VERIFY = arg('verify', '');
const CATEGORY = arg('category', '28');
// 18 Dec 2026 (main): the evening roundup must go live at 21:30 Cairo to the second, not whenever the
// runner got there. Upload private with publishAt and let YouTube do the scheduling.
const PUBLISH_AT = arg('publish-at', '');           // 28 = Science & Technology

const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;

// Hard gate: never upload to the wrong channel. Osama's Google account owns several channels
// (TD بالعربي, Daily Facts, SelimTV, أخوكم stickman); the token must belong to TD بالعربي.
const EXPECTED_CHANNEL_ID = 'UCCwdA7MxZ_O1vhlrem2j6zA';
async function assertChannel(auth) {
  const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true', { headers: auth });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) die('channel check failed: ' + JSON.stringify(j).slice(0, 300));
  const ch = (j.items || [])[0];
  if (!ch) die('channel check failed: token is not attached to any YouTube channel');
  if (ch.id !== EXPECTED_CHANNEL_ID) {
    die('refusing to upload: token belongs to channel ' + ch.id + ' (' + (ch.snippet && ch.snippet.title) + '), expected ' + EXPECTED_CHANNEL_ID);
  }
  return ch;
}

async function accessToken() {
  if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) die('missing YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  });
  const j = await r.json();
  if (!j.access_token) die('token refresh failed: ' + JSON.stringify(j).slice(0, 300));
  return j.access_token;
}

const readLedger = () => { try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { return {}; } };
const writeLedger = l => { fs.mkdirSync(path.dirname(LEDGER), { recursive: true }); fs.writeFileSync(LEDGER, JSON.stringify(l, null, 1) + '\n'); };

// YouTube hard limits: title 100 chars, description 5000, tags 500 total characters
const clip = (s, n) => { s = String(s || '').trim(); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…'; };

async function main() {
  if (!PUBLISH && !VERIFY) {
    if (!FILE || !fs.existsSync(FILE)) die('need --file (mp4)');
    if (!KEY) die('need --key (e.g. 2026-12-15-evening)');
    const existing = readLedger();
    if (existing[KEY]?.video_id) {
      console.log(JSON.stringify({ skipped: 'already uploaded', key: KEY, video_id: existing[KEY].video_id }));
      return;
    }
    const mediaReport = inspectVideoAudio(FILE);
    console.error('[video-audio-gate] ' + JSON.stringify(serializeMediaReport(mediaReport)));
    if (!mediaReport.passed) die(`media quality gate failed: ${mediaReport.failures.join(', ')}`);
    if (!/(?:^|[-])(?:evening|weekly)$/.test(KEY)) die('YouTube uploads are limited to narrated evening and weekly briefs');
  }

  const token = await accessToken();
  const auth = { authorization: 'Bearer ' + token };
  const channel = await assertChannel(auth);

  if (PUBLISH) {
    const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=status', {
      method: 'PUT', headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: PUBLISH, status: { privacyStatus: 'public' } }),
    });
    const j = await r.json();
    if (!r.ok) die('publish failed: ' + JSON.stringify(j).slice(0, 300));
    // A 200 from the publish call is not proof: on 16 Dec 2026 the step "succeeded" and the video
    // was still Private. Read the status back and fail unless YouTube really reports public.
    const chk = await fetch('https://www.googleapis.com/youtube/v3/videos?part=status&id=' + encodeURIComponent(PUBLISH), { headers: auth });
    const cj = await chk.json().catch(() => ({}));
    const item = (cj.items || [])[0];
    if (!chk.ok || !item) die('publish verification failed: ' + JSON.stringify(cj).slice(0, 300));
    const got = item.status && item.status.privacyStatus;
    if (got !== 'public') die('publish did not take: YouTube reports privacyStatus=' + got + ' for ' + PUBLISH);
    // record the public state in the ledger, so a later run can prove the video went out
    const led = readLedger();
    const key = KEY || (Object.keys(led).find(k => led[k] && led[k].video_id === PUBLISH)) || PUBLISH;
    led[key] = { ...(led[key] || {}), video_id: PUBLISH, published_at: new Date().toISOString(), privacy: got };
    writeLedger(led);
    console.log(JSON.stringify({ published: PUBLISH, privacy: got, verified: true, ledger_key: key, ledger: LEDGER }));
    return;
  }

  if (VERIFY) {
    const chk = await fetch('https://www.googleapis.com/youtube/v3/videos?part=status&id=' + encodeURIComponent(VERIFY), { headers: auth });
    const cj = await chk.json().catch(() => ({}));
    const item = (cj.items || [])[0];
    if (!chk.ok || !item) die('verify read failed: ' + JSON.stringify(cj).slice(0, 300));
    const got = item.status && item.status.privacyStatus;
    const at = item.status && item.status.publishAt;
    const scheduled = got === 'private' && !!at;
    if (got !== 'public' && !scheduled) die('video ' + VERIFY + ' is ' + got + (at ? ' (publishAt ' + at + ')' : '') + ', not public and not scheduled');
    const led = readLedger();
    const key = KEY || (Object.keys(led).find(k => led[k] && led[k].video_id === VERIFY)) || VERIFY;
    led[key] = { ...(led[key] || {}), video_id: VERIFY, privacy: got, publish_at: at || null, verified_at: new Date().toISOString() };
    writeLedger(led);
    console.log(JSON.stringify({ verified: true, privacy: got, scheduled, publish_at: at || null, video_id: VERIFY, ledger_key: key }));
    return;
  }

  const ledger = readLedger();
  const meta = META && fs.existsSync(META) ? JSON.parse(fs.readFileSync(META, 'utf8')) : {};
  const title = clip(meta.title || path.basename(FILE, '.mp4'), 100);
  const description = clip(meta.description || '', 5000);
  const tags = (meta.tags || []).map(t => clip(t, 60)).slice(0, 30);
  const size = fs.statSync(FILE).size;

  // resumable upload: metadata first, then the bytes, so a 100 MB file never needs one big request
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json', 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
    body: JSON.stringify({
      snippet: { title, description, tags, categoryId: CATEGORY, defaultLanguage: 'ar', defaultAudioLanguage: 'ar' },
      status: { privacyStatus: PRIVACY, ...(PUBLISH_AT ? { publishAt: PUBLISH_AT } : {}), selfDeclaredMadeForKids: false, embeddable: true },
    }),
  });
  if (!init.ok) die('upload init failed: ' + (await init.text()).slice(0, 400));
  const location = init.headers.get('location');
  if (!location) die('no resumable upload URL returned');

  const put = await fetch(location, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': String(size) }, body: fs.readFileSync(FILE) });
  const vid = await put.json();
  if (!put.ok || !vid.id) die('upload failed: ' + JSON.stringify(vid).slice(0, 400));

  if (meta.thumbnail && fs.existsSync(meta.thumbnail)) {
    const img = fs.readFileSync(meta.thumbnail);
    const tr = await fetch('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=' + vid.id, {
      method: 'POST', headers: { ...auth, 'content-type': 'image/jpeg' }, body: img,
    });
    if (!tr.ok) console.error('thumbnail not set: ' + (await tr.text()).slice(0, 200));
  }

  ledger[KEY] = { video_id: vid.id, at: new Date().toISOString(), title, privacy: PRIVACY, file: path.basename(FILE), bytes: size };
  writeLedger(ledger);
  console.log(JSON.stringify({ video_id: vid.id, state: PRIVACY, title, bytes: size, channel_id: channel.id, url: 'https://youtube.com/watch?v=' + vid.id }));
}

main().catch(e => die(String(e && e.message || e)));
