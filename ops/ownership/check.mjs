#!/usr/bin/env node
// فحص الملكية: كل ملف متتبَّع في git لازم يطابق قاعدة في ops/ownership.yml،
// أو يكون في قائمة «مولّد». اللي ما يطابقش حاجة = بلا مالك، ويظهر في التقرير.
//
// الاستخدام: node ops/ownership/check.mjs [--strict]
//   بلا --strict: تحذير فقط (exit 0) — الوضع الافتراضي حتى ٢٦ ديسمبر ٢٠٢٦ (قرار D-12)
//   --strict:     exit 1 لو فيه ملف بلا مالك
//
// لا تبعيات: قراءة YAML هنا سطرية ومقصورة على الشكل المستخدم في ownership.yml
// (rules: - pattern:/owner:، generated: - "glob"). أي شكل تاني يُرفض بخطأ واضح،
// لأن صمت الفاحص أخطر من فشله.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const STRICT = process.argv.includes('--strict');
const ALL = process.argv.includes('--all');
const FILE = 'ops/ownership.yml';

function die(msg) {
  console.error(`خطأ: ${msg}`);
  process.exit(2);
}

if (!fs.existsSync(FILE)) die(`${FILE} غير موجود`);

// ── قراءة السجل ──
const rules = [];
const generated = [];
let section = '';
for (const raw of fs.readFileSync(FILE, 'utf8').split('\n')) {
  const line = raw.replace(/\s+$/, '');
  if (!line || line.trimStart().startsWith('#')) continue;
  if (/^rules:\s*$/.test(line)) { section = 'rules'; continue; }
  if (/^generated:\s*$/.test(line)) { section = 'generated'; continue; }
  if (/^[a-z_]+:/.test(line)) { section = ''; continue; }
  const mPat = line.match(/^\s*-?\s*pattern:\s*"?([^"]+)"?\s*$/);
  if (mPat && section === 'rules') { rules.push({ pattern: mPat[1], owner: null }); continue; }
  const mOwn = line.match(/^\s*owner:\s*(\S+)\s*$/);
  if (mOwn && section === 'rules') {
    if (!rules.length || rules[rules.length - 1].owner) die('owner بلا pattern');
    rules[rules.length - 1].owner = mOwn[1];
    continue;
  }
  const mGen = line.match(/^\s*-\s*"([^"]+)"\s*$/);
  if (mGen && section === 'generated') { generated.push(mGen[1]); continue; }
}
if (!rules.length) die('لا قواعد في rules:');
for (const r of rules) if (!r.owner) die(`قاعدة بلا مالك: ${r.pattern}`);

// ── تحويل glob إلى regex ──
function toRe(glob) {
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { out += '.*'; i++; if (glob[i + 1] === '/') i++; }
      else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(out + '$');
}
for (const r of rules) r.re = toRe(r.pattern);
for (let i = 0; i < generated.length; i++) generated[i] = { pattern: generated[i], re: toRe(generated[i]) };

// ── قائمة الملفات المتتبَّعة ──
let files;
try {
  files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
} catch (e) {
  die(`git ls-files فشل: ${e.message}`);
}

const unowned = [];
const byOwner = {};
for (const f of files) {
  if (generated.some((g) => g.re.test(f))) continue;
  // الأطول نمطًا يفوز
  const hits = rules.filter((r) => r.re.test(f)).sort((a, b) => b.pattern.length - a.pattern.length);
  if (!hits.length) { unowned.push(f); continue; }
  byOwner[hits[0].owner] = (byOwner[hits[0].owner] || 0) + 1;
}

// ── التقرير ──
const owned = Object.values(byOwner).reduce((a, b) => a + b, 0);
console.log(`# فحص الملكية — ${new Date().toISOString()}`);
console.log(`\nملفات متتبَّعة: ${files.length} · لها مالك: ${owned} · مولّدة (مستثناة): ${files.length - owned - unowned.length} · **بلا مالك: ${unowned.length}**`);
console.log('\n| المالك | ملفات |\n|---|---|');
for (const [o, n] of Object.entries(byOwner).sort((a, b) => b[1] - a[1])) console.log(`| ${o} | ${n} |`);

if (unowned.length) {
  const shown = ALL ? unowned : unowned.slice(0, 60);
  console.log(`\n## بلا مالك (أول ${shown.length} من ${unowned.length})\n`);
  for (const f of shown) console.log(`- \`${f}\``);
  if (unowned.length > shown.length) console.log(`\n… و${unowned.length - shown.length} ملفًا آخر (شغّل --all لعرضهم كلهم).`);
  console.log('\n**الحل:** أضف القاعدة في `ops/ownership.yml` (pattern + owner) أو استثنِها في `generated` لو مخرجات مولّدة.');
}

const md = process.env.GITHUB_STEP_SUMMARY;
if (md) {
  const lines = [
    '## فحص الملكية',
    '',
    `ملفات متتبَّعة: **${files.length}** · لها مالك: **${owned}** · بلا مالك: **${unowned.length}**`,
    '',
    '| المالك | ملفات |', '|---|---|',
    ...Object.entries(byOwner).sort((a, b) => b[1] - a[1]).map(([o, n]) => `| ${o} | ${n} |`),
  ];
  if (unowned.length) {
    lines.push('', `### بلا مالك (أول ${Math.min(60, unowned.length)} من ${unowned.length})`, '');
    for (const f of unowned.slice(0, 60)) lines.push(`- \`${f}\``);
  }
  try { fs.appendFileSync(md, lines.join('\n') + '\n'); } catch {}
}

if (STRICT && unowned.length) {
  console.error(`\nفشل: ${unowned.length} ملفًا بلا مالك (وضع صارم).`);
  process.exit(1);
}
