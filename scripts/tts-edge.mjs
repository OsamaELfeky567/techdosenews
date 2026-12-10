// Article narration with edge-tts (Microsoft neural voices): free, no key, no daily quota.
// Owner decision 10 Dec 2026: the site's voice is ar-EG-SalmaNeural. This script only produces and
// measures files; uploading/publishing stays in scripts/tts-article.mjs until the owner picks a bitrate.
// Usage: node scripts/tts-edge.mjs [--limit 20] [--voice ar-EG-SalmaNeural] [--bitrate 24]
//                                  [--out /tmp/tts-edge] [--dry-run] [--ids a,b] [--force]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? (process.argv[i + 1] || '') : d; };
const flag = n => process.argv.includes('--' + n);
const LIMIT = Number(arg('limit', '20')) || 20;
const VOICE = arg('voice', 'ar-EG-SalmaNeural');
const BITRATE = Number(arg('bitrate', '0')) || 0; // 0 = keep edge-tts output (48 kbps mono 24 kHz)
const OUT = arg('out', '/tmp/tts-edge');
const IDS = String(arg('ids', '')).split(',').map(s => s.trim()).filter(Boolean);
const FORCE = flag('force');
const DRY = flag('dry-run');

fs.mkdirSync(OUT, { recursive: true });
const dec = s => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
const plain = h => dec(String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const d = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8'));
const published = d.filter(a => a && a.id && a.status === 'published' && a.body);
const ageDays = a => (Date.now() - new Date(a.date)) / 86400000;
const order = (a, b) => {
  const fa = ageDays(a) <= 3, fb = ageDays(b) <= 3;
  if (fa !== fb) return fa ? -1 : 1;
  return new Date(b.date) - new Date(a.date);
};
const pick = IDS.length
  ? published.filter(a => IDS.includes(a.id))
  : published.filter(a => FORCE || !(a.audio && a.audio.url)).sort(order).slice(0, LIMIT);

if (!pick.length) { console.log(JSON.stringify({ ok: true, done: 0, note: 'nothing to narrate' })); process.exit(0); }

const rows = [];
for (const a of pick) {
  const txt = plain(a.body);
  const words = txt.split(' ').length;
  const base = path.join(OUT, a.id);
  const raw = base + '.mp3';
  const fin = BITRATE ? `${base}-${BITRATE}k.mp3` : raw;
  if (!DRY) {
    if (!fs.existsSync(raw)) {
      const tf = base + '.txt';
      fs.writeFileSync(tf, txt + '\n', 'utf8');
      try {
        execFileSync('python3', ['-m', 'edge_tts', '--voice', VOICE, '--file', tf, '--write-media', raw], { stdio: 'pipe' });
      } catch (e) {
        rows.push({ id: a.id, error: String(e.message || e).slice(0, 160) });
        continue;
      }
    }
    if (BITRATE && !fs.existsSync(fin)) {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-ac', '1', '-b:a', BITRATE + 'k', fin], { stdio: 'pipe' });
    }
  }
  if (DRY) { rows.push({ id: a.id, date: a.date, title: a.title.slice(0, 40), words }); continue; }
  const st = fs.existsSync(fin) ? fs.statSync(fin).size : 0;
  let dur = 0;
  try {
    dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', fin]).toString().trim());
  } catch {}
  rows.push({ id: a.id, date: a.date, title: a.title.slice(0, 40), words, bytes: st, kb: Math.round(st / 1024), dur: Math.round(dur), kbps: dur ? Math.round((st * 8) / dur / 1000) : 0 });
}
const okRows = rows.filter(r => !r.error && r.bytes);
const sum = okRows.reduce((x, r) => x + r.bytes, 0);
const sumDur = okRows.reduce((x, r) => x + r.dur, 0);
console.log(JSON.stringify({
  ok: true, voice: VOICE, bitrate: BITRATE || 'native', files: okRows.length, errors: rows.filter(r => r.error).length,
  avg_kb: okRows.length ? Math.round(sum / okRows.length / 1024) : 0,
  total_mb: +(sum / 1048576).toFixed(2), avg_dur_s: okRows.length ? Math.round(sumDur / okRows.length) : 0,
  project_351_mb: okRows.length ? +((sum / okRows.length) * 351 / 1048576).toFixed(0) : 0,
  rows
}, null, 1));
