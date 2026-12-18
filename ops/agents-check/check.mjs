#!/usr/bin/env node
/**
 * TD بالعربي — فحص الوكلاء (المرحلة 1: تقرير فقط)
 *
 * الاستخدام: node ops/agents-check/check.mjs [ownership|env|schedule|all]
 *
 * القاعدة: هذا السكربت يقرأ فقط. لا يكتب ملفًا، ولا يدفع شيئًا، ولا يمسّ أي workflow.
 * في المرحلة 1 كل نتيجة تحذير: المهمة تخرج خضراء. عند ENFORCE=true (المرحلة 5) تخرج حمراء.
 */
import { readFileSync, appendFileSync, existsSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const MODE = (process.argv[2] || 'all').toLowerCase();
const ENFORCE = String(process.env.ENFORCE || 'false') === 'true';
const CFG = JSON.parse(readFileSync('ops/agents-check.json', 'utf8'));
const MD = [];

const say = (s = '') => { MD.push(s); console.log(s); };
const h = (t) => say(`\n### ${t}\n`);

function readRepo(p) {
  try { return readFileSync(p, 'utf8'); } catch {}
  try { return execSync(`git show HEAD:${p}`, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); } catch {}
  return null;
}

function listDir(dir) {
  try { return readdirSync(dir); } catch {}
  try {
    return execSync(`git ls-tree --name-only HEAD ${dir}/`, { encoding: 'utf8' })
      .split('\n').map((l) => path.basename(l.trim())).filter(Boolean);
  } catch { return []; }
}

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++; }
      else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('.+^$()[]{}|\\'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$');
}

const GLOB_CACHE = new Map();
function matches(glob, file) {
  if (!GLOB_CACHE.has(glob)) GLOB_CACHE.set(glob, globToRegExp(glob));
  return GLOB_CACHE.get(glob).test(file);
}

function ownerOf(file) {
  const wf = /^\.github\/workflows\/([^/]+)$/.exec(file);
  if (wf && CFG.workflow_owners && CFG.workflow_owners[wf[1]]) return CFG.workflow_owners[wf[1]];
  let best = null;
  for (const g of CFG.globs) if (matches(g.glob, file) && (!best || g.glob.length > best.glob.length)) best = g;
  return best ? best.owner : null;
}

function isProtected(file) {
  return (CFG.protected || []).some((g) => matches(g, file));
}

function isExemptActor(actor) {
  if (!actor) return false;
  const a = actor.toLowerCase();
  if ((CFG.exempt_actors || []).some((x) => a === x.toLowerCase())) return true;
  return (CFG.exempt_suffixes || []).some((s) => a.endsWith(s.toLowerCase()));
}

function agentFromActor(actor) {
  if (!actor) return null;
  const m = /^agent-([a-z]+)/i.exec(actor) || /^agent\/([a-z]+)\//i.exec(actor);
  return m && CFG.agents[m[1].toLowerCase()] ? m[1].toLowerCase() : null;
}

function changedFiles() {
  const f = process.env.CHANGED_FILES;
  if (f && existsSync(f)) return readFileSync(f, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  for (const range of ['HEAD^ HEAD', 'HEAD~1 HEAD']) {
    try {
      return execSync(`git diff --name-only ${range}`, { encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean);
    } catch {}
  }
  return [];
}

function currentActor() {
  if (process.env.AGENT_ACTOR) return process.env.AGENT_ACTOR;
  if (process.env.GITHUB_REF_NAME && /^agent\//.test(process.env.GITHUB_REF_NAME)) return process.env.GITHUB_REF_NAME;
  try {
    return execSync('git log -1 --format=%ae', { encoding: 'utf8' }).trim();
  } catch { return null; }
}

/* ─────────────── 1) الملكية ─────────────── */
function checkOwnership() {
  const files = changedFiles();
  const actor = currentActor();
  const agent = agentFromActor(actor);
  const violations = [];
  h('الملكية (تحذير فقط)');
  say(`- الممثل: \`${actor || 'غير معروف'}\`${agent ? ` (وكيل: ${agent})` : ' — ليس وكيلًا معلنًا، فلا يُنفَّذ عليه'}`);
  say(`- الملفات المتغيرة: ${files.length}`);
  if (!files.length) { say('\nلا ملفات متغيرة في هذا التشغيل.'); return violations; }

  const rows = [];
  for (const f of files) {
    const owner = ownerOf(f);
    let verdict = 'ok';
    if (!owner) { verdict = 'بلا مالك — يحتاج المالك'; violations.push({ file: f, reason: 'unowned' }); }
    else if (agent && agent !== owner) { verdict = `خارج المنطقة (المالك ${owner})`; violations.push({ file: f, reason: 'out-of-lane', owner }); }
    else if (!agent) verdict = owner ? `المالك ${owner}` : verdict;
    if (CFG.interim && CFG.interim[f]) verdict += ' · **ملكية مؤقتة**';
    rows.push(`| \`${f}\` | ${owner || '—'} | ${isProtected(f) ? 'محمي' : ''} | ${verdict} |`);
  }
  say('\n| الملف | المالك | محمي | النتيجة |\n|---|---|---|---|');
  rows.slice(0, 60).forEach(say);
  if (rows.length > 60) say(`\n… و${rows.length - 60} ملفًا آخر.`);
  return violations;
}

/* ─────────────── 2) عقد المتغيرات ─────────────── */
function checkEnv() {
  h('عقد المتغيرات (تحذير فقط)');
  const wfDir = '.github/workflows';
  const files = listDir(wfDir).filter((n) => n.endsWith('.yml') || n.endsWith('.yaml'));
  const contract = (CFG.env_contract && CFG.env_contract.workflows) || {};
  const found = {};
  const undeclared = [];
  for (const name of files) {
    const body = readRepo(`${wfDir}/${name}`);
    if (!body) continue;
    const builtin = new Set((CFG.env_contract && CFG.env_contract.builtin_secrets) || []);
    const secrets = [...new Set([...body.matchAll(/secrets\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))]
      .filter((x) => !builtin.has(x)).sort();
    if (!secrets.length) continue;
    found[name] = secrets;
    const declared = new Set(((contract[name] || {}).secrets) || []);
    for (const s of secrets) if (!declared.has(s)) undeclared.push(`${name} → ${s}`);
  }
  say(`- ملفات workflows: ${files.length} · ملفات تقرأ أسرارًا: ${Object.keys(found).length}`);
  const declaredCount = Object.values(contract).reduce((n, w) => n + ((w.secrets || []).length), 0);
  say(`- أسرار معلنة في العقد: ${declaredCount}`);
  if (undeclared.length) {
    say('\n**أسرار تُستخدم في workflow ولا تُعلن في العقد:**\n');
    undeclared.forEach((u) => say(`- \`${u}\``));
  } else say('\nكل سر مستخدم معلن في العقد.');
  const stale = [];
  for (const [name, w] of Object.entries(contract)) {
    const used = new Set(found[name] || []);
    for (const s of (w.secrets || [])) if (used.size && !used.has(s)) stale.push(`${name} → ${s}`);
  }
  if (stale.length) {
    say('\n**معلن ولا يُستخدم (سطر قديم في العقد):**\n');
    stale.forEach((s) => say(`- \`${s}\``));
  }
  return undeclared;
}

/* ─────────────── 3) انحراف الجدولة ─────────────── */
function cairoHour(utcHour) {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0));
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(d);
  } catch { return '?'; }
}

function checkSchedule() {
  h('انحراف الجدولة (تحذير فقط)');
  const wfDir = '.github/workflows';
  const files = listDir(wfDir).filter((n) => n.endsWith('.yml') || n.endsWith('.yaml'));
  const crons = [];
  for (const name of files) {
    const body = readRepo(`${wfDir}/${name}`);
    if (!body) continue;
    body.split('\n').forEach((line, i) => {
      const m = /^\s*-\s*cron:\s*['"]?([^'"#]+)['"]?\s*(#\s*(.*))?$/.exec(line);
      if (m) crons.push({ file: name, line: i + 1, cron: m[1].trim(), comment: (m[3] || '').trim() });
    });
  }
  say(`- أسطر cron: ${crons.length} في ${new Set(crons.map((c) => c.file)).size} ملفًا`);
  const table = [];
  const cairoOnUtc = [];
  for (const c of crons) {
    const [min, hour] = c.cron.split(/\s+/);
    const hours = hour === '*' ? [] : hour.split(',').map((x) => (x.includes('-') ? null : parseInt(x, 10))).filter((x) => Number.isInteger(x));
    const cairo = hours.length ? hours.map(cairoHour).join(', ') : '—';
    if (/cairo|القاهرة/i.test(c.comment)) cairoOnUtc.push(c);
    table.push(`| \`${c.file}\` | \`${c.cron}\` | ${hours.join(', ') || '—'} | ${cairo} | ${c.comment.slice(0, 60)} |`);
  }
  say('\n| الملف | cron | ساعات UTC | المقابل في القاهرة اليوم | التعليق |\n|---|---|---|---|---|');
  table.forEach(say);

  const slotsRaw = readRepo('data/slots.json');
  let slots = null;
  try { slots = JSON.parse(slotsRaw); } catch {}
  if (slots && Array.isArray(slots.article_slots_utc)) {
    const gen = crons.find((c) => c.file === 'generate.yml');
    const genHours = gen ? (gen.cron.split(/\s+/)[1] || '').split(',').map((x) => parseInt(x, 10)).filter(Number.isInteger) : [];
    const same = genHours.length === slots.article_slots_utc.length && genHours.every((v, i) => v === slots.article_slots_utc[i]);
    say(`\n- \`data/slots.json\` فتحات: ${slots.article_slots_utc.join(', ')} UTC · \`max_per_day\`: ${slots.max_per_day ?? '—'}`);
    say(`- \`generate.yml\` cron: ${genHours.join(', ') || '—'} → ${same ? 'مطابق' : '**مخالف** لملف الفتحات'}`);
  } else say('\n- `data/slots.json` غير مقروء أو بلا `article_slots_utc`.');

  const rules = readRepo('SITE_RULES.md');
  const volLine = rules ? rules.split('\n').find((l) => /Volume|حجم|مقالات/i.test(l) && /\d/.test(l)) : null;
  if (volLine) say(`- سطر الحجم في \`SITE_RULES.md\`: «${volLine.replace(/^[\d.\s]+/, '').slice(0, 110)}»`);
  const gen = readRepo('.github/workflows/generate.yml') || '';
  const hasCap = /MAX_PER_DAY:\s*\$\{\{\s*github\.event\.inputs\.max_per_day/.test(gen);
  say(`- \`generate.yml\` سقف يومي: ${hasCap ? 'من مدخل التشغيل، وفارغ = بلا سقف (قرار ١٨ ديسمبر)' : 'غير واضح — يُراجع'}`);
  say('\n**تنبيه معروف:** قرار المالك D-20261218-07 «لا سقف يومي»، بينما `data/slots.json` ما زال يحمل `max_per_day` وسطر `SITE_RULES.md` ما زال يذكر حجمًا يوميًا. التوحيد في المرحلة 2، وليس هنا.');

  if (cairoOnUtc.length) {
    say('\n**أسطر cron تعليقها يذكر القاهرة على ساعات UTC:**\n');
    cairoOnUtc.forEach((c) => say(`- \`${c.file}:${c.line}\` — ${c.comment.slice(0, 80)}`));
  }
  return cairoOnUtc;
}

/* ─────────────── التشغيل ─────────────── */
let violations = 0;
try {
  say(`# فحص الوكلاء — ${MODE} — ${new Date().toISOString()}`);
  say(`\nالوضع: ${ENFORCE ? '**مانع**' : 'تحذير فقط (المرحلة 1)'}`);
  if (MODE === 'ownership' || MODE === 'all') violations += checkOwnership().length;
  if (MODE === 'env' || MODE === 'all') violations += checkEnv().length;
  if (MODE === 'schedule' || MODE === 'all') violations += checkSchedule().length;
  say(`\n---\n**الخلاصة:** ${violations} ملاحظة. ${ENFORCE ? 'الوضع مانع.' : 'لا شيء منها يوقف شيئًا في هذه المرحلة.'}`);
} catch (e) {
  say(`\n**خطأ في الفحص نفسه:** \`${e && e.message}\` — الفحص تحذيري، فلا يوقف النشر.`);
}

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) { try { appendFileSync(summaryPath, MD.join('\n') + '\n'); } catch {} }
if (ENFORCE && violations > 0) process.exitCode = 1;
