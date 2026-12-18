#!/usr/bin/env node
// Create (or find) a playlist on the TD channel. One-off tool: the Studio UI refused to create this one,
// so it goes through the API with the same OAuth token the uploader uses.
//
// Usage: node scripts/yt-playlist.mjs "قصص الصحابة"
// Writes data/yt-playlist.json (the workflow commits it) and prints the playlist id.
//
// Env: YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN (OAuth for Osama's Google account, TD channel)

import fs from 'node:fs';
import path from 'node:path';

const TITLE = process.argv[2] || 'قصص الصحابة';
const DESC = process.argv[3] || 'سلسلة قصص الصحابة على قناة TD بالعربي.';
const OUT = process.env.OUT || 'data/yt-playlist.json';
const EXPECTED_CHANNEL_ID = 'UCCwdA7MxZ_O1vhlrem2j6zA'; // TD بالعربي

const writeOut = (o) => { try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), ...o }, null, 1) + '\n'); } catch (e) { console.error('write failed', e.message); } };
const die = (m) => { console.error('yt-playlist: ' + m); writeOut({ error: String(m) }); process.exit(1); };
const { YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN } = process.env;
if (!YT_CLIENT_ID || !YT_CLIENT_SECRET || !YT_REFRESH_TOKEN) die('missing YT_CLIENT_ID / YT_CLIENT_SECRET / YT_REFRESH_TOKEN');

const tr = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: YT_CLIENT_ID, client_secret: YT_CLIENT_SECRET, refresh_token: YT_REFRESH_TOKEN, grant_type: 'refresh_token' }),
});
const tj = await tr.json();
if (!tj.access_token) die('token refresh failed: ' + JSON.stringify(tj).slice(0, 300));
const auth = { authorization: 'Bearer ' + tj.access_token, 'content-type': 'application/json' };

// never create it on the wrong channel
const ch = await (await fetch('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true', { headers: auth })).json().catch(() => ({}));
const mine = (ch.items || [])[0];
if (!mine || mine.id !== EXPECTED_CHANNEL_ID) die('refusing: token belongs to ' + (mine && mine.id) + ', expected ' + EXPECTED_CHANNEL_ID);

// already there? reuse it instead of making a duplicate
const list = await (await fetch('https://www.googleapis.com/youtube/v3/playlists?part=id,snippet&mine=true&maxResults=50', { headers: auth })).json().catch(() => ({}));
const existing = (list.items || []).find((p) => (p.snippet && p.snippet.title || '').trim() === TITLE.trim());
if (existing) {
  console.log(JSON.stringify({ ok: true, reused: true, playlist_id: existing.id, title: TITLE }));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), title: TITLE, playlist_id: existing.id, reused: true }, null, 1) + '\n');
  process.exit(0);
}

const r = await fetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet,status', {
  method: 'POST', headers: auth,
  body: JSON.stringify({ snippet: { title: TITLE, description: DESC, defaultLanguage: 'ar' }, status: { privacyStatus: 'public' } }),
});
const j = await r.json().catch(() => ({}));
if (!r.ok || !j.id) die('create failed: HTTP ' + r.status + ' ' + JSON.stringify(j).slice(0, 400));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), title: TITLE, playlist_id: j.id, url: 'https://www.youtube.com/playlist?list=' + j.id, reused: false }, null, 1) + '\n');
console.log(JSON.stringify({ ok: true, playlist_id: j.id, url: 'https://www.youtube.com/playlist?list=' + j.id }));
