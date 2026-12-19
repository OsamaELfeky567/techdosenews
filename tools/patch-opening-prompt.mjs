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
if (s.includes(GATE_NEW)) { /* already there */ }
else if (s.includes(GATE_OLD)) { s = s.replace(GATE_OLD, GATE_NEW); applied.push('opening gate pass line'); }
else missing.push('opening gate pass line');

// 8) the writer aims higher than the floor (content-machine task agent, 19 Dec 2026)
// Three of six candidates in one run died at "thin after unverified numbers dropped" at 507w, 576w and 634w:
// the draft reached the 650 floor, then the number rule removed the sentences it could not verify and the
// body fell under it. Asking for 750-950 leaves room for that removal without moving the floor itself.
const WORDS_OLD = "- طول المقال إلزامي: لا يقل أبداً عن 650 كلمة ولا يزيد عن 950 كلمة.";
const WORDS_NEW = "- طول المقال إلزامي: لا يقل أبداً عن 750 كلمة ولا يزيد عن 950 كلمة (استهدف 800).";
if (s.includes(WORDS_NEW)) { /* already there */ }
else if (s.includes(WORDS_OLD)) { s = s.replace(WORDS_OLD, WORDS_NEW); applied.push('writer aims at 800 words instead of 650'); }
else missing.push('writer word target');

if (missing.length) { console.log('patch-opening-prompt: could not find: ' + missing.join(', ')); if (CHECK) process.exit(1); process.exit(2); }
if (s === before) { console.log('patch-opening-prompt: already applied, nothing to do'); process.exit(0); }
if (CHECK) { console.log('patch-opening-prompt: needs: ' + applied.join(', ')); process.exit(1); }
fs.writeFileSync(FILE, s);
console.log('patch-opening-prompt: applied ' + applied.join(', '));
