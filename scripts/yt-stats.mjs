#!/usr/bin/env node
// Public YouTube statistics for the two channels, written to data/youtube-stats.json.
//
// Owner via main, 16 Dec 2026: the TD site's numbers and the Stickman channel must never be mixed.
// The worker used to scrape one channel page (UCOvbtKmi6YOa1bHOCdXRIIA = أخوكم stickman) and label it
// "YouTube", so the daily log carried the Stickman subscriber count next to TD's site numbers. This
// reads both channels from the API in one call and labels each with its handle; the worker only reads
// this file, so there is one place where the channels are named.
//
// Env: YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN (OAuth for Osama's Google account)
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.env.OUT || 'data/youtube-stats.json';
const CHANNELS = [
  { key: 'td', id: 'UCCwdA7MxZ_O1vhlrem2j6zA', handle: '@tdarabi', label: 'TD بالعربي' },
  { key: 'stickman', id: 'UCOvbtKmi6YOa1bHOCdXRIIA', handle: '@MuslimStickmanAR', label: 'أخوكم stickman' },
];
const die = (m) => { console.error('yt-stats: ' + m); process.exit(1); };
const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;

if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) die('missing YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN');

const tr = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: 'refresh_token' }),
});
const tj = await tr.json();
if (!tj.access_token) die('token refresh failed: ' + JSON.stringify(tj).slice(0, 300));

const url = 'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=' + CHANNELS.map((c) => c.id).join(',');
const r = await fetch(url, { headers: { authorization: 'Bearer ' + tj.access_token } });
const j = await r.json();
if (!r.ok) die('channels read failed: ' + JSON.stringify(j).slice(0, 300));
const items = j.items || [];

const channels = {};
for (const c of CHANNELS) {
  const it = items.find((x) => x.id === c.id);
  if (!it) { channels[c.key] = { ...c, subscribers: null, error: 'channel not returned' }; continue; }
  const st = it.statistics || {};
  channels[c.key] = {
    id: c.id,
    handle: (it.snippet && it.snippet.customUrl) || c.handle,
    label: (it.snippet && it.snippet.title) || c.label,
    subscribers: st.subscriberCount != null ? Number(st.subscriberCount) : null,
    hidden_subscribers: st.hiddenSubscriberCount === true,
    views: st.viewCount != null ? Number(st.viewCount) : null,
    videos: st.videoCount != null ? Number(st.videoCount) : null,
  };
}

const out = { updated: new Date().toISOString().slice(0, 19) + 'Z', source: 'YouTube Data API v3 (channels.list)', channels };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ ok: true, file: OUT, channels: Object.fromEntries(Object.entries(channels).map(([k, v]) => [k, { handle: v.handle, subscribers: v.subscribers }])) }));
