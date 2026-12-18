#!/usr/bin/env node
// Carousel -> YouTube slideshow. Same images, same text, nothing added or rewritten.
// Usage: node carousel-to-youtube.mjs --dir carousel/2026-12-15 --out /tmp/td/out [--secs 4] [--size landscape|shorts] [--bg blur|solid]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const DIR = arg('dir', '');
if (!DIR) { console.error('need --dir'); process.exit(2); }
const OUT = arg('out', 'out');
const SECS = Number(arg('secs', '4')) || 4;
const SIZE = arg('size', 'landscape');           // landscape = 1920x1080, shorts = 1080x1920
const BG = arg('bg', 'blur');                    // blur = blurred copy of the same slide, solid = brand navy
const W = SIZE === 'shorts' ? 1080 : 1920;
const H = SIZE === 'shorts' ? 1920 : 1080;
const SOLID = '0x0b1530';

const metaPath = path.join(DIR, 'meta.json');
const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
// slide order: meta.slides, meta.images, else every image in the folder sorted by name
let slides = meta.slides || meta.images || [];
if (!slides.length) slides = fs.readdirSync(DIR).filter(f => /\.(jpe?g|png|webp)$/i.test(f)).sort();
const files = slides.map(s => path.join(DIR, s)).filter(f => fs.existsSync(f));
if (!files.length) { console.error('no slides in ' + DIR); process.exit(3); }

const date = meta.date || path.basename(DIR).replace(/^fb-/, '');
const work = path.join(OUT, '_w-' + date + '-' + SIZE);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const ff = a => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a], { stdio: ['ignore', 'inherit', 'inherit'] });
const segs = [];
files.forEach((f, i) => {
  const seg = path.join(work, `seg${String(i).padStart(2, '0')}.mp4`);
  const fadeIn = i === 0 ? `,fade=t=in:st=0:d=0.4` : '';
  const fadeOut = i === files.length - 1 ? `,fade=t=out:st=${(SECS - 0.5).toFixed(2)}:d=0.5` : '';
  const fgH = SIZE === 'shorts' ? 'w-96' : '1080';   // fit height for landscape, inset a little for shorts
  const bgChain = BG === 'blur'
    ? `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=42,eq=brightness=-0.30:saturation=0.75[bg]`
    : `color=c=${SOLID}:s=${W}x${H}:d=${SECS},setsar=1[bg]`;
  const fgChain = SIZE === 'shorts'
    ? `[0:v]scale=${W - 96}:-2:flags=lanczos[fg]`      // 4:5 slide inside a 9:16 frame, full slide visible
    : `[0:v]scale=-2:${fgH}:flags=lanczos[fg]`;
  const filter = `${bgChain};${fgChain};[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p${fadeIn}${fadeOut}[v]`;
  ff(['-loop', '1', '-t', String(SECS), '-i', f, '-filter_complex', filter, '-map', '[v]',
      '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-color_range', 'tv', seg]);
  segs.push(seg);
});
const list = path.join(work, 'list.txt');
fs.writeFileSync(list, segs.map(s => `file '${s}'`).join('\n'));
const name = `${date}-carousel-${SIZE === 'shorts' ? 'shorts' : '1080p'}.mp4`;
const outFile = path.join(OUT, name);
ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', outFile]);

// optional YouTube thumbnail: the carousel's own cover slide, 1280x720, same treatment (no new text)
let thumbFile = '';
if (process.argv.includes('--thumb')) {
  thumbFile = path.join(OUT, name.replace(/\.mp4$/, '-thumb.jpg'));
  const bg = BG === 'blur'
    ? `[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,gblur=sigma=30,eq=brightness=-0.30:saturation=0.75[bg]`
    : `color=c=${SOLID}:s=1280x720:d=1[bg]`;
  ff(['-loop', '1', '-t', '1', '-i', files[0], '-filter_complex',
      `${bg};[0:v]scale=-2:720:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuvj420p[v]`,
      '-map', '[v]', '-frames:v', '1', '-q:v', '2', thumbFile]);
}

// YouTube copy comes from the same carousel caption - no new wording
const cap = String(meta.caption || '').trim();
const lines = cap.split('\n').filter(Boolean);
const sidecar = {
  file: outFile, date, slides: files.length, seconds: +(files.length * SECS).toFixed(1),
  size: `${W}x${H}`,
  title: lines[0] || `موجز ${date}`,
  // 18 Dec 2026: "الرابط في البايو" is Instagram wording; on YouTube the link is in the description.
  description: [cap.replace(/الرابط في البايو/g, 'الرابط في الوصف'), '', 'td-arabi.com'].filter(Boolean).join('\n').slice(0, 4900),
  tags: ['تقنية', 'أخبار التقنية', 'TD بالعربي', 'ذكاء اصطناعي', 'هواتف'],
  thumbnail: thumbFile || undefined,
  slides_src: files.map(f => path.basename(f)),
};
fs.writeFileSync(path.join(OUT, name.replace(/\.mp4$/, '.json')), JSON.stringify(sidecar, null, 2));
console.log(JSON.stringify({ ok: true, ...sidecar, description: undefined }, null, 2));
