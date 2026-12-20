#!/usr/bin/env node
// Patch scripts/generate.mjs in the runner instead of through the GitHub web editor.
//
// Why this exists: the file is ~118 KB and the web editor silently dropped the paste three times, so the
// writer's prompt and the finishReason logging never landed. This script applies the same edits as plain
// string replacements and is idempotent: run it twice and the second run changes nothing.
//
// Owner via main, 19 Dec 2026: the AdSense opening gate rejects a draft whose first two sentences do not
// answer the search question. The gate is live; without this prompt change it rejects most drafts, so the
// prompt has to carry the same rule.
//
//   node tools/patch-opening-prompt.mjs        -> patch in place, print what changed
//   node tools/patch-opening-prompt.mjs --check -> change nothing, exit 1 if anything is still missing

import fs from 'node:fs';

const FILE = 'scripts/generate.mjs';
const CHECK = process.argv.includes('--check');
let s = fs.readFileSync(FILE, 'utf8');
const before = s;
const GATE = "// ---- AdSense opening gate (owner via main, 19 Dec 2026) ----\n// The site was rejected for \"low-value content\". The prompt already asks for an opening that answers the\n// search question, but prompts are not enforcement. This reads the first two sentences and refuses a draft\n// that opens with an introduction, takes more than two sentences to get there, or names no fact at all.\n// Measured on the last 40 published articles before switching it on: 12 would pass, 28 would not - which is\n// exactly the weakness AdSense found.\nconst GENERIC_OPENERS = /^(في عالم|مع التطور|تشهد|يشهد|لا يخفى|في ظل|أصبح|لعبت التكنولوجيا|التكنولوجيا اليوم)/;\nconst OPENING_FACT = /[0-9٠-٩]|آيفون|أندرويد|جوجل|آبل|سامسونج|ميتا|مايكروسوفت|أمازون|إنفيديا|تويوتا|هواوي|شاومي|أوبو|ريلمي|هونر|ريفيان|رفيان|ويندوز|كروم|تيك توك|يوتيوب|واتساب|إنستجرام|فيسبوك|تليجرام|تسلا|لينوفو|ديل|إنتل|كوالكوم|ميدياتك|أوبن إيه آي|أنثروبيك|ديب سيك|ستيم|بلايستيشن|إكس بوكس|نيتفليكس|أمازون|إيباي|علي إكسبريس/;\nfunction openingProblem(body) {\n  const first = (String(body || '').match(/<p[^>]*>([\\s\\S]*?)<\\/p>/i) || [])[1] || '';\n  const text = first.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();\n  if (!text) return 'no opening paragraph';\n  const two = text.split(/(?<=[.!؟])\\s+/).filter(Boolean).slice(0, 2).join(' ');\n  const words = two.split(' ').filter(Boolean).length;\n  if (words > 50) return 'the first two sentences run ' + words + ' words before the answer';\n  if (GENERIC_OPENERS.test(text)) return 'opening paragraph is a general introduction';\n  if (!OPENING_FACT.test(two)) return 'the first two sentences carry no fact (no number, company or product)';\n  return null;\n}\n\n";
const applied = [];
const missing = [];

// 1) the writer's opening rule, stated as a shape the model can follow
const PROMPT_ANCHOR = '- بنية المقال بالترتيب: (1) ماذا حدث في فقرة افتتاحية واضحة، (2) لماذا يهم القارئ العربي';
const PROMPT_ADD = '- الجملتان الأولى إلزاميتان وبالشكل ده: الجملة الأولى = اسم الجهة أو المنتج + ما فعلته + الرقم أو السعر أو التاريخ الذي ذكره المصدر (مثال: «أعلنت سامسونج أن هاتف جالاكسي A37 سيصل مصر بسعر 15 ألف جنيه»). الجملة الثانية = التفصيل الذي يهم القارئ مباشرة. ممنوع أن تبدأ بـ«في عالم التقنية» أو «مع التطور المتسارع» أو «تشهد السوق» أو «أكدت الشركة» أو «يأتي هذا القرار» أو أي مقدمة عامة، وممنوع أن يظهر اسم الجهة أو الرقم أول مرة في الجملة الثالثة. لو المصدر لم يذكر رقما، اذكر اسم الجهة والمنتج والفعل صراحةً في الجملة الأولى.\n' + PROMPT_ANCHOR;
if (s.includes('الجملتان الأولى إلزاميتان')) { /* already there */ }
else if (s.includes(PROMPT_ANCHOR)) { s = s.replace(PROMPT_ANCHOR, PROMPT_ADD); applied.push('opening rule in the writer prompt'); }
else missing.push('opening rule in the writer prompt');

// 2) a bigger output ceiling: 8192 tokens cut long Arabic drafts
if (s.includes('GEMINI_MAX_OUTPUT')) { /* already there */ }
else if (s.includes("maxOutputTokens: 8192 } }),")) { s = s.replace("maxOutputTokens: 8192 } }),", "maxOutputTokens: +(E.GEMINI_MAX_OUTPUT || 16384) } }),"); applied.push('gemini output ceiling 8192 -> 16384'); }
else missing.push('gemini output ceiling');

// 3) finishReason: a cut response must not be mistaken for a lazy one
const T_ANCHOR = "    const t = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';\n    if (!t) throw new Error('gemini ' + model + ' empty');";
const T_NEW = `    const cand = j.candidates?.[0] || {};
    const t = cand.content?.parts?.map(p => p.text || '').join('') || '';
    // 19 Dec 2026: drafts came back at 144-222 words while the prompt asked for 650-950. A cut response
    // looks exactly like a lazy one until you read finishReason, so log it and retry instead of accepting it.
    const fin = cand.finishReason || '';
    if (fin && fin !== 'STOP') log('  gemini ' + model + ' finishReason=' + fin + ' chars=' + t.length);
    if (!t) throw new Error('gemini ' + model + ' empty (finishReason=' + (fin || '?') + ')');
    if (fin === 'MAX_TOKENS') { const e = new Error('gemini ' + model + ' cut at maxOutputTokens (' + t.length + ' chars)'); e.status = 503; throw e; }`;
if (s.includes('finishReason=')) { /* already there */ }
else if (s.includes(T_ANCHOR)) { s = s.replace(T_ANCHOR, T_NEW); applied.push('finishReason logging + MAX_TOKENS retry'); }
else missing.push('finishReason logging');


// 4) the opening gate itself (a stale copy once got committed over it, so this puts it back)
if (s.includes('function openingProblem(')) { /* already there */ }
else if (s.includes('function check(a, cats) {')) {
  s = s.replace('function check(a, cats) {', GATE + 'function check(a, cats) {');
  s = s.replace('    let q = check(a, cats);', "    { const op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); reject(c, 'opening gate: ' + op); continue; } }\n    let q = check(a, cats);");
  applied.push('AdSense opening gate');
} else missing.push('AdSense opening gate');

// 5) every answer's shape, not only the odd ones (content-machine task agent, 19 Dec 2026)
// The gate's pass rate and the "cut at the ceiling?" question are measured from this log. finishReason was
// only written for non-STOP answers, so a normal draft left no line at all and a cut one was invisible
// unless the run happened to end there.
const FIN_OLD = "    if (fin && fin !== 'STOP') log('  gemini ' + model + ' finishReason=' + fin + ' chars=' + t.length);";
const FIN_NEW = "    log('  gemini ' + model + ' finishReason=' + (fin || 'NONE') + ' chars=' + t.length);";
if (s.includes(FIN_NEW)) { /* already there */ }
else if (s.includes(FIN_OLD)) { s = s.replace(FIN_OLD, FIN_NEW); applied.push('finishReason logged on every answer'); }
else missing.push('finishReason on every answer');

// 6) say when a draft got past the opening gate, so the day has a denominator and not only refusals
const GATE_OLD = "    { const op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); reject(c, 'opening gate: ' + op); continue; } }";
const GATE_NEW = "    { const op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); reject(c, 'opening gate: ' + op); continue; } log('  opening gate pass'); }";
if (s.includes(GATE_NEW) || s.includes('opening gate pass after repair')) { /* already there */ }
else if (s.includes(GATE_OLD)) { s = s.replace(GATE_OLD, GATE_NEW); applied.push('opening gate pass line'); }
else missing.push('opening gate pass line');

// 8) the writer aims higher than the floor (content-machine task agent, 19 Dec 2026)
// Three of six candidates in one run died at "thin after unverified numbers dropped" at 507w, 576w and 634w:
// the draft reached the 650 floor, then the number rule removed the sentences it could not verify and the
// body fell under it. Asking for 750-950 leaves room for that removal without moving the floor itself.
const WORDS_OLD = "- طول المقال إلزامي: لا يقل أبداً عن 650 كلمة ولا يزيد عن 950 كلمة.";
const WORDS_NEW = "- طول المقال إلزامي: لا يقل أبداً عن 750 كلمة ولا يزيد عن 950 كلمة (استهدف 800).";
if (s.includes(WORDS_NEW) || s.includes('وهو نتيجة مباشرة للأقسام الستة')) { /* already there */ }
else if (s.includes(WORDS_OLD)) { s = s.replace(WORDS_OLD, WORDS_NEW); applied.push('writer aims at 800 words instead of 650'); }
else missing.push('writer word target');


// 9) the two-sentence repair (content-machine task agent, 19 Dec 2026)
// The gate rejected 16 of 20 drafts in one afternoon for "the first two sentences run N words before the
// answer" - a defect in two sentences, not in the article. Throwing the whole candidate away wastes a draft
// that was otherwise publishable. The repair rewrites the first paragraph only, to the gate's shape, and then
// the same gate re-reads it. Everything after the first paragraph is untouched.
const REPAIR_FN = `// Section 9 (content-machine task agent, 19 Dec 2026): the opening gate rejected 16 of 20 drafts in one
// afternoon for "the first two sentences run N words before the answer" - a defect in two sentences, not in
// the article. The candidate is not thrown away: the first paragraph alone is rewritten to the gate's shape
// and the same gate re-reads it. The rest of the body, its facts and its sources stay exactly as they were.
async function openingRepair(c, a, errors) {
  if (E.MOCK_AI === '1') return null;
  const m = String(a.body || '').match(/<p[^>]*>([\\s\\S]*?)<\\/p>/i);
  if (!m) return null;
  const first = m[1].replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
  const user = 'عنوان الخبر: ' + a.title + '\\n' +
    'الجملة الافتتاحية الحالية (مرفوضة لأنها لا تجيب السؤال في أول جملتين):\\n' + first + '\\n' +
    'نص المصدر (استخدم أرقامه فقط ولا تخترع رقما):\\n' + String(c.fullText || '').slice(0, 3000) + '\\n' +
    'اكتب من جديد فقرة أولى من جملتين فقط، بدون مقدمة عامة:\\n' +
    'الجملة الأولى = الجهة أو المنتج + ما فعله + الرقم أو السعر أو التاريخ المذكور في المصدر.\\n' +
    'الجملة الثانية = التفصيل الذي يهم القارئ مباشرة.\\n' +
    'ممنوع: «في عالم التقنية»، «مع التطور»، «تشهد»، «أصبح»، «لا يخفى»، وأي رقم غير موجود في المصدر.\\n' +
    'الرد JSON فقط بهذا الشكل: {"opening":"..."}';
  const tries = [];
  if (GEMINI_KEYS.length) for (const mm of GEMINI_MODELS) tries.push(['gemini:' + mm, () => callGemini(mm, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  for (const [name, fn] of tries) {
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    try {
      const out = parseJSON(await fn());
      const opening = out && typeof out.opening === 'string' ? out.opening.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim() : '';
      if (opening) { log('  opening repaired via ' + name); return a.body.replace(m[0], '<p>' + opening + '</p>'); }
    } catch (e) { errors.push('opening repair ' + name + ': ' + String(e.message).slice(0, 140)); await sleep(1200); }
  }
  return null;
}

`;
const GATE_LINE = "    { const op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); reject(c, 'opening gate: ' + op); continue; } log('  opening gate pass'); }";
const GATE_REPAIR = `    { let op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); const fixed = await openingRepair(c, a, res.errors); if (fixed) { a.body = cleanBody(cleanBody(sanitize(fixed))); op = openingProblem(a.body); } if (op) { reject(c, 'opening gate: ' + op); continue; } log('  opening gate pass after repair'); } else log('  opening gate pass'); }`;
if (s.includes('async function openingRepair(') || s.includes('function openingRepairNoAi(')) { /* already there */ }
else if (s.includes(GATE_LINE)) {
  s = s.replace('function check(a, cats) {', REPAIR_FN + 'function check(a, cats) {');
  s = s.replace(GATE_LINE, GATE_REPAIR);
  applied.push('two-sentence opening repair');
} else missing.push('two-sentence opening repair');


// 10) quota guard on the number of candidates (owner via main, 19 Dec 2026)
// Half the day's allowance was spent by mid-afternoon, and the opening repair adds one call for every rejected
// candidate. When the day has spent 450 calls before 20:00 local, a run takes fewer candidates. The quality
// rules, the word floor and the retry limits do not move: only how many candidates one run may try.
const TRY_OLD = "  const MAX_TRY = +(E.MAX_TRY || Math.min(uniq.length, 8));";
const TRY_NEW = `  const MAX_TRY = +(E.MAX_TRY || Math.min(uniq.length, 8));
  // Quota guard (owner via main, 19 Dec 2026): publishing every day matters more than the number of articles.
  // At 450 calls before 20:00 Cairo this run takes fewer candidates - the floors and the retries never move.
  const spendNow = (() => { try { return +((rj(AI_BUDGET_FILE, {}) || {}).calls) || 0; } catch { return 0; } })();
  const cairoHour = +new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date());
  const CAND_CAP_SPEND = +(E.CAND_CAP_SPEND || 450);
  const CAND_CAP_LATE = +(E.CAND_CAP_LATE || 3);
  const lateSpend = spendNow >= CAND_CAP_SPEND && cairoHour < 20;
  const TRY_LIMIT = lateSpend ? Math.min(MAX_TRY, CAND_CAP_LATE) : MAX_TRY;
  if (lateSpend) log('  quota guard: ' + spendNow + ' calls used before 20:00 - this run takes ' + TRY_LIMIT + ' candidate(s) instead of ' + MAX_TRY);`;
const LOOP_OLD = "  for (const c of uniq.slice(0, MAX_TRY)) {";
const LOOP_NEW = "  for (const c of uniq.slice(0, TRY_LIMIT)) {";
// 15) the candidate cap moves out too (owner via main, 19 Dec 2026): ai-budget.mjs already continues with one
// candidate when the day is tight, so a second cap here would be a second rule for the same decision. What stays
// in this file is the opening repair and the rule that a run never ends empty.
const TRY_ADDED_RE = /  \/\/ Quota guard \(owner via main, 19 Dec 2026\)[\s\S]*?if \(lateSpend\) log\('  quota guard: '[\s\S]*?MAX_TRY\);\n/;
if (s.includes('const TRY_LIMIT = lateSpend')) {
  s = s.replace(TRY_ADDED_RE, '');
  s = s.replace(LOOP_NEW, LOOP_OLD);
  if (!s.includes('TRY_LIMIT')) applied.push('removed the duplicate candidate cap');
  else missing.push('remove the duplicate candidate cap');
}


// 11) the opening repair becomes a code rule, not an AI call (owner via main, 19 Dec 2026)
// A rejected opening is a sentence-order problem, and the sentences already exist in the draft: the one that
// carries the fact (a number or a company name) moves to the front with the sentence after it. No generation,
// no extra call, nothing invented. The AI repair cost one call per rejected candidate and doubled the day's
// spend, which stopped publishing for four hours - that trade is not worth it.
const AI_REPAIR_RE = /\n\/\/ Section 9 \(content-machine task agent[\s\S]*?\nasync function openingRepair\(c, a, errors\) \{[\s\S]*?\n\}\n\n/;
const REPAIR2_FN = `// Section 11 (owner via main, 19 Dec 2026): the opening repair costs no AI call. A rejected opening is a
// sentence-order problem, and the sentences already exist in the draft: the one carrying the fact (a number
// or a company name) moves to the front, with the sentence after it. Nothing is generated and nothing invented.
function openingRepairNoAi(a) {
  const body = String(a.body || '');
  const paras = [...body.matchAll(/<p[^>]*>([\\s\\S]*?)<\\/p>/gi)];
  if (!paras.length) return null;
  const stripTags = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
  const sentences = (t) => stripTags(t).split(/(?<=[.!؟])\\s+/).filter(Boolean);
  const fits = (s) => s.split(' ').filter(Boolean).length <= 35;
  const first = sentences(paras[0][1]);
  const f1 = first.findIndex((s) => OPENING_FACT.test(s) && fits(s));
  if (f1 >= 0) {
    const head = f1 === 0 ? first.slice(0, 2)
      : [first[f1], (first[f1 + 1] && fits(first[f1 + 1]) ? first[f1 + 1] : first[0])].filter(Boolean);
    const rest = first.filter((s) => !head.includes(s));
    return body.replace(paras[0][0], '<p>' + head.join(' ') + '</p>' + (rest.length ? '<p>' + rest.join(' ') + '</p>' : ''));
  }
  for (let i = 1; i < paras.length; i++) {
    const ss = sentences(paras[i][1]);
    const k = ss.findIndex((s) => OPENING_FACT.test(s) && fits(s));
    if (k < 0) continue;
    const moved = [ss[k]];
    if (ss[k + 1] && fits(ss[k + 1])) moved.push(ss[k + 1]);
    const remain = ss.filter((s) => !moved.includes(s));
    let out = body.replace(paras[i][0], remain.length ? '<p>' + remain.join(' ') + '</p>' : '');
    out = out.replace(paras[0][0], '<p>' + moved.join(' ') + '</p>' + paras[0][0]);
    return out;
  }
  return null;
}

`;
const CALL_OLD = "const fixed = await openingRepair(c, a, res.errors);";
const CALL_NEW = "const fixed = openingRepairNoAi(a);";
if (s.includes('function openingRepairNoAi(a)')) { /* already there */ }
else if (s.includes(CALL_OLD)) {
  s = s.replace(AI_REPAIR_RE, '\n');
  s = s.replace('function check(a, cats) {', REPAIR2_FN + 'function check(a, cats) {');
  s = s.replace(CALL_OLD, CALL_NEW);
  applied.push('opening repair without an AI call');
} else missing.push('opening repair without an AI call');


// 12) a run never ends empty (owner via main, 19 Dec 2026)
// The opening gate is the one rule that can be imperfect without making the article wrong: a weak first
// paragraph is a defect to fix, not a reason to lose the whole day. When the sentence reorder cannot fix it,
// the draft goes on through every other gate, and if it clears them all it publishes with the weakness logged
// for review. The word floor, the number rules, the structure, the title guard and the editorial layer do not move.
const GATE2_OLD = "if (op) { reject(c, 'opening gate: ' + op); continue; } log('  opening gate pass after repair');";
const GATE2_NEW = "if (op) { a.weak_opening = op; log('  opening gate: still weak after the reorder (' + op + ') - publishes only if every other gate passes'); } else log('  opening gate pass after repair');";
const PUB_OLD = "    res.published = { trend_desk: TREND_DESK, id, title: entry.title, url: entry.techdose_link, telegram_summary: String(a.telegram_summary || entry.excerpt), image: entry.image };";
const PUB_NEW = `    res.published = { trend_desk: TREND_DESK, id, title: entry.title, url: entry.techdose_link, telegram_summary: String(a.telegram_summary || entry.excerpt), image: entry.image };
    // logged, never silent: a weak opening is a review item, and the record says which article and why
    if (a.weak_opening) {
      res.weak_opening = a.weak_opening;
      entry.opening_weak = a.weak_opening;
      log('  PUBLISHED WITH A WEAK OPENING: ' + a.weak_opening + ' - queued for review');
      try { const wk = rj('data/health/weak-openings.json', []); wk.unshift({ at: now.toISOString(), id: entry.id, title: entry.title, problem: a.weak_opening, words: q.words }); wj('data/health/weak-openings.json', wk.slice(0, 200)); } catch (e) { log('  weak-opening log failed', e.message); }
    }`;
if (s.includes('PUBLISHED WITH A WEAK OPENING')) { /* already there */ }
else if (s.includes(GATE2_OLD) && s.includes(PUB_OLD)) {
  s = s.replace(GATE2_OLD, GATE2_NEW);
  s = s.replace(PUB_OLD, PUB_NEW);
  applied.push('weak opening publishes with a review record');
} else missing.push('weak opening publishes with a review record');


// 13) the day never goes silent (owner via main, 19 Dec 2026)
// The pacing allowance is spend against the clock: once a run's spend runs ahead of it, every later run is
// deferred and the site stops publishing while the budget is still half full. Publishing stopped at 11:15 and
// stayed stopped for five hours for exactly this reason. When nothing has been published for three hours, one
// run may proceed even if the pacing allowance is behind - the hard daily budget still binds.
const PACE_OLD = "  if (!DRY_RUN && E.MOCK_AI !== '1' && budget.calls >= allowance) {";
const PACE_NEW = `  // three silent hours lift the pacing gate (the hard budget still binds)
  const lastPubAt = (rj(INDEX, []) || []).map(a => a.date).filter(Boolean).sort().pop() || '';
  const silentHours = lastPubAt ? (Date.now() - Date.parse(lastPubAt)) / 3600000 : 99;
  const silentTooLong = silentHours >= 3 && budget.calls < AI_DAILY_BUDGET;
  if (silentTooLong && budget.calls >= allowance) log('  pacing: ' + Math.round(silentHours) + 'h since the last publish - this run proceeds even though the allowance is ' + allowance);
  if (!DRY_RUN && E.MOCK_AI !== '1' && budget.calls >= allowance && !silentTooLong) {`;
// 14) one rule, one place (owner via main, 19 Dec 2026): ops made scripts/ai-budget.mjs the single quota
// decision - it continues with one candidate when the day is tight instead of deferring the run. An exception
// here would be a second rule in a second file, so it is removed: the pacing gate below is the original line.
const PACE_ADDED_RE = /  \/\/ three silent hours lift the pacing gate \(the hard budget still binds\)\n[\s\S]*?if \(!DRY_RUN && E\.MOCK_AI !== '1' && budget\.calls >= allowance && !silentTooLong\) \{/;
if (s.includes('silentTooLong')) {
  s = s.replace(PACE_ADDED_RE, PACE_OLD);
  if (!s.includes('silentTooLong')) applied.push('removed the duplicate pacing exception');
  else missing.push('remove the duplicate pacing exception');
}


// 16) check the editorial layer before spending a call on the source (owner via main, 19 Dec 2026)
// A source with no site data behind it cannot carry an editorial layer, and the layer rule refuses the draft
// after the whole generation has been paid for ("no editorial layer for The Verge" cost a full candidate).
// groundFacts() is a local lookup with no AI call, so the check belongs at source selection: a source that
// cannot carry a layer is not generated from at all. The pool is never emptied: if nothing qualifies, the run
// keeps its candidates and says so in the log.
const POOL_OLD = "  const MAX_TRY = +(E.MAX_TRY || Math.min(uniq.length, 8));";
const POOL_NEW = `  // A source with no site data behind it cannot carry an editorial layer (owner via main, 19 Dec 2026). The
  // check costs nothing here and saves the whole generation on a draft that would be refused at the end.
  { const grounded = uniq.filter(c => { try { return groundFacts(c).length > 0; } catch { return false; } });
    if (grounded.length) { log('  source gate: ' + grounded.length + ' of ' + uniq.length + ' candidates carry site data for the layer; ' + (uniq.length - grounded.length) + ' skipped before any AI call'); uniq.length = 0; uniq.push(...grounded); }
    else log('  source gate: none of ' + uniq.length + ' candidates carries site data - the run keeps them and will refuse the layer'); }
  const MAX_TRY = +(E.MAX_TRY || Math.min(uniq.length, 8));`;
const PROMPT_OLD = "أعد JSON بهذه الحقول بالضبط:";
const PROMPT_NEW = `- كل رقم في المقال لازم يكون مكتوبا حرفيا في المصدر أو في «بيانات موثقة» أعلاه. ممنوع أي تقدير أو حساب من عندك، وممنوع «حوالي» أو «أكثر من» لأي رقم غير مذكور، وممنوع رقم من معرفتك العامة.
أعد JSON بهذه الحقول بالضبط:`;
if (s.includes('source gate:')) { /* already there */ }
else if (s.includes(POOL_OLD) && s.includes(PROMPT_OLD)) {
  s = s.replace(POOL_OLD, POOL_NEW);
  s = s.replace(PROMPT_OLD, PROMPT_NEW);
  applied.push('source gate before generation + numbers only from the source');
} else missing.push('source gate before generation');


// 17) the last quota gate leaves generate.mjs (owner via main, 19 Dec 2026)
// This file still deferred its own run with "AI budget: 419/600 calls used today, 373 allowed by this hour",
// which is a second quota rule and the thing that stopped publishing at 11:15. ai-budget.mjs owns that
// decision now (it continues with one candidate when the day is tight and refuses only at the hard ceiling),
// so the pacing gate and the allowance it reads are removed here.
const GATE3_RE = /\n  \/\/ Budget gate runs after finish\(\) is defined[\s\S]*?\n    return finish\('deferred_quota'\);\n  \}/;
const ALLOW_RE = /\nfunction budgetAllowance\(\) \{[\s\S]*?\n\}\n/;
if (s.includes('function budgetAllowance()')) {
  s = s.replace(GATE3_RE, '');
  s = s.replace(ALLOW_RE, '\n');
  if (!s.includes('Budget gate runs') && !s.includes('function budgetAllowance')) applied.push('removed the in-file quota gate and its allowance');
  else missing.push('remove the in-file quota gate');
} else if (s.includes('Budget gate runs')) { missing.push('remove the in-file quota gate'); }


// 18) the dead reference left by section 17 (owner via main, 19 Dec 2026)
// Removing the pacing gate took `const budget = budgetState()` with it, but the per-candidate check still read
// budget.calls: every run died with "ReferenceError: budget is not defined" before trying a single candidate.
// That check was a second quota rule anyway, so it goes too - ai-budget.mjs is the only place that decides.
const DEAD_RE = /\n    if \(AI_OK\.n \+ budget\.calls >= AI_DAILY_BUDGET\) \{[\s\S]*?\n      return finish\('deferred_quota'\);\n    \}/;
if (s.includes('budget.calls')) {
  s = s.replace(DEAD_RE, '');
  if (!s.includes('budget.calls')) applied.push('removed the dead budget.calls reference');
  else missing.push('remove the dead budget.calls reference');
}


// 19) length is enforced by structure, not by asking (owner via main, 19 Dec 2026)
// The prompt asked for 750-950 words and 3-5 <h2> sections with 3-5 sentences each. Four sections of two
// paragraphs is ~400 words, which is exactly what the drafts came back at (median 387) while the length line
// was ignored. The structure now implies the length: six sections, two paragraphs each, 120-160 words per
// section. The floor itself does not move.
const STRUCT_OLD = "- بنية المقال بالترتيب: (1) ماذا حدث في فقرة افتتاحية واضحة، (2) لماذا يهم القارئ العربي (استنتاج مبني فقط على وقائع المصدر، بدون اختلاق تأثير على مصر أو الأسواق العربية)، (3) أبرز النقاط في قائمة <ul>، (4) ما الذي لم يتأكد بعد أو ما الخطوة التالية.";
const STRUCT_NEW = "- بنية المقال إلزامية وعدد الأقسام جزء منها: ستة أقسام على الأقل، لكل قسم عنوان <h2> قصير وفقرتان على الأقل، وكل فقرة من 3 إلى 5 جمل (120 إلى 160 كلمة للقسم). ترتيب الأقسام: (1) ماذا حدث في فقرة افتتاحية واضحة، (2) لماذا يهم القارئ العربي (استنتاج مبني فقط على وقائع المصدر، بدون اختلاق تأثير على مصر أو الأسواق العربية)، (3) أبرز النقاط في قائمة <ul>، (4) التفاصيل التقنية أو الأرقام كما وردت في المصدر، (5) المقارنة بما سبقه أو بمنافسيه مما ذكره المصدر فقط، (6) ما لم يتأكد بعد والخطوة التالية. لو كان المصدر لا يحتمل أحد الأقسام فاكتبه عن تفصيل آخر من المصدر نفسه، ولا تحذف القسم ولا تقصّر المقال.";
const LEN_OLD = "- طول المقال إلزامي: لا يقل أبداً عن 750 كلمة ولا يزيد عن 950 كلمة (استهدف 800).";
const LEN_NEW = "- طول المقال إلزامي: لا يقل أبداً عن 750 كلمة ولا يزيد عن 950 كلمة (استهدف 800)، وهو نتيجة مباشرة للأقسام الستة: 6 × 120 إلى 160 كلمة = 720 إلى 960 كلمة.";
if (s.includes('بنية المقال إلزامية وعدد الأقسام')) { /* already there */ }
else if (s.includes(STRUCT_OLD) && s.includes(LEN_OLD)) {
  s = s.replace(STRUCT_OLD, STRUCT_NEW);
  s = s.replace(LEN_OLD, LEN_NEW);
  applied.push('six-section structure that implies the word floor');
} else missing.push('six-section structure');


// 20) an allow-list of numbers before generation, and a proofread that survives a 503 (owner via main, 19 Dec 2026)
// The number check removed 224 words from a 785-word draft because the model invented figures it could not know
// were forbidden. The source already contains every number the article may use, so the prompt now carries them
// as an explicit list: anything not on it is out. And a transient 503 on the proofread step used to end the run,
// so the same call is retried twice before it is treated as a failure.
const ALLOWED_FN = `// Every number that appears in the source, as the only numbers the article may use (owner via main, 19 Dec 2026).
function allowedNumbers(c) {
  const text = [c.title, c.fullText, (c.extra || []).map(x => x.text || x.title).join(' ')].filter(Boolean).join(' ');
  const out = [];
  for (const m of String(text).match(/[0-9]+(?:[.,][0-9]+)?/g) || []) {
    const v = m.replace(/,/g, '');
    if (!out.includes(v)) out.push(v);
    if (out.length >= 40) break;
  }
  return out;
}

`;
const PROMPT_ANCHOR2 = "أعد JSON بهذه الحقول بالضبط:";
const PROMPT_WITH_ALLOWED = "${(() => { const nums = allowedNumbers(c); return nums.length ? '- الأرقام المسموحة في هذا المقال هي دي فقط: ' + nums.join('، ') + '. أي رقم غير موجود في القائمة ممنوع تماما، حتى لو كنت متأكدا منه.\\n' : ''; })()}أعد JSON بهذه الحقول بالضبط:";
const PROOF_OLD = "    try { const out = parseJSON(await fn()); if (out && typeof out.body === 'string' && out.body.length > 100) { log('  proofread via', name); return out.body; } }\n    catch (e) { errors.push('proofread ' + name + ': ' + String(e.message).slice(0, 160)); await sleep(1500); }";
const PROOF_NEW = `    for (let attempt = 1; attempt <= 3; attempt++) {
      try { const out = parseJSON(await fn()); if (out && typeof out.body === 'string' && out.body.length > 100) { log('  proofread via', name); return out.body; } break; }
      catch (e) {
        const msg = String(e.message).slice(0, 160);
        // a 503 is the provider being busy, not the article being wrong: wait and try the same call again
        if (e.status === 503 && attempt < 3) { log('  proofread ' + name + ' 503 - retry ' + attempt + '/2'); await sleep(4000 * attempt); continue; }
        errors.push('proofread ' + name + ': ' + msg); await sleep(1500); break;
      }
    }`;
if (s.includes('function allowedNumbers(c)')) { /* already there */ }
else if (s.includes(PROMPT_ANCHOR2) && s.includes(PROOF_OLD)) {
  s = s.replace('function userPrompt(c, recentTitles, cats) {', ALLOWED_FN + 'function userPrompt(c, recentTitles, cats) {');
  s = s.replace(PROMPT_ANCHOR2, PROMPT_WITH_ALLOWED);
  s = s.replace(PROOF_OLD, PROOF_NEW);
  applied.push('number allow-list in the prompt + proofread retries');
} else missing.push('number allow-list');


// 21) the draft overshot the ceiling, and empty list items killed it (owner via main, 19 Dec 2026)
// With six sections the first draft came back at 1,045 words (ceiling 950) and was rejected as "body too long",
// and three empty <li> elements failed the structure check. The section target is tightened so 750-900 is the
// natural result, and empty list items are removed in code instead of failing an otherwise good article.
const STRUCT2_OLD = "- بنية المقال إلزامية وعدد الأقسام جزء منها: ستة أقسام على الأقل، لكل قسم عنوان <h2> قصير وفقرتان على الأقل، وكل فقرة من 3 إلى 5 جمل (120 إلى 160 كلمة للقسم).";
const STRUCT2_NEW = "- بنية المقال إلزامية وعدد الأقسام جزء منها: ستة أقسام على الأقل، لكل قسم عنوان <h2> قصير وفقرتان على الأقل، وكل فقرة من 3 إلى 4 جمل، والهدف 130 كلمة للقسم (يعني 780 كلمة للمقال).";
const LEN2_OLD = "ومجموع المقال 720 إلى 960 كلمة";
const LEN2_NEW = "ومجموع المقال 750 إلى 900 كلمة";
const CLEAN_OLD = "    a.body = cleanBody(cleanBody(sanitize(String(a.body || ''))));";
const CLEAN_NEW = `    a.body = cleanBody(cleanBody(sanitize(String(a.body || ''))));
    // an empty list item is a formatting slip, not a reason to lose the article (owner via main, 19 Dec 2026)
    { const before = a.body; a.body = a.body.replace(/<li>\\s*<\\/li>/gi, '').replace(/<ul>\\s*<\\/ul>/gi, ''); if (a.body !== before) log('  removed empty list items'); }`;
if (s.includes('removed empty list items')) { /* already there */ }
else if (s.includes(STRUCT2_OLD)) {
  s = s.replace(STRUCT2_OLD, STRUCT2_NEW);
  s = s.replace(LEN2_OLD, LEN2_NEW);
  s = s.replace(CLEAN_OLD, CLEAN_NEW);
  applied.push('tighter section target + empty list items removed');
} else missing.push('tighter section target');


// 22) unverified years were eating the article, and the recovery pass added more of them (owner via main, 19 Dec 2026)
// Run 50506919138: draft 747 words, number check dropped 12 sentences (2027, 2029, 2026, 2014, 2023, 2024) -> 538,
// the recovery expansion pushed it back to 698 and the second check dropped 5 more -> 604w, under the 650 floor.
// Years are the number the model invents most, so they are named in both prompts, and the recovery expansion is
// asked for prose with no numbers at all so it cannot be dropped a second time.
const YEAR_OLD = "- لا تضف أي رقم أو اسم أو تاريخ أو سعر غير موجود حرفيا في نص المصدر. إذا لم يذكر المصدر شيئا لا تخمنه، ولا تقربه ولا تجمعه ولا تحسبه من أرقام أخرى.";
const YEAR_NEW = YEAR_OLD + "\n- السنة نفسها رقم: أي سنة (2023، 2026، 2027…) لازم تكون مكتوبة حرفيا في المصدر. لو المصدر مش ذاكر السنة اكتب «العام المقبل» أو «السنة الجارية» بدل الرقم، لأن أي جملة فيها سنة غير موجودة في المصدر بتتشال من المقال.";
const ADD_OLD = "- معلومات جديدة من نص المصدر فقط، وبدون أي رقم أو اسم أو تاريخ أو سعر أو مواصفة غير موجودة حرفيا فيه.";
const ADD_NEW = ADD_OLD + "\n- السنة رقم هنا كمان: ممنوع أي سنة مش مكتوبة حرفيا في المصدر، اكتب «العام المقبل» أو «السنة الجارية» بدلها.${opts && opts.noNumbers ? '\\n- الإضافة دي بدون أي رقم خالص: لا سنة ولا نسبة ولا سعر ولا رقم قياسي. كلام نوعي مبني على وقائع المصدر بس.' : ''}";
const APPEND_SIG_OLD = "async function appendParagraphs(c, body, need, words, errors) {";
const APPEND_SIG_NEW = "async function appendParagraphs(c, body, need, words, errors, opts) {";
const EXPAND_SIG_OLD = "async function expandInPlace(c, a, errors, tag) {";
const EXPAND_SIG_NEW = "async function expandInPlace(c, a, errors, tag, opts) {";
const ASK_OLD = "ask: ({ need, words, body }) => appendParagraphs(c, body, need, words, errors),";
const ASK_NEW = "ask: ({ need, words, body }) => appendParagraphs(c, body, need, words, errors, opts),";
const POST_OLD = "rounds += await expandInPlace(c, a, res.errors, 'post-number');";
const POST_NEW = "rounds += await expandInPlace(c, a, res.errors, 'post-number', { noNumbers: true });";
if (s.includes("YEAR_NEW") || s.includes("الإضافة دي بدون أي رقم خالص")) { /* already there */ }
else if (s.includes(YEAR_OLD) && s.includes(ADD_OLD) && s.includes(APPEND_SIG_OLD) && s.includes(EXPAND_SIG_OLD) && s.includes(ASK_OLD) && s.includes(POST_OLD)) {
  s = s.replace(YEAR_OLD, YEAR_NEW);
  s = s.replace(ADD_OLD, ADD_NEW);
  s = s.replace(APPEND_SIG_OLD, APPEND_SIG_NEW);
  s = s.replace(EXPAND_SIG_OLD, EXPAND_SIG_NEW);
  s = s.replace(ASK_OLD, ASK_NEW);
  s = s.replace(POST_OLD, POST_NEW);
  applied.push('year rule in both prompts + number-free recovery expansion');
} else missing.push('year rule');


// 23) the current year is a clock fact, and one duplicated paragraph must not cost the article (owner via main, 19 Dec 2026)
// Run 50507358205: the number-free recovery worked (592 -> 703 words, "recovered after the number check"), then the
// article died on "structure 1 duplicated paragraph(s)". And the sentence drops were still all years (2026, 2027,
// 2029, 2014, 2023, 2024) because the two-source rule cannot corroborate a calendar year. The current year is now
// read from the Cairo clock and treated as allowed, and a paragraph the merge appended twice is removed in code.
const S23_ALLOW_OLD = "    if (out.length >= 40) break;\n  }\n  return out;\n}";
const S23_ALLOW_NEW = "    if (out.length >= 40) break;\n  }\n  const cy = cairoYear(); if (!out.includes(cy)) out.push(cy);\n  return out;\n}";
const S23_HELPER_OLD = "function allowedNumbers(c) {";
const S23_HELPER_NEW = `function cairoYear() { return new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date()); }
// A year is read from the clock, not from the source: append the current one so the two-source rule can corroborate it.
function withClockYears(c) {
  const y = cairoYear();
  const copy = Object.assign({}, c);
  copy.fullText = String(c.fullText || '') + ' ' + y;
  copy.extra = (c.extra || []).map(x => Object.assign({}, x, { text: String(x.text || '') + ' ' + y }));
  return copy;
}
// The structure check flags a paragraph whose first 80 characters repeat one already in the body. Removing the
// repeat is the repair; losing a finished article over it is not.
function dedupeParagraphs(html) {
  const seen = new Set(); let removed = 0;
  const body = String(html || '').replace(/<p[^>]*>((?:(?!<\\/p>).)*?)<\\/p>/gs, (m, inner) => {
    const key = String(inner).replace(/<[^>]+>|&nbsp;|&#160;/g, '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    if (key.length <= 60) return m;
    if (seen.has(key)) { removed++; return ''; }
    seen.add(key); return m;
  });
  return { body, removed };
}
function allowedNumbers(c) {`;
const S23_FC1_OLD = "try { fc = bodyFactCheck(a.body, c); }";
const S23_FC1_NEW = "try { fc = bodyFactCheck(a.body, withClockYears(c)); }";
const S23_FC2_OLD = "const fc2 = bodyFactCheck(a.body, c);";
const S23_FC2_NEW = "const fc2 = bodyFactCheck(a.body, withClockYears(c));";
const S23_FC3_OLD = "const fc3 = bodyFactCheck(a.body, c);";
const S23_FC3_NEW = "const fc3 = bodyFactCheck(a.body, withClockYears(c));";
const S23_STRUCT_OLD = "    try { sp = structureProblems(a.body); } catch (e) { log('  structure check failed, publishing as-is:', e.message); }";
const S23_STRUCT_NEW = "    try { const dd = dedupeParagraphs(a.body); if (dd.removed) { a.body = dd.body; q = check(a, cats); log('  removed ' + dd.removed + ' duplicated paragraph(s), words now ' + q.words); if (q.words < MIN_WORDS) { rounds += await expandInPlace(c, a, res.errors, 'post-dedupe', { noNumbers: true }); q = check(a, cats); log('  after dedupe expansion: ' + q.words + ' words'); } } } catch (e) { log('  dedupe failed:', e.message); }\n" + S23_STRUCT_OLD;
if (s.includes('dedupeParagraphs(a.body)')) { /* already there */ }
else if (s.includes(S23_ALLOW_OLD) && s.includes(S23_HELPER_OLD) && s.includes(S23_FC1_OLD) && s.includes(S23_FC2_OLD) && s.includes(S23_FC3_OLD) && s.includes(S23_STRUCT_OLD)) {
  s = s.replace(S23_ALLOW_OLD, S23_ALLOW_NEW);
  s = s.replace(S23_HELPER_OLD, S23_HELPER_NEW);
  s = s.replace(S23_FC1_OLD, S23_FC1_NEW);
  s = s.replace(S23_FC2_OLD, S23_FC2_NEW);
  s = s.replace(S23_FC3_OLD, S23_FC3_NEW);
  s = s.replace(S23_STRUCT_OLD, S23_STRUCT_NEW);
  applied.push('current year allowed + duplicated paragraph removed in code');
} else missing.push('current year + dedupe');


// 24) the no-number rule for the recovery expansion also silenced the layer, and the layer retry came back short
// (owner via main, 19 Dec 2026). Run 50507760119: the body recovered 539 -> 813, then the layer from both expansion
// calls was rejected as "the text does not carry any declared fact" (the fact's number was suppressed by the
// no-number rule), and the plain retry wrote 37 words against a 45-word floor. The rule now applies to the
// addition only, and the retry asks for 60+ words and names the number it must carry.
const S24_NONUM_OLD = "كلام نوعي مبني على وقائع المصدر بس.'";
const S24_NONUM_NEW = "كلام نوعي مبني على وقائع المصدر بس. (القاعدة دي على الإضافة بس: في analysis انقل رقم المعلومة الموثقة حرفيا زي ما هو مطلوب.)'";
const S24_RETRY_OLD = "اكتب طبقة تحريرية من 3 إلى 5 جمل (45 إلى 110 كلمة): معلومة واحدة ملموسة من البيانات الموثقة أعلاه (رقمها حرفيا) + رأي واضح للموقع. ابدأ بالمعلومة، بدون مقدمة عامة.";
const S24_RETRY_NEW = "اكتب طبقة تحريرية من 4 إلى 6 جمل، من 60 إلى 110 كلمات ولا تقل عن 60: معلومة واحدة ملموسة من البيانات الموثقة أعلاه بنفس رقمها حرفيا (الرقم لازم يظهر في النص زي ما هو مكتوب فوق) + رأي واضح للموقع. ابدأ بالمعلومة، بدون مقدمة عامة، وبدون أي رقم مش موجود في البيانات الموثقة.";
if (s.includes('S24 done') || s.includes(S24_RETRY_NEW)) { /* already there */ }
else if (s.includes(S24_NONUM_OLD) && s.includes(S24_RETRY_OLD)) {
  s = s.replace(S24_NONUM_OLD, S24_NONUM_NEW);
  s = s.replace(S24_RETRY_OLD, S24_RETRY_NEW);
  applied.push('layer keeps its number + longer layer retry');
} else missing.push('layer number rule');


// 25) the layer that rides along with an expansion call came back at 35-40 words against a 45-word floor
// (owner via main, 19 Dec 2026). Runs 50507642269 and 50507760119 both died on "no editorial layer" for this,
// after the body had already been recovered. The ask is raised everywhere the layer is requested.
const S25_SYS_OLD = "- أضف حقل analysis: طبقة تحريرية أصلية من 3 إلى 5 جمل (من 45 إلى 110 كلمة)";
const S25_SYS_NEW = "- أضف حقل analysis: طبقة تحريرية أصلية من 4 إلى 6 جمل (من 60 إلى 110 كلمات، ولا تقل عن 60)";
const S25_ASK_OLD = "- analysis: طبقة تحريرية من 3 إلى 5 جمل (45 إلى 110 كلمة)";
const S25_ASK_NEW = "- analysis: طبقة تحريرية من 4 إلى 6 جمل (60 إلى 110 كلمات، ولا تقل عن 60)";
const S25_FIN_OLD = "1) analysis: طبقة تحريرية من 3 إلى 5 جمل (45 إلى 110 كلمة)";
const S25_FIN_NEW = "1) analysis: طبقة تحريرية من 4 إلى 6 جمل (60 إلى 110 كلمات، ولا تقل عن 60)";
if (s.includes(S25_ASK_NEW)) { /* already there */ }
else if (s.includes(S25_SYS_OLD) && s.includes(S25_ASK_OLD) && s.includes(S25_FIN_OLD)) {
  s = s.split(S25_SYS_OLD).join(S25_SYS_NEW);
  s = s.split(S25_ASK_OLD).join(S25_ASK_NEW);
  s = s.split(S25_FIN_OLD).join(S25_FIN_NEW);
  applied.push('layer ask raised to 60+ words everywhere');
} else missing.push('layer ask length');


// 26) a title that repeats a published article is a selection problem, not a generation problem (main, 19 Dec 2026)
// Runs from 18:26 to 21:02 lost 7 slots to "gate: near-duplicate title" after paying for a full draft. The same
// comparison the gate makes is made here, before any AI call, so the slot goes to a candidate that can publish.
const S26_ANCHOR = "  // 18 Dec 2026 (owner via main): spend the scarce provider quota on the candidates most likely to clear the";
const S26_NEW = `  // 26) drop candidates that repeat a published title before any AI call (main, 19 Dec 2026)
  {
    const clashTitle = (c) => {
      for (const x of index.slice(0, 120)) {
        if (!x || !x.title) continue;
        try {
          if (c.qIntent ? (sameModelNumber(x.title, c.title) && jaccard(qTitleCore(x.title), qTitleCore(c.title)) > 0.4) : jaccard(x.title, c.title) > 0.4) return x.id;
        } catch { }
      }
      return '';
    };
    const kept = []; const hits = [];
    for (const c of uniq) { const hit = clashTitle(c); if (hit) hits.push(hit); else kept.push(c); }
    if (hits.length) { uniq.length = 0; uniq.push(...kept); log('  title pre-filter: ' + hits.length + ' candidate(s) repeat a published title (' + [...new Set(hits)].slice(0, 3).join(', ') + ')'); }
  }
` + S26_ANCHOR;
if (s.includes('title pre-filter:')) { /* already there */ }
else if (s.includes(S26_ANCHOR)) { s = s.replace(S26_ANCHOR, S26_NEW); applied.push('candidates repeating a published title dropped before any AI call'); }
else missing.push('title pre-filter');
// 27) the opening trim and the Arabic social line (main, 20 Dec 2026)
// (a) The dominant rejection is still "the first two sentences run N words before the answer": the repair
// reorders sentences but never trims the leading clause inside the first one. Trimming is code, not a call.
// (b) Seven articles shipped a social_title with no Arabic letter and one reached Facebook. The prompt rule is
// fixed, and a guard replaces any platform-facing line that has no Arabic with the Arabic title.
const S27_OPEN_ANCHOR = "    { let op = openingProblem(a.body);";
const S27_OPEN_NEW = `    { const tr = trimOpeningClauses(a.body); if (tr.changed) { a.body = cleanBody(cleanBody(sanitize(tr.body))); log('  opening trimmed: ' + tr.dropped + ' leading clause(s) removed, first sentence now ' + tr.words + ' words'); } }
` + S27_OPEN_ANCHOR;
const S27_FN_ANCHOR = "function check(a, cats) {";
const S27_FN_NEW = `// A long first sentence usually opens with a subordinate clause. The clause carries no fact, so it is
// dropped instead of failing the article. The fact clause is never dropped.
function trimOpeningClauses(body) {
  const html = String(body || '');
  const m = html.match(/<p[^>]*>([\\s\\S]*?)<\\/p>/i);
  if (!m) return { body: html, changed: false, dropped: 0, words: 0 };
  const strip = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
  const raw = strip(m[1]);
  const sentences = raw.split(/(?<=[.!؟])\\s+/).filter(Boolean);
  if (!sentences.length) return { body: html, changed: false, dropped: 0, words: 0 };
  let first = sentences[0];
  let dropped = 0;
  for (let i = 0; i < 3; i++) {
    const parts = first.split(/\\s*،\\s*/);
    if (parts.length < 2) break;
    const head = parts[0].trim();
    if (OPENING_FACT.test(head)) break;
    if (head.split(' ').filter(Boolean).length < 3) break;
    first = parts.slice(1).join('، ').trim();
    dropped++;
    if (first.split(' ').filter(Boolean).length <= 22) break;
  }
  for (let i = 0; i < 3; i++) {
    const w = first.split(' ').filter(Boolean).length;
    if (w <= 30) break;
    const parts = first.split(/\\s*،\\s*/);
    if (parts.length < 2) break;
    const cut = parts.slice(0, -1).join('، ').trim();
    if (!OPENING_FACT.test(cut)) break;
    first = cut; dropped++;
  }
  const words = first.split(' ').filter(Boolean).length;
  if (!dropped) return { body: html, changed: false, dropped: 0, words };
  const rebuilt = [first, ...sentences.slice(1)].join(' ');
  return { body: html.replace(m[0], '<p>' + rebuilt + '</p>'), changed: true, dropped, words };
}

function check(a, cats) {`;
const S27_GUARD_ANCHOR = "    const entry = {";
const S27_GUARD_NEW = `    // any line that goes to a platform must be Arabic (main, 20 Dec 2026)
    {
      const hasAr = (s) => /[\\u0600-\\u06FF]/.test(String(s || ''));
      const arTitle = () => { const t = String(a.title || '').trim(); return t.length <= 100 ? t : t.slice(0, 97).replace(/\\s+\\S*$/, '') + '…'; };
      const bodyText = String(a.body || '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
      const arLine = (min) => { let out = arTitle(); for (const s of bodyText.split(/(?<=[.!؟])\\s+/)) { if (out.length >= min) break; out += ' ' + s; } return out.trim(); };
      const fixed = [];
      for (const k of ['social_title', 'telegram_summary']) if (a[k] && !hasAr(a[k])) { a[k] = arTitle(); fixed.push(k); }
      if (a.meta_description && !hasAr(a.meta_description)) { a.meta_description = arLine(140).slice(0, 160); fixed.push('meta_description'); }
      if (a.excerpt && !hasAr(a.excerpt)) { a.excerpt = arLine(60); fixed.push('excerpt'); }
      if (fixed.length) log('  social-line guard: replaced non-Arabic ' + fixed.join(', ') + ' with the Arabic title');
    }
` + S27_GUARD_ANCHOR;
const S27_PROMPT_OLD = "- social_title: أول سطر لبوست السوشيال. لو الخبر عن شركة أو منتج أو لعبة معروفة، ابدأ بالاسم المعروف نفسه (بالإنجليزي زي ما هو: OpenAI، Samsung، GTA 6) وبعده الخبر.";
const S27_PROMPT_NEW = "- social_title: أول سطر لبوست السوشيال. لو الخبر عن شركة أو منتج أو لعبة معروفة، ابدأ بالاسم المعروف نفسه (بالإنجليزي زي ما هو: OpenAI، Samsung، GTA 6) وبعده الخبر. باقي السطر لازم يكون عربي: ممنوع سطر إنجليزي كامل، وممنوع ترجمة عنوان المصدر حرفيا.";
if (s.includes('social-line guard:')) { /* already there */ }
else if (s.includes(S27_OPEN_ANCHOR) && s.includes(S27_FN_ANCHOR) && s.includes(S27_GUARD_ANCHOR) && s.includes(S27_PROMPT_OLD)) {
  s = s.replace(S27_OPEN_ANCHOR, S27_OPEN_NEW);
  s = s.replace(S27_FN_ANCHOR, S27_FN_NEW);
  s = s.replace(S27_GUARD_ANCHOR, S27_GUARD_NEW);
  s = s.replace(S27_PROMPT_OLD, S27_PROMPT_NEW);
  applied.push('opening clause trim + Arabic social-line guard');
} else missing.push('opening trim + social guard');


// 28) the trim from section 27 cut at any comma and left sentence fragments (main, 20 Dec 2026)
// Checked offline against the 200 published bodies before the 07:00 run: 73 would have been cut, and the ones I
// read came out as fragments ("حيث بات بإمكان...", "وذلك في ظل..."). The cut now happens only when what remains
// opens with a reporting verb, and never when it leaves fewer than 5 words.
const S28_A = "function trimOpeningClauses(body) {";
const S28_B = "function check(a, cats) {";
const S28_FN = String.raw`const OPENING_VERB = /^(و?قد\s+)?(أعلنت|أعلن|كشفت|كشف|أطلقت|أطلق|قالت|قال|أضافت|أضاف|بدأت|بدأ|أتاحت|أتاح|أكدت|أكد|أجرت|أجرى|طرحت|طرح|أصدرت|أصدر|وقعت|وقع|قررت|قرر|اتفقت|اتفق|توصلت|توصل|أقرت|أقر|رفعت|رفع|خفضت|خفض|سجلت|سجل|حققت|حقق|أوقفت|أوقف|علقت|علق|تعتزم|تنوي|تخطط|أوضحت|أوضح|ذكرت|ذكر|أشارت|أشار|لفتت|نشرت|نشر|دشنت|دشن|أبرمت|أبرم|منحت|منح|حصلت|حصل|ستطلق|ستعلن|تستعد)\b/;
// A first sentence that opens with a subordinate clause is cut only when what remains can stand on its own:
// it has to start with a reporting verb. Cutting at any comma left fragments like "حيث بات بإمكان" and
// "وذلك في ظل" in the 200 published bodies (offline check, 20 Dec 2026). A broken sentence is worse than a long one.
function trimOpeningClauses(body) {
  const html = String(body || '');
  const m = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  if (!m) return { body: html, changed: false, dropped: 0, words: 0 };
  const strip = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = strip(m[1]).split(/(?<=[.!؟])\s+/).filter(Boolean);
  if (!sentences.length) return { body: html, changed: false, dropped: 0, words: 0 };
  const wc = (t) => t.split(' ').filter(Boolean).length;
  let first = sentences[0];
  let dropped = 0;
  for (let i = 0; i < 2; i++) {
    const parts = first.split(/\s*،\s*/);
    if (parts.length < 2) break;
    const head = parts[0].trim();
    const rest = parts.slice(1).join('، ').trim();
    if (OPENING_FACT.test(head)) break;
    if (wc(head) < 3) break;
    if (!OPENING_VERB.test(rest)) break;
    if (wc(rest) < 6) break;
    first = rest; dropped++;
    if (wc(first) <= 22) break;
  }
  const words = wc(first);
  if (!dropped || words < 5) return { body: html, changed: false, dropped: 0, words };
  const rebuilt = [first, ...sentences.slice(1)].join(' ');
  return { body: html.replace(m[0], '<p>' + rebuilt + '</p>'), changed: true, dropped, words };
}

`;
if (s.includes('OPENING_VERB') || !s.includes('trimOpeningClauses(a.body)')) { /* nothing to do */ }
else {
  const a = s.indexOf(S28_A), b = s.indexOf(S28_B);
  if (a >= 0 && b > a) { s = s.slice(0, a) + S28_FN + s.slice(b); applied.push('trim only before a reporting verb, never below 5 words'); }
  else missing.push('trim rewrite');
}


// 29) the clause trim is withdrawn (main, 20 Dec 2026). Offline against the 200 published bodies: the wide
// version cut 73 openings and left fragments in every one I read; the narrow version cut 0 of 200. So the trim
// cannot help this corpus and can only damage it. The gate is a quality signal, not a publish blocker, so the
// fix goes to the prompt: a hard length bound on the first sentence, which is what the rejection measures.
const S29_CALL = "    { const tr = trimOpeningClauses(a.body); if (tr.changed) { a.body = cleanBody(cleanBody(sanitize(tr.body))); log('  opening trimmed: ' + tr.dropped + ' leading clause(s) removed, first sentence now ' + tr.words + ' words'); } }\n";
const S29_PROMPT_OLD = "- الجملتان الأولى إلزاميتان وبالشكل ده:";
const S29_PROMPT_NEW = "- الجملتان الأولى إلزاميتان وبحد أقصى 20 كلمة للجملة الأولى و40 كلمة للجملتين معاً، وممنوع أي شق تمهيدي قبل الواقعة، وبالشكل ده:";
if (s.includes(S29_PROMPT_NEW)) { /* already there */ }
else if (s.includes(S29_CALL) && s.includes(S29_PROMPT_OLD)) {
  s = s.replace(S29_CALL, '');
  const a = s.indexOf('const OPENING_VERB');
  const b = s.indexOf('function check(a, cats) {');
  if (a >= 0 && b > a) s = s.slice(0, a) + s.slice(b);
  s = s.replace(S29_PROMPT_OLD, S29_PROMPT_NEW);
  applied.push('clause trim withdrawn, first-sentence length bound added to the prompt');
} else missing.push('trim withdrawal');


// 30) the same-event guard read the price-page template as an entity name (main, 20 Dec 2026).
// All three rejections on 20 Dec were "same event within 72h: ومواصفات": entityKey() took the first long word of a
// question-desk title, so every price/spec candidate shared one key and was treated as a repeat of the last one.
// Template words are now skipped so the model name decides, as in the title check.
const S30_OLD = "  const stop = new Set(['هذه', 'هذا', 'بعد', 'قبل', 'حول', 'خلال', 'ضد', 'بين', 'على', 'إلى', 'من', 'في', 'عن', 'كيف', 'لماذا', 'أفضل', 'جديد', 'جديدة']);";
const S30_NEW = "  const stop = new Set(['هذه', 'هذا', 'بعد', 'قبل', 'حول', 'خلال', 'ضد', 'بين', 'على', 'إلى', 'من', 'في', 'عن', 'كيف', 'لماذا', 'أفضل', 'افضل', 'جديد', 'جديدة', 'ومواصفات', 'مواصفات', 'سعر', 'أسعار', 'اسعار', 'ومقارنة', 'مقارنة', 'أماكن', 'اماكن', 'يستحق', 'الشراء', 'شراء', 'موعد', 'الإطلاق', 'الاطلاق', 'دليل', 'مراجعة', 'ومراجعة', 'أخبار', 'اخبار']);";
if (s.includes("'ومواصفات'")) { /* already there */ }
else if (s.includes(S30_OLD)) { s = s.replace(S30_OLD, S30_NEW); applied.push('price-page template words no longer count as an entity name'); }
else missing.push('entity key template words');


// 31) a weak opening no longer publishes, and the same story from another outlet is caught (main, 20 Dec 2026)
// Run 50585902005 published a Gemini Helium article with a 57-word opening, and that story was published the day
// before from 9to5google. Main's rule: a weak opening does not publish, and fewer articles is acceptable. The
// duplicate slipped through because the Arabic titles differ (هيليوم vs Helium) while the source headlines are
// the same story, so the source headline is compared too.
const S31_GATE_OLD = "if (op) { a.weak_opening = op; log('  opening gate: still weak after the reorder (' + op + ') - publishes only if every other gate passes'); }";
const S31_GATE_NEW = "if (op) { res.errors.push('opening gate: ' + op); log('  opening gate: still weak after the reorder (' + op + ') - candidate rejected'); reject(c, 'opening gate: ' + op); continue; }";
const S31_SE_ANCHOR = "  const ofEntity = recent.filter(a => [a.title, ...(a.tags || []), a.primary_company || ''].join(' ').toLowerCase().includes(key));";
const S31_SE_NEW = "  // same story from another outlet: the Arabic titles differ, the Latin product names do not (main, 20 Dec 2026)\n  {\n    const EN_STOP = new Set(['with', 'from', 'that', 'this', 'have', 'will', 'been', 'they', 'their', 'about', 'after', 'into', 'over', 'more', 'than', 'which', 'while', 'when', 'what', 'your', 'also', 'just', 'says', 'said', 'report', 'news', 'update', 'could', 'would', 'should', 'these', 'those', 'there', 'here', 'then', 'them', 'made', 'make', 'first', 'best', 'new', 'model', 'models', 'the', 'and', 'for']);\n    const lat = (t) => new Set(String(t || '').replace(/[^A-Za-z0-9 ]/g, ' ').toLowerCase().split(/ +/).filter(w => w.length > 3 && !EN_STOP.has(w)));\n    const mine = lat(title + ' ' + (c.title || ''));\n    if (mine.size) {\n      const df = {};\n      for (const a of index.slice(0, 60)) for (const w of lat((a.title || '') + ' ' + (a.source_title || ''))) df[w] = (df[w] || 0) + 1;\n      const clash = recent.find(a => {\n        const theirs = lat((a.title || '') + ' ' + (a.source_title || ''));\n        let sh = 0, rare = 0;\n        for (const w of mine) if (theirs.has(w)) { sh++; if ((df[w] || 0) <= 2) rare++; }\n        return sh >= 2 && rare >= 1;\n      });\n      if (clash) return 'same source story as ' + clash.id;\n    }\n  }\n" + S31_SE_ANCHOR;
if (s.includes('same source story as')) { /* already there */ }
else if (s.includes(S31_GATE_OLD) && s.includes(S31_SE_ANCHOR)) {
  s = s.replace(S31_GATE_OLD, S31_GATE_NEW);
  s = s.replace(S31_SE_ANCHOR, S31_SE_NEW);
  applied.push('weak opening rejected + same source story caught across outlets');
} else missing.push('weak opening reject + source story check');


// 32) social_title must be a sentence with a verb, not a headline fragment (main, 20 Dec 2026)
// Facebook captions read "Samsung انخفاض سعر هاتف جالاكسي S26 ألترا" - a noun phrase with no verb, because the
// field was built from the article title. The prompt now asks for a full Arabic sentence, and the guard falls
// back to the article title when no Arabic verb is present.
const S32_VERB = /(?<![\u0621-\u064A])(أعلنت|أعلن|يعلن|تعلن|كشفت|كشف|يكشف|تكشف|أطلقت|أطلق|يطلق|تطلق|خفّضت|خفضت|خفض|يخفض|تخفض|رفعت|رفع|يرفع|ترفع|نزّلت|أنزلت|أتاحت|أتاح|يتيح|تتيح|أضافت|أضاف|يضيف|تضيف|بدأت|بدأ|يبدأ|تبدأ|أكدت|أكد|يؤكد|تؤكد|قالت|قال|يقول|تقول|طرحت|طرح|يطرح|تطرح|أصدرت|أصدر|يصدر|تصدر|وقعت|وقع|يوقع|قررت|قرر|يقرر|تقرر|اتفقت|اتفق|يتفق|تتفق|توصلت|توصل|يتوصل|تتوصل|أقرت|أقر|يقر|تقر|سجلت|سجل|يسجل|تسجل|حققت|حقق|يحقق|تحقق|أوقفت|أوقف|يوقف|علقت|علق|يعلق|تعتزم|تنوي|تخطط|أوضحت|أوضح|يوضح|توضح|ذكرت|ذكر|يذكر|تذكر|أشارت|أشار|يشير|تشير|نشرت|نشر|ينشر|تنشر|دشنت|دشن|يدشن|أبرمت|أبرم|يبرم|منحت|منح|يمنح|حصلت|حصل|يحصل|تستعد|يستعد|أصبح|يصبح|تصبح|تسبب|تسببت|سربت|تسرب|ظهرت|ظهر|يظهر|تظهر|ارتفع|ارتفعت|انخفض|انخفضت|انضمت|انضم|تجاوز|بلغ|بلغت|وصل|وصلت|حطم|حطمت|توقفت|ألغى|ألغت|أعاد|أعادت|دعم|دعمت|شارك|شاركت|نفى|نفت|ألمح|ألمحت|حذر|حذرت|دعا|دعت|طالب|طالبت|يعمل|تعمل|يدعم|تدعم|يشمل|تشمل|يأتي|تأتي|يستخدم|تستخدم|يمكن|أجرت|أجرى|يجري|اختبرت|اختبر|يختبر)(?![\u0621-\u064A])/;
const S32_GUARD_OLD = "      for (const k of ['social_title', 'telegram_summary']) if (a[k] && !hasAr(a[k])) { a[k] = arTitle(); fixed.push(k); }";
const S32_GUARD_NEW = ("      for (const k of ['social_title', 'telegram_summary']) if (a[k] && !hasAr(a[k])) { a[k] = arTitle(); fixed.push(k); }\n      // a caption with no verb reads as a broken sentence on the page (main, 20 Dec 2026)\n      if (a.social_title && !S32_VERB_SRC.test(String(a.social_title))) { a.social_title = arTitle(); fixed.push('social_title (no verb)'); }").replace('S32_VERB_SRC', '/' + S32_VERB.source + '/');
const S32_PROMPT_OLD = "- social_title: أول سطر لبوست السوشيال.";
const S32_PROMPT_NEW = "- social_title: جملة عربية كاملة فيها فعل (ماضي أو مضارع)، مش عنوان ولا اسم منتج لوحده. مثال صح: «سامسونج خفّضت سعر جالاكسي S26 ألترا في مصر». مثال غلط: «Samsung انخفاض سعر هاتف جالاكسي S26 ألترا» أو «سعر ومواصفات سامسونج جالاكسي A37». اسم المنتج بالإنجليزي مسموح جوّه الجملة، والجملة نفسها عربية سليمة. أول سطر لبوست السوشيال.";
if (s.includes('social_title (no verb)')) { /* already there */ }
else if (s.includes(S32_GUARD_OLD) && s.includes(S32_PROMPT_OLD)) {
  s = s.replace(S32_GUARD_OLD, S32_GUARD_NEW);
  s = s.replace(S32_PROMPT_OLD, S32_PROMPT_NEW);
  applied.push('social_title must carry an Arabic verb, else the title is used');
} else missing.push('social verb guard');


// 33) the same-story check flagged different stories that shared a generic word (main, 20 Dec 2026)
// Run 50592497730 rejected a Galaxy S26 deal and a case story as same source story as the S26 Ultra price
// article, because 'deal' and 'ultra' counted as distinctive tokens. News-generic words no longer count; a
// model code (s26, a37) or a real product name (Gemini, Helium) still does.
const S33_OLD = "'with', 'from', 'that', 'this', 'have', 'will', 'been', 'they', 'their', 'about', 'after', 'into', 'over', 'more', 'than', 'which', 'while', 'when', 'what', 'your', 'also', 'just', 'says', 'said', 'report', 'news', 'update', 'could', 'would', 'should', 'these', 'those', 'there', 'here', 'then', 'them', 'made', 'make', 'first', 'best', 'new', 'model', 'models', 'the', 'and', 'for'";
const S33_NEW = "'with', 'from', 'that', 'this', 'have', 'will', 'been', 'they', 'their', 'about', 'after', 'into', 'over', 'more', 'than', 'which', 'while', 'when', 'what', 'your', 'also', 'just', 'says', 'said', 'report', 'news', 'update', 'could', 'would', 'should', 'these', 'those', 'there', 'here', 'then', 'them', 'made', 'make', 'first', 'best', 'new', 'model', 'models', 'the', 'and', 'for', 'deal', 'deals', 'ultra', 'again', 'under', 'back', 'worth', 'wait', 'case', 'cases', 'leather', 'discount', 'cashback', 'price', 'prices', 'review', 'reviews', 'best', 'first', 'new', 'launch', 'launches', 'coming', 'update', 'updates', 'report', 'video', 'photos', 'photo', 'image', 'images', 'design', 'designs', 'specs', 'spec', 'test', 'tests', 'sale', 'sales', 'offer', 'offers', 'free', 'month', 'months', 'week', 'weeks', 'today', 'tomorrow', 'year', 'years', 'users', 'people', 'world', 'time', 'times', 'work', 'works', 'give', 'gives', 'take', 'takes', 'look', 'looks', 'get', 'gets', 'can', 'could', 'still', 'more', 'most', 'less', 'only', 'even', 'just', 'like', 'now', 'next', 'last'";
if (s.includes('cashback')) { /* already there */ }
else if (s.includes(S33_OLD)) { s = s.replace(S33_OLD, S33_NEW); applied.push('news-generic words no longer count as a shared product name'); }
else missing.push('same-story stoplist');

// 34) the day's mix: at least two of the day's articles should not be about a phone (main, 20 Dec 2026)
// All six of Sunday's articles were phones, against the Gulf pivot. The rule is a steer, not a gate: while the day
// has fewer than two non-phone articles, the best non-phone candidates go first in the run (capped at three so a run
// still gives the phone stream its turn), and a day with no worthy non-phone story stays short instead of carrying a
// weak one. The mix is logged on every run and can be read back from index.json by category.
const S34_C_OLD = "const QUESTION_SHARE_MIN = +(E.QUESTION_SHARE_MIN || 0.5);";
const S34_C_NEW = S34_C_OLD + `
// Owner via main, 20 Dec 2026: the day's six were all phones. At least two of a day's articles should be non-phone
// (companies, AI, crypto, world news). A steer, not a gate: a day with no worthy non-phone story stays short.
const MIX_NON_PHONE_MIN = +(E.MIX_NON_PHONE_MIN || 2);
const PHONE_RX = /(^|[^a-z])(iphone|galaxy|redmi|poco|reno|pixel|infinix|tecno|realme|oneplus|huawei|nokia|motorola)([^a-z]|$)|آيفون|جالكسي|جالاكسي|شاومي|ريدمي|أوبو|اوبو|فيفو|إنفينكس|انفينكس|تكنو|ريلمي|هونر|هاتف|موبايل|سعر ومواصفات/i;`;
const S34_M_OLD = "  const qShare = todayArts.length ? qToday / todayArts.length : 0;";
const S34_M_NEW = S34_M_OLD + `
  // mix of today's published articles: a phone article is one filed under 'phones', or an older entry whose title
  // names a handset; everything else counts as non-phone
  const isPhoneArt = (a) => a.category === 'phones' || (!a.category && PHONE_RX.test(a.title || ''));
  const phoneToday = todayArts.filter(isPhoneArt).length;
  const nonPhoneToday = todayArts.length - phoneToday;
  const needMix = nonPhoneToday < MIX_NON_PHONE_MIN && todayArts.length < MAX_PER_DAY;`;
const S34_Q_OLD = "    if (qc.length) { cands.push(...qc); log('question desk:', qc.length, 'candidates |', qc.map(c => c.title.slice(0, 45)).join(' || ')); }";
const S34_Q_NEW = "    if (qc.length) { qc.forEach(c => { c.phoneish = true; }); cands.push(...qc); log('question desk:', qc.length, 'candidates |', qc.map(c => c.title.slice(0, 45)).join(' || ')); }";
const S34_P_OLD = "score: (s.trust_score || 50) - ageH * 1.5 + focusBoost(hay) + GEO_BOOST + (bsh ? bsh.boost : 0) });";
const S34_P_NEW = "phoneish: (s.category === 'mobile') || PHONE_RX.test(it.title), score: (s.trust_score || 50) - ageH * 1.5 + focusBoost(hay) + GEO_BOOST + (bsh ? bsh.boost : 0) });";
const S34_F_OLD = `    log('quota order: longest sources first ->', head.slice(0, 5).map(c => (c.text || '').length + 'ch ' + c.title.slice(0, 35)).join(' | '));
  }`;
const S34_F_NEW = S34_F_OLD + `
  // mix steer (main, 20 Dec 2026): while the day is short of two non-phone articles, the best non-phone candidates
  // go first. Capped so one run never spends all its attempts there: the phone stream keeps its turn in the same run.
  if (needMix) {
    const nonPhone = uniq.filter(c => !c.phoneish);
    const front = Math.min(3, (MIX_NON_PHONE_MIN - nonPhoneToday) * 2);
    if (nonPhone.length) {
      const pick = nonPhone.slice(0, front);
      const rest = uniq.filter(c => !pick.includes(c));
      uniq.length = 0; uniq.push(...pick, ...rest);
      log('mix: ' + phoneToday + ' phone / ' + nonPhoneToday + ' non-phone today (target ' + MIX_NON_PHONE_MIN + ') -> ' + pick.length + ' non-phone first: ' + pick.map(c => c.title.slice(0, 40)).join(' | '));
    } else log('mix: ' + phoneToday + ' phone / ' + nonPhoneToday + ' non-phone today (target ' + MIX_NON_PHONE_MIN + ') -> no non-phone candidate in this run');
  } else log('mix today:', phoneToday, 'phone /', nonPhoneToday, 'non-phone of', todayArts.length, '(target', MIX_NON_PHONE_MIN + ')');`;
if (s.includes('MIX_NON_PHONE_MIN')) { /* already there */ }
else if (s.includes(S34_C_OLD) && s.includes(S34_M_OLD) && s.includes(S34_Q_OLD) && s.includes(S34_P_OLD) && s.includes(S34_F_OLD)) {
  s = s.replace(S34_C_OLD, S34_C_NEW);
  s = s.replace(S34_M_OLD, S34_M_NEW);
  s = s.replace(S34_Q_OLD, S34_Q_NEW);
  s = s.replace(S34_P_OLD, S34_P_NEW);
  s = s.replace(S34_F_OLD, S34_F_NEW);
  applied.push('at least two non-phone articles a day: non-phone candidates go first while the day is short');
} else missing.push('non-phone mix steer');

// 35) a third and fourth Gemini key, so one spent free-tier key does not stop the day (main, 20 Dec 2026)
// The rotation was already there: every model tries every key in turn and a 429 moves to the next. The list was
// hard-coded to two names, so a new secret in the repo could never be reached. The workflow still has to map the
// secret into the job env; an unmapped secret never arrives here.
const S35_OLD = "const GEMINI_KEYS = [...new Set([E.GEMINI_API_KEY, E.GEMINI_API_KEY_2].filter(Boolean))];";
const S35_NEW = "const GEMINI_KEYS = [...new Set([E.GEMINI_API_KEY, E.GEMINI_API_KEY_2, E.GEMINI_API_KEY_3, E.GEMINI_API_KEY_4].filter(Boolean))];";
if (s.includes('E.GEMINI_API_KEY_3')) { /* already there */ }
else if (s.includes(S35_OLD)) { s = s.replace(S35_OLD, S35_NEW); applied.push('third and fourth Gemini key reachable when the workflow passes them in'); }
else missing.push('gemini key list');

// 36) a 429 must name the quota it broke, not just say 429 (main, 20 Dec 2026)
// The captured 429 bodies say only "You exceeded your current quota" because the error message is cut at 160
// characters, and the part that names quotaId/quotaValue is further in the JSON. Without it we cannot tell a
// per-minute limit from a per-day one, or one key from another. The 429 now logs the violation line itself.
const S36_OLD = "    if (!r.ok) { const e = new Error('gemini ' + model + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 160)); e.status = r.status; throw e; }";
const S36_NEW = `    if (!r.ok) {
      const body = await r.text();
      // the quota fields are the only way to size the key pool: log them short enough to survive the run log
      if (r.status === 429) {
        try {
          const jj = JSON.parse(body);
          const vs = ((jj.error && jj.error.details) || []).flatMap(x => x.violations || []);
          log('  429 detail:', vs.length ? vs.map(v => (v.quotaId || v.quotaMetric || '?') + '=' + (v.quotaValue || '?')).join(' | ') : String((jj.error && jj.error.message) || '').slice(0, 140));
        } catch { log('  429 detail: unparsed body', body.slice(0, 120)); }
      }
      const e = new Error('gemini ' + model + ' HTTP ' + r.status + ' ' + body.slice(0, 160)); e.status = r.status; throw e;
    }`;
if (s.includes('429 detail:')) { /* already there */ }
else if (s.includes(S36_OLD)) { s = s.replace(S36_OLD, S36_NEW); applied.push('a 429 logs the quota id and value it broke'); }
else missing.push('429 quota detail logging');

// 37) a fifth and sixth Gemini key in the list (main, 20 Dec 2026)
// The owner is adding two more keys, so the code has to be able to read them the moment the workflow maps them.
// An unset secret arrives as an empty string and is filtered out, so naming a slot costs nothing until it is used.
const S37_OLD = "const GEMINI_KEYS = [...new Set([E.GEMINI_API_KEY, E.GEMINI_API_KEY_2, E.GEMINI_API_KEY_3, E.GEMINI_API_KEY_4].filter(Boolean))];";
const S37_NEW = "const GEMINI_KEYS = [...new Set([E.GEMINI_API_KEY, E.GEMINI_API_KEY_2, E.GEMINI_API_KEY_3, E.GEMINI_API_KEY_4, E.GEMINI_API_KEY_5, E.GEMINI_API_KEY_6].filter(Boolean))];";
if (s.includes('E.GEMINI_API_KEY_5')) { /* already there */ }
else if (s.includes(S37_OLD)) { s = s.replace(S37_OLD, S37_NEW); applied.push('fifth and sixth Gemini key reachable when the workflow maps them'); }
else missing.push('gemini key list 5/6');

// 38) a run must not end with zero articles when the fresh pool still has candidates, and the mix order must
// survive every later sort (main, 21 Dec 2026). Two runs tonight ended no_article_passed after two candidates:
// 84 candidates came in, the source gate collapsed the list to the two that carry site data, and both were
// duplicates of an article already published. The gate is now an order, not a filter, with a cap on how many
// ungrounded candidates a run may try; and the non-phone steer is applied in that same final order, after the
// try-order sort that used to undo it. A feed that fails once is retried once before its source is lost.
const S38_FEED_OLD = "    try { return { s, items: parseFeed(await get(s.url, 15000)) }; }\n    catch (e) { res.errors.push('feed ' + s.id + ': ' + e.message); return { s, items: [] }; }";
const S38_FEED_NEW = `    try { return { s, items: parseFeed(await get(s.url, 15000)) }; }
    catch (e1) {
      // one retry: a transient TLS/DNS failure on the runner must not drop a whole source for the run (21 Dec 2026)
      try { await sleep(1500 + Math.floor(Math.random() * 2000)); const items2 = parseFeed(await get(s.url, 15000)); log('feed retry ok:', s.id); return { s, items: items2 }; }
      catch (e2) { res.errors.push('feed ' + s.id + ': ' + e2.message); return { s, items: [] }; }
    }`;
const S38_LOG_OLD = "' -> ' + pick.length + ' non-phone first: '";
const S38_LOG_NEW = "' -> ' + pick.length + ' non-phone (hint; final order below): '";
const S38_GATE_OLD = "  { const grounded = uniq.filter(c => { try { return groundFacts(c).length > 0; } catch { return false; } });\n    if (grounded.length) { log('  source gate: ' + grounded.length + ' of ' + uniq.length + ' candidates carry site data for the layer; ' + (uniq.length - grounded.length) + ' skipped before any AI call'); uniq.length = 0; uniq.push(...grounded); }\n    else log('  source gate: none of ' + uniq.length + ' candidates carries site data - the run keeps them and will refuse the layer'); }";
const S38_GATE_NEW = `  // 21 Dec 2026 (main): zero-article runs are not acceptable while the fresh pool still has candidates. The
  // source gate stays first (a story with no site data behind it usually cannot carry a layer), but it orders
  // the run instead of emptying it, and the ungrounded tail is capped so it cannot spend the quota.
  const MAX_UNGROUNDED_TRY = +(E.MAX_UNGROUNDED_TRY || 3);
  {
    for (const c of uniq) { try { c._ground = groundFacts(c); } catch { c._ground = []; } c._grounded = (c._ground || []).length > 0; }
    const g = uniq.filter(c => c._grounded), rest = uniq.filter(c => !c._grounded);
    log('  source gate: ' + g.length + ' of ' + uniq.length + ' candidates carry site data for the layer; ' + rest.length + ' follow without data, at most ' + MAX_UNGROUNDED_TRY + ' of them per run');
    // the mix steer belongs here, after every other ordering: non-phone first inside each group while the day is short
    const mixFront = (arr) => { const np = arr.filter(c => !c.phoneish), ph = arr.filter(c => c.phoneish); const k = Math.min(np.length, Math.max(0, MIX_NON_PHONE_MIN - nonPhoneToday)); return [...np.slice(0, k), ...ph, ...np.slice(k)]; };
    uniq.length = 0; uniq.push(...mixFront(g), ...mixFront(rest).slice(0, MAX_UNGROUNDED_TRY));
  }`;
if (s.includes('MAX_UNGROUNDED_TRY')) { /* already there */ }
else if (s.includes(S38_FEED_OLD) && s.includes(S38_GATE_OLD)) {
  s = s.replace(S38_FEED_OLD, S38_FEED_NEW);
  s = s.replace(S38_LOG_OLD, S38_LOG_NEW);
  s = s.replace(S38_GATE_OLD, S38_GATE_NEW);
  applied.push('feeds retry once, source gate orders instead of filtering, mix order applied last');
} else missing.push('zero-article run guard');

// 39) the candidate cap counts candidates that reached the pipeline, not cheap pre-AI rejections (main, 21 Dec 2026)
// The budget gate sets MAX_TRY=1 when the pool is tight, and the loop was capped by position: one duplicate
// candidate at the head of the list ended the whole run with zero articles, twice tonight. A rejection that costs
// no AI call (a repeat of a published story, a topic cap) must not spend the run's one slot.
const S39_OLD = "  for (const c of uniq.slice(0, MAX_TRY)) {";
const S39_NEW = `  for (const c of uniq) {
    if ((res.tried || []).length >= MAX_TRY) { log('  tried ' + res.tried.length + ' candidate(s) (cap ' + MAX_TRY + ') - stopping'); break; }`;
if (s.includes("(cap ' + MAX_TRY + ') - stopping")) { /* already there */ }
else if (s.includes(S39_OLD)) { s = s.replace(S39_OLD, S39_NEW); applied.push('cheap rejections no longer spend the run\'s candidate cap'); }
else missing.push('candidate cap by position');

// 40) grounding reaches crypto prices and the site's own market readings (main, 21 Dec 2026)
// Two of 81 candidates carried site data, because groundFacts only knew phone prices, OpenRouter model prices and
// Yahoo company data. A crypto story could not get a layer at all. Coin prices, the 24h move, market cap and the
// all-time high now come from data/crypto/markets.json, the same file the /crypto/ page is built from, and the
// global market line is offered for crypto stories that name no single coin. Every value is read at run time; a
// missing field adds nothing.
const S40_ANCHOR = "  return out.slice(0, 8);";
const S40_NEW = `  try {
    const mk = rj('data/crypto/markets.json', {});
    const coins = Array.isArray(mk.coins) ? mk.coins : [];
    const as = mk.as_of || '';
    const url = BASE + '/crypto/';
    const name = 'رصد أسعار td-arabi (العملات)';
    const hit = coins.find(x => (x.name && hasTerm(text, x.name)) || (x.name_en && hasTerm(text, x.name_en)) || (x.symbol && hasTerm(text, x.symbol)));
    if (hit) {
      if (hit.price) out.push({ name, url, as_of: as, value: fmtUsd(hit.price), label: 'سعر ' + hit.name + ' اليوم' });
      if (hit.ch24 != null) out.push({ name, url, as_of: as, value: Number(hit.ch24).toFixed(2) + '%', label: 'تغير سعر ' + hit.name + ' في 24 ساعة' });
      if (hit.mcap) out.push({ name, url, as_of: as, value: fmtUsd(hit.mcap), label: 'القيمة السوقية لـ' + hit.name });
      if (hit.ath) out.push({ name, url, as_of: as, value: fmtUsd(hit.ath), label: 'أعلى سعر تاريخي لـ' + hit.name });
    } else if (mk.global && /crypto|bitcoin|ethereum|blockchain|عملات رقمية|كريبتو|بيتكوين|إيثريوم/i.test(text)) {
      if (mk.global.mcap) out.push({ name, url, as_of: as, value: fmtUsd(mk.global.mcap), label: 'القيمة السوقية لكل العملات الرقمية' });
      if (mk.global.btc_dom) out.push({ name, url, as_of: as, value: Number(mk.global.btc_dom).toFixed(2) + '%', label: 'حصة بيتكوين من السوق' });
    }
  } catch (e) { log('grounding crypto:', e.message); }
` + S40_ANCHOR;
if (s.includes("grounding crypto:")) { /* already there */ }
else if (s.includes(S40_ANCHOR)) { s = s.replace(S40_ANCHOR, S40_NEW); applied.push('crypto prices and market readings ground a story'); }
else missing.push('crypto grounding');

// 41) the evergreen queue (main, 21 Dec 2026): pages built from our own verified readings, for the runs where the
// fresh news stream cannot carry a layer. Two templates - the cheapest handset of each brand from the Egyptian price
// table, and a comparison of the official AI model prices. Every number comes from our files with its reading date,
// each page is generated once (its title is checked against published and archived articles), and the queue only
// opens when today's fresh news is short of grounded candidates or the day still needs non-phone/question content.
const S41_FN = `function evergreenCandidates(now, index) {
  const out = [];
  const published = index.map(a => String(a.title || ''));
  try { const arch = rj('data/articles/archive.json', []); if (Array.isArray(arch)) for (const a of arch) published.push(String((a && a.title) || a || '')); } catch (e) { }
  const brandAr = { Apple: 'آبل', Samsung: 'سامسونج', Xiaomi: 'شاومي', OPPO: 'أوبو', vivo: 'فيفو', realme: 'ريلمي', HONOR: 'هونر', Infinix: 'إنفينكس', TECNO: 'تكنو', OnePlus: 'ون بلس' };
  try {
    const models = rj('data/phones/models.json', []);
    const pr = rj('data/phones/prices.json', {});
    const asOf = String(pr.as_of || '').slice(0, 10);
    const rows = pr.models || {};
    const byBrand = {};
    for (const m of models) {
      const r = rows[m.slug], eg = r && r.EG;
      if (!eg || !eg.min) continue;
      (byBrand[m.brand] = byBrand[m.brand] || []).push({ m, eg });
    }
    for (const brand of Object.keys(byBrand)) {
      const list = byBrand[brand];
      if (list.length < 2) continue;
      const ar = brandAr[brand] || brand;
      if (published.some(t => t.indexOf('أرخص موبايل ' + ar) >= 0)) continue;
      const title = 'أرخص موبايل ' + ar + ' في مصر — الأسعار المرصودة';
      const sorted = list.slice().sort((a, b) => (a.eg.min - b.eg.min));
      const lines = ['تاريخ الرصد: ' + asOf + '. كل سعر مسجّل من متجر مصري يوم الرصد، والمتوسط بين أقل وأعلى سعر مسجّل.', 'الموديلات مرتبة من الأرخص إلى الأغلى:'];
      for (const x of sorted) {
        const hi = x.eg.max || x.eg.min;
        const avg = x.eg.avg || Math.round((x.eg.min + hi) / 2);
        const sp = x.m.specs || {};
        lines.push('- ' + x.m.name_ar + ' (' + x.m.name_en + '): من ' + x.eg.min + ' إلى ' + hi + ' جنيه، المتوسط ' + avg + ' جنيه' + (sp.chip ? ' — المعالج ' + sp.chip : '') + (sp.screen ? '، الشاشة ' + sp.screen : ''));
      }
      const body = lines.join('\\n');
      const facts = sorted.slice(0, 4).map(x => ({ name: 'رصد أسعار td-arabi (مصر)', url: 'https://td-arabi.com/prices/egypt/', as_of: asOf, value: 'من ' + x.eg.min + ' إلى ' + (x.eg.max || x.eg.min) + ' جنيه', label: 'سعر ' + x.m.name_ar + ' في مصر يوم الرصد' }));
      out.push({ title, link: 'https://td-arabi.com/prices/egypt/', noFetch: true, text: body, fullText: body, sourceName: 'رصد أسعار td-arabi', date: now, geo: 'EG', trend: 0, score: 62, qIntent: 'price', singleSourceOk: true, qAsk: title, phoneish: true, facts, evergreen: 'brand-cheapest' });
    }
  } catch (e) { log('evergreen brands failed:', e.message); }
  try {
    const ai = rj('data/ai/models.json', {});
    const list = (ai.models || []).filter(m => m.price_in != null && m.price_out != null);
    if (list.length >= 5 && !published.some(t => t.indexOf('مقارنة أسعار نماذج') >= 0)) {
      const sorted = list.slice().sort((a, b) => (a.price_in - b.price_in)).slice(0, 12);
      const lines = ['تاريخ القراءة: ' + (ai.as_of || '') + '. الأسعار رسمية لكل مليون توكن.', 'النماذج مرتبة من الأرخص في سعر الدخل:'];
      for (const m of sorted) lines.push('- ' + m.name + ': دخل ' + m.price_in + ' دولار وخروج ' + m.price_out + ' دولار لكل مليون توكن' + (m.context ? '، سياق ' + m.context + ' توكن' : ''));
      const body = lines.join('\\n');
      const title = 'مقارنة أسعار نماذج الذكاء الاصطناعي: إيه أرخص نموذج لشغلك اليومي؟';
      const afacts = sorted.slice(0, 4).map(m => ({ name: 'أسعار النماذج الرسمية', url: 'https://td-arabi.com/ai/', as_of: ai.as_of || '', value: m.price_in + ' دولار دخل و' + m.price_out + ' خروج لكل مليون توكن', label: 'سعر ' + m.name }));
      out.push({ title, link: 'https://td-arabi.com/ai/', noFetch: true, text: body, fullText: body, sourceName: 'أسعار النماذج الرسمية', date: now, trend: 0, score: 62, qIntent: 'compare', singleSourceOk: true, qAsk: title, facts: afacts, evergreen: 'ai-prices' });
    }
  } catch (e) { log('evergreen ai failed:', e.message); }
  return out;
}

`;
const S41_ANCHOR = "const TECH_KW = [";
const S41_INJECT_OLD = "  if (E.QDESK_DEBUG === '1') {";
const S41_INJECT_NEW = `  // evergreen queue (main, 21 Dec 2026): opens when the fresh stream cannot carry the day. It is tried after the
  // news candidates, so a day with enough grounded stories never sees it.
  if (String(E.EVERGREEN || '1') !== '0' && !TREND_DESK) {
    const EVERGREEN_MIN = +(E.EVERGREEN_MIN || 8);
    let newsGrounded = 0;
    try {
      for (const c of cands.slice().sort((a, b) => b.score - a.score).slice(0, 40)) { try { if (groundFacts(c).length) newsGrounded++; } catch { } }
    } catch (e) { log('evergreen gate failed:', e.message); }
    if (needMix || needQuestion || newsGrounded < EVERGREEN_MIN) {
      const ev = evergreenCandidates(now, index);
      if (ev.length) { cands.push(...ev); log('evergreen queue: ' + ev.length + ' candidate(s), fresh grounded news ' + newsGrounded + '/' + EVERGREEN_MIN + ' | ' + ev.map(c => c.title.slice(0, 45)).join(' || ')); }
      else log('evergreen queue: nothing new to build');
    } else log('evergreen queue: closed (fresh grounded news ' + newsGrounded + ' >= ' + EVERGREEN_MIN + ', mix and questions on target)');
  }
${S41_INJECT_OLD}`;
if (s.includes('function evergreenCandidates')) { /* already there */ }
else if (s.includes(S41_ANCHOR) && s.includes(S41_INJECT_OLD)) {
  s = s.replace(S41_ANCHOR, S41_FN + S41_ANCHOR);
  s = s.replace(S41_INJECT_OLD, S41_INJECT_NEW);
  applied.push('evergreen queue: brand cheapest page per brand + AI model price comparison');
} else missing.push('evergreen queue');


// 42) one evergreen page per brand (21 Dec 2026): every brand page shares the same title template, so the generic
// title-similarity tests read brand 2 as a duplicate of brand 1 and would have blocked the whole series.
const S42_HELPER = `// evergreen pages share one template; the brand is what makes them different pages (21 Dec 2026)
const evBrandKey = (t) => { const m = String(t || '').match(/أرخص موبايل (\\S+) في مصر/); if (m) return 'ev-brand:' + m[1]; return /مقارنة أسعار نماذج/.test(String(t || '')) ? 'ev-ai' : ''; };
const evApart = (a, b) => { const x = evBrandKey(a), y = evBrandKey(b); return !!x && !!y && x !== y; };
`;
const S42_A = "function jaccard(a, b) { const A = toks(a), B = toks(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n); }";
const S42_B_OLD = "if (c.qIntent ? (sameModelNumber(x.title, a.title) && jaccard(qTitleCore(x.title), qTitleCore(a.title)) > 0.4) : jaccard(x.title, a.title) > 0.4) { problems.push('near-duplicate title of ' + x.id); break; }";
const S42_B_NEW = "if (!evApart(x.title, a.title) && (c.qIntent ? (sameModelNumber(x.title, a.title) && jaccard(qTitleCore(x.title), qTitleCore(a.title)) > 0.4) : jaccard(x.title, a.title) > 0.4)) { problems.push('near-duplicate title of ' + x.id); break; }";
const S42_C_OLD = "  for (const c of cands) if (!uniq.some(u => jaccard(u.title, c.title) > 0.55)) uniq.push(c);";
const S42_C_NEW = "  for (const c of cands) if (!uniq.some(u => jaccard(u.title, c.title) > 0.55 && !evApart(u.title, c.title))) uniq.push(c);";
const S42_D_OLD = "if (c.qIntent ? (sameModelNumber(x.title, c.title) && jaccard(qTitleCore(x.title), qTitleCore(c.title)) > 0.4) : jaccard(x.title, c.title) > 0.4) return x.id;";
const S42_D_NEW = "if (!evApart(x.title, c.title) && (c.qIntent ? (sameModelNumber(x.title, c.title) && jaccard(qTitleCore(x.title), qTitleCore(c.title)) > 0.4) : jaccard(x.title, c.title) > 0.4)) return x.id;";
const S42_E_OLD = "if (ofEntity.some(a => sameTopic(a.title, title))) return";
const S42_E_NEW = "if (ofEntity.some(a => sameTopic(a.title, title) && !evApart(a.title, title))) return";
if (s.includes('const evApart')) { /* already there */ }
else if (s.includes(S42_A) && s.includes(S42_B_OLD) && s.includes(S42_C_OLD) && s.includes(S42_D_OLD) && s.includes(S42_E_OLD)) {
  s = s.replace(S42_A, S42_A + '\n' + S42_HELPER);
  s = s.replace(S42_B_OLD, S42_B_NEW);
  s = s.replace(S42_C_OLD, S42_C_NEW);
  s = s.replace(S42_D_OLD, S42_D_NEW);
  s = s.replace(S42_E_OLD, S42_E_NEW);
  applied.push('evergreen titles: one page per brand survives the near-duplicate tests');
} else missing.push('evergreen brand dedup');


// 43) grounding reads the question too (21 Dec 2026): an AI price comparison asks about models in its qAsk, not in its
// title, so matching only the title left the page with no fact and no layer.
const S43_OLD = "const hit = hasTerm(String(c.title || ''), m.name);";
const S43_NEW = "const hit = hasTerm(String(c.title || '') + ' ' + String(c.qAsk || ''), m.name);";
if (s.includes(S43_NEW)) { /* already there */ }
else if (s.includes(S43_OLD)) { s = s.replace(S43_OLD, S43_NEW); applied.push('groundFacts: AI models matched from the question as well as the title'); }
else missing.push('groundFacts ai qAsk');


// 44) evergreen pages must carry their own facts (21 Dec 2026): the generic grounding picked the first model name it
// found in the text, so a Samsung price page was given an iPhone price. A candidate that knows its own rows hands
// them over, and the reading date opens the page as the owner asked.
const S44_GROUND_OLD = "function groundFacts(c) {";
const S44_GROUND_NEW = "function groundFacts(c) {\n  // a candidate that carries its own verified facts uses only those (evergreen pages, 21 Dec 2026)\n  if (Array.isArray(c.facts) && c.facts.length) return c.facts.slice(0, 8);";
const S44_PROMPT_OLD = "const S44_PROMPT_MARK = 1;";
if (s.includes('if (Array.isArray(c.facts) && c.facts.length)')) { /* already there */ }
else if (s.includes(S44_GROUND_OLD)) {
  s = s.replace(S44_GROUND_OLD, S44_GROUND_NEW);
  applied.push('groundFacts: a candidate with its own facts uses only those');
} else missing.push('groundFacts own facts');


// 45) an evergreen page never merges another brand (21 Dec 2026): the multi-source step read the Apple price page
// as the same story as the Samsung one and pulled Apple, Xiaomi and Infinix prices into a Samsung page. A page
// built from our own rows stands on those rows alone; a brand title never pairs with another brand's title.
const S45_OLD = "      for (const x of uniq) {\n        if (x === c || x._used || (x.text || '').length < 1200) continue;\n        if (!sameStory(c.title, x.title)) continue;";
const S45_NEW = "      for (const x of uniq) {\n        if (c.evergreen) break;\n        if (x === c || x._used || (x.text || '').length < 1200) continue;\n        if (evApart(c.title, x.title)) continue;\n        if (!sameStory(c.title, x.title)) continue;";
if (s.includes('if (c.evergreen) break;')) { /* already there */ }
else if (s.includes(S45_OLD)) { s = s.replace(S45_OLD, S45_NEW); applied.push('evergreen pages never merge another source'); }
else missing.push('evergreen multi-source guard');


if (missing.length) { console.log('patch-opening-prompt: could not find: ' + missing.join(', ')); if (CHECK) process.exit(1); process.exit(2); }
if (s === before) { console.log('patch-opening-prompt: already applied, nothing to do'); process.exit(0); }
if (CHECK) { console.log('patch-opening-prompt: needs: ' + applied.join(', ')); process.exit(1); }
fs.writeFileSync(FILE, s);
console.log('patch-opening-prompt: applied ' + applied.join(', '));
