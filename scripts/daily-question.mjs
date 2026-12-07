// Daily Facebook discussion question (owner decision, 7 Dec 2026).
// One question a day at 13:00 Cairo, built on the biggest story of the day, in Egyptian Arabic.
// Shape: two sides, something at stake. No generic "what do you think", no plain yes/no without a loss,
// no sports, memes, gold prices or weather, no emojis, no hashtags, no links inside the question.
//
// The td-bot worker dispatches this workflow at 12:45 Cairo with a one-day token and the Cairo date,
// and /fbquestion posts the result to the page. Run with --dry to only print the question.
import fs from 'fs';

const E = process.env;
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1';
}
const DRY = !!args.dry;
const TOKEN = args.token || '';
const DATE = args.date || '';
const WORKER = E.WORKER || 'https://td-bot.td-arabi.workers.dev';
const MODELS = (E.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map(s => s.trim()).filter(Boolean);

const BANNED = /رياضة|مباراة|الدوري|كأس العالم|ملاعب|ذهب|gold price|طقس|الحرارة|موجة حر|weather|ميمز|meme|ترند تيك توك/i;
const log = (...a) => console.log(...a);

const SYSTEM = `أنت محرر في صفحة أخبار تقنية مصرية (TD بالعربي).
مهمتك: تكتب سؤال نقاش واحد لبوست فيسبوك، بالمصري، مبني على الخبر اللي هيوصلك.

شروط السؤال:
- له جهتين واضحتين، وفيه حاجة على المحك: فلوس، وقت، ثقة، أو قرار.
- مثال على الشكل المطلوب: «الجهاز ده بفلوسه دلوقتي ولا تستنى الجيل اللي بعده؟»
- مثال تاني: «بعد اللي حصل، لسه تثق في الشركة دي؟»
- ممنوع سؤال عام زي «إيه رأيك» أو «إيه توقعاتك» أو «شاركنا رأيك».
- ممنوع سؤال إجابته نعم/لا من غير خسارة واضحة.
- ممنوع رياضة، ميمز، أسعار ذهب، طقس.
- ممنوع إيموجي، وممنوع هاشتاجات، وممنوع روابط.
- جملة واحدة قصيرة، من 6 لـ 18 كلمة، بالمصري.

أعد JSON فقط بالشكل: {"question":"...","stake":"وقت|فلوس|ثقة|قرار"}`;

function cairoDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const words = (s) => String(s || '').replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;

function biggest() {
  const all = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8'));
  const today = DATE || cairoDate();
  const cutoff = Date.now() - 30 * 3600e3;
  const fresh = all.filter(a => a.status === 'published' && a.path && Date.parse(a.date) >= cutoff && !BANNED.test(a.title + ' ' + (a.excerpt || '')));
  const pool = fresh.length ? fresh : all.filter(a => a.status === 'published' && a.path && !BANNED.test(a.title + ' ' + (a.excerpt || ''))).slice(-12);
  const score = a => (+a.trend_score || 0) * 1.5 + (+a.quality_score || 0) * 0.4 + Math.min(words(a.body) / 120, 8) + (a.category === 'ai' || a.category === 'phones' ? 4 : 0);
  return pool.sort((x, y) => score(y) - score(x))[0];
}

async function gemini(model, sys, user) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': E.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.9, maxOutputTokens: 300 } }),
  });
  if (!r.ok) throw new Error('gemini ' + model + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
  const j = await r.json();
  const t = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!t) throw new Error('gemini empty');
  return JSON.parse(t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
}

function acceptable(q) {
  const s = String(q || '').replace(/\s+/g, ' ').trim();
  if (s.length < 18 || s.length > 160) return 'length';
  if (!s.includes('؟') && !s.includes('?')) return 'no question mark';
  if (/إيه رأيك|ايه رأيك|شاركنا|توقعاتك|إيه توقعك/.test(s)) return 'generic';
  if (/https?:|#/.test(s)) return 'link or hashtag';
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(s)) return 'emoji';
  return '';
}

const main = async () => {
  const story = biggest();
  if (!story) { log(JSON.stringify({ ok: false, error: 'no story' })); process.exit(0); }
  const link = story.techdose_link || ('https://td-arabi.com' + story.path);
  const user = `الخبر:
العنوان: ${story.title}
القسم: ${story.category}
الملخص: ${String(story.excerpt || '').slice(0, 400)}
المصدر: ${story.source || ''}

اكتب السؤال.`;
  let out = null, errs = [];
  for (const m of MODELS) {
    if (!E.GEMINI_API_KEY) break;
    try { const o = await gemini(m, SYSTEM, user); const bad = acceptable(o.question); if (bad) throw new Error('rejected: ' + bad); out = o; break; }
    catch (e) { errs.push(String(e.message).slice(0, 140)); }
  }
  if (!out) { log(JSON.stringify({ ok: false, error: 'no acceptable question', tries: errs })); process.exit(0); }
  const payload = { question: out.question.replace(/\s+/g, ' ').trim(), link, date: DATE || cairoDate(), token: TOKEN };
  if (DRY) { log(JSON.stringify({ ok: true, dry: true, story: story.title, ...payload }, null, 1)); return; }
  const r = await fetch(WORKER + '/fbquestion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  log(JSON.stringify({ ok: r.ok && j.ok !== false, status: r.status, story: story.title, question: payload.question, worker: j }, null, 1));
  if (!r.ok || j.ok === false) process.exit(1);
};
main().catch(e => { log(JSON.stringify({ ok: false, error: String(e).slice(0, 200) })); process.exit(1); });
