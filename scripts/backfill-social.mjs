// Backfill the two social fields the owner asked for (7 Dec 2026) on articles that already exist:
//   social_title — first line of a post opens with the known name, not the function ("OpenAI أعلنت", not "شركة ذكاء اصطناعي أعلنت")
//   saves        — one explicit line "ده بيوفرلك ..." for tool / app / service stories, shown before the link
// New articles get both straight from scripts/generate.mjs; this only fills the old ones.
// Usage: node scripts/backfill-social.mjs [--limit 25] [--dry]
import fs from 'fs';

const E = process.env;
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1';
}
const LIMIT = +(args.limit || 25);
const DRY = !!args.dry;
const MODELS = (E.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map(s => s.trim()).filter(Boolean);

const GENERIC = /^(?:شركة|منصة|مطور|مطوّر|مصنع|مصنّع|موقع|تطبيق|خدمة|باحثون|فريق|مجموعة|استوديو)\s/;
const TOOL = /تطبيق|أداة|أدوات|برنامج|إضافة|موقع ويب|خدمة سحابية|\btool\b|\bapp\b|extension|plugin|web service|chrome/i;

const SYSTEM = `أنت محرر سوشيال في صفحة أخبار تقنية مصرية (TD بالعربي).
هتاخد خبر وهترجع JSON فيه حقلين، بس لو ينطبقوا على الخبر:

1) social_title: أول سطر لبوست السوشيال.
- لو الخبر عن شركة أو منتج أو لعبة معروفة، ابدأ بالاسم المعروف نفسه زي ما هو (OpenAI، Samsung، GTA 6، PlayStation) وبعده الخبر.
- ممنوع تبدأ بـ«شركة» أو «منصة» أو «مطور» أو «مصنع» أو أي وصف وظيفي.
- أقصى 100 حرف، بالمصري، بدون إيموجي وبدون هاشتاجات.

2) saves: لو الخبر عن أداة أو تطبيق أو خدمة أو إضافة أو موقع: جملة واحدة تبدأ بـ«ده بيوفرلك».
- لازم فيها وحدة صريحة: وقت (دقيقة، ساعة، ساعتين) أو فلوس (جنيه، دولار، مجانًا) أو خطوات (خطوة، خطوتين، تلات خطوات، بلمسة واحدة).
- ممنوع الكلام العام: «حماية كاملة»، «ترفيه متكامل»، «تجربة أفضل»، «سهولة أكبر»، «وقت وجهد كبير».
- من 8 لـ 18 كلمة، بالمصري، بدون إيموجي وبدون هاشتاجات وبدون روابط.
- لو الخبر مش أداة/تطبيق/خدمة، سيبها "".

أعد JSON فقط: {"social_title":"","saves":""}`;

async function gemini(model, user) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': E.GEMINI_API_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 400 } }),
  });
  if (!r.ok) throw new Error('gemini ' + model + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
  const j = await r.json();
  const t = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!t) throw new Error('gemini empty');
  return JSON.parse(t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const UNIT = /(دقيق|ساعة|ساعتين|ثانية|جنيه|دولار|ريال|مجان|خطو|لمسة|ضغطة|تلقائي|بدل ما|من غير ما|ببلاش)/;
const FLUFF = /حماية كاملة|ترفيه متكامل|ترفيه كامل|تجربة أفضل|سهولة أكبر|وقت وجهد كبير|تجربة تصوير/;
const okSaves = (s) => { const t = clean(s); return t.length >= 18 && t.length <= 160 && /^ده بيوفرلك/.test(t) && UNIT.test(t) && !FLUFF.test(t) && !/https?:|#/.test(t); };
const okTitle = (s) => { const t = clean(s); return t.length >= 12 && t.length <= 110 && !/[\u{1F300}-\u{1FAFF}]/u.test(t); };

const main = async () => {
  if (!E.GEMINI_API_KEY) { console.log(JSON.stringify({ ok: false, error: 'no GEMINI_API_KEY' })); process.exit(1); }
  const index = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8'));
  const todo = [];
  for (const a of index) {
    if (a.status !== 'published') continue;
    const needTitle = !a.social_title && GENERIC.test(String(a.title || ''));
    const needSaves = !a.saves && TOOL.test(String(a.title || '') + ' ' + String(a.excerpt || ''));
    if (needTitle || needSaves) todo.push({ a, needTitle, needSaves });
  }
  const batch = todo.slice(0, LIMIT);
  console.log(JSON.stringify({ pending: todo.length, doing: batch.length, dry: DRY }));
  let done = 0, failed = 0;
  for (const { a, needTitle, needSaves } of batch) {
    const user = `العنوان: ${a.title}\nالقسم: ${a.category}\nالملخص: ${String(a.excerpt || '').slice(0, 300)}\nالمحتوى: ${String(a.body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 900)}`;
    let out = null;
    for (const m of MODELS) {
      try { out = await gemini(m, user); break; } catch (e) { console.log('  fail', m, String(e.message).slice(0, 100)); }
    }
    if (!out) { failed++; continue; }
    if (needTitle && okTitle(out.social_title)) a.social_title = clean(out.social_title).slice(0, 110);
    if (needSaves && okSaves(out.saves)) a.saves = clean(out.saves).slice(0, 140);
    if ((needTitle && a.social_title) || (needSaves && a.saves)) done++;
    console.log(JSON.stringify({ id: a.id, social_title: a.social_title || '', saves: a.saves || '' }));
  }
  if (!DRY && done) fs.writeFileSync('data/articles/index.json', JSON.stringify(index, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, done, failed, dry: DRY }));
};
main().catch(e => { console.log(JSON.stringify({ ok: false, error: String(e).slice(0, 200) })); process.exit(1); });
