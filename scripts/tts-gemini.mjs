// Gemini TTS test harness: lists Arabic male voices, then synthesizes the reel narration.
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.MODEL || 'gemini-3.8-flash-tts';
const STYLE = process.env.STYLE || 'calm, measured broadcast news anchor';
const OUT = '/tmp/tts';
fs.mkdirSync(OUT, { recursive: true });

const lines = JSON.parse(Buffer.from(process.env.LINES_B64 || 'W10=', 'base64').toString('utf8'));
const voices = (process.env.VOICES || 'Charon').split(',').map(s => s.trim()).filter(Boolean);

function findAudio(o) {
  let best = null;
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x)) {
      if (typeof v === 'string' && v.length > 2000 && (k === 'data' || k === 'audio' || k === 'bytes')) {
        if (!best || v.length > best.length) best = v;
      } else walk(v);
    }
  };
  walk(o);
  return best;
}

async function listVoices() {
  const u = new URL('https://generativelanguage.googleapis.com/v1beta/voices');
  u.searchParams.set('language_code', 'ar');
  u.searchParams.set('gender', 'male');
  u.searchParams.set('page_size', '1000');
  try {
    const r = await fetch(u, { headers: { 'x-goog-api-key': KEY } });
    const t = await r.text();
    fs.writeFileSync(path.join(OUT, 'voices-ar-male.json'), t);
    if (!r.ok) { console.log('VOICES_LIST_FAILED', r.status, t.slice(0, 400)); return; }
    const j = JSON.parse(t);
    const vs = j.voices || [];
    console.log('ARABIC_MALE_VOICES', vs.length);
    for (const v of vs.slice(0, 80)) {
      console.log([v.id || v.name, v.display_name, v.language_code, v.accent, v.pitch,
        (v.contexts || []).join('|'), (v.description || '').slice(0, 90)].join(' ; '));
    }
  } catch (e) { console.log('VOICES_LIST_ERROR', e.message); }
}

const ai = new GoogleGenAI({ apiKey: KEY, httpOptions: { apiVersion: 'v1beta' } });

async function tts(voice, text, outFile) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await ai.interactions.create({
        model: MODEL,
        input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: STYLE }] }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
      });
      const b64 = findAudio(res);
      if (!b64) {
        console.log('NO_AUDIO', voice, JSON.stringify(res).slice(0, 600));
        throw new Error('no audio in response');
      }
      fs.writeFileSync(outFile, Buffer.from(b64, 'base64'));
      return fs.statSync(outFile).size;
    } catch (e) {
      console.log('RETRY', voice, attempt, String(e.message).slice(0, 200));
      await new Promise(r => setTimeout(r, 4000 * (attempt + 1)));
    }
  }
  return 0;
}

await listVoices();
const manifest = [];
for (const voice of voices) {
  for (let i = 0; i < lines.length; i++) {
    const out = path.join(OUT, `${voice.replace(/[^A-Za-z0-9_-]/g, '')}_${i}.wav`);
    const size = await tts(voice, lines[i], out);
    console.log('TTS', voice, i, size);
    manifest.push({ voice, i, size, file: path.basename(out) });
    await new Promise(r => setTimeout(r, 1200));
  }
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ model: MODEL, style: STYLE, manifest }, null, 1));
console.log('DONE');
