#!/usr/bin/env node
// Project board refresh for the /admin panel. No AI call, no new workflow: this runs inside an existing
// workflow on a schedule (owner via main, 18 Dec 2026: the board used to be refreshed 15 times a day by a
// dedicated agent; that agent is stopped and the refresh lives here now).
//
// Sources, all read-only:
//   data/youtube-stats.json  - written by scripts/yt-stats.mjs from the YouTube Data API (same workflow run)
//   data/projects.json       - the board itself; each project owns its block and keeps null when a source
//                              is not connected, because the panel shows a dash and never a fake zero
// A platform whose credentials we do not hold keeps its nulls; this script never invents a number.
import fs from 'node:fs';

const BOARD = 'data/projects.json';
const YT = 'data/youtube-stats.json';
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

const board = readJson(BOARD, null);
if (!board || !Array.isArray(board.projects)) { console.error('project-board: data/projects.json missing or malformed'); process.exit(1); }
const yt = readJson(YT, null);

const set = (platform, key, value) => {
  if (!platform || !Array.isArray(platform.metrics)) return;
  const m = platform.metrics.find(x => x.key === key);
  if (m && value !== null && value !== undefined) m.value = value;
};

let touched = 0;
for (const p of board.projects) {
  if (p.key === 'stickman' && yt && yt.channels) {
    const ch = yt.channels.stickman || yt.channels.td;
    for (const plat of p.platforms || []) {
      if (plat.key === 'yt_stickman' && ch) {
        set(plat, 'subscribers', ch.subscribers ?? null);
        set(plat, 'views', ch.views ?? null);
        set(plat, 'videos', ch.videos ?? null);
        plat.as_of = yt.updated || new Date().toISOString();
        touched++;
      }
    }
  }
  // Daily row: one per Cairo day, replaced in place, so the panel keeps a history without duplicates.
  if (!Array.isArray(p.daily)) p.daily = [];
  const metrics = {};
  for (const plat of p.platforms || []) for (const m of plat.metrics || []) if (m.value !== null && m.value !== undefined) metrics[plat.key + '.' + m.key] = m.value;
  if (Object.keys(metrics).length) {
    const i = p.daily.findIndex(r => r.date === today);
    const row = { date: today, metrics };
    if (i >= 0) p.daily[i] = row; else p.daily.push(row);
  }
}

board.updated = new Date().toISOString();
fs.writeFileSync(BOARD, JSON.stringify(board, null, 1) + '\n');
console.log('[project-board] refreshed', touched, 'platform block(s), day', today);
