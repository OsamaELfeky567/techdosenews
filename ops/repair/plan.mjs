#!/usr/bin/env node
// مخطِّط الإصلاح — المرحلة ٤، الخطوة الأولى: **ظل فقط**.
// يقرأ إشارات الأعطال الحقيقية ويكتب «ما كان سيفعله» في ops/repair/last-plan.json.
// لا ينفّذ أي إصلاح: لا dispatch، ولا نشر، ولا كتابة خارج هذا الملف.
// سبب الوجود: نثبت منطق القرار قبل ما نديله سلطة التنفيذ (نفس أسلوب المرحلة ٣).
//
// الاستخدام: node ops/repair/plan.mjs [--json]

import fs from 'node:fs';

const UA = { 'user-agent': 'td-repair-planner', accept: 'application/vnd.github+json' };
const SITE = process.env.PROBE_SITE || 'https://td-arabi.com';
const WORKER = process.env.PROBE_WORKER || 'https://td-bot.td-arabi.workers.dev';
const REPO = 'OsamaELfeky567/techdosenews';
const TOKEN = process.env.GITHUB_TOKEN || '';

async function get(url, headers = {}) {
  try {
    const r = await fetch(url, { headers: { ...UA, ...headers } });
    const body = await r.text();
    return { status: r.status, body };
  } catch (e) {
    return { status: 0, body: '', error: e.message };
  }
}

// ── جمع الإشارات ──
const signals = {};

// 1) الحداثة: عمر أحدث مقال
{
  const r = await get(`${SITE}/data/articles/index.json?t=${Date.now()}`);
  if (r.status !== 200) signals.freshness = { ok: false, why: `index.json ${r.status}` };
  else {
    try {
      const j = JSON.parse(r.body);
      const arts = Array.isArray(j) ? j : j.articles || [];
      const newest = arts.reduce((a, b) => (!a || new Date(b.date) > new Date(a.date) ? b : a), null);
      const ageMin = newest ? Math.round((Date.now() - new Date(newest.date)) / 60000) : null;
      signals.freshness = { ok: ageMin !== null && ageMin <= 120, ageMin, newest: newest && newest.no };
    } catch (e) {
      signals.freshness = { ok: false, why: `index.json unreadable: ${e.message}` };
    }
  }
}

// 2) نبضة الوركر
{
  const r = await get(`${WORKER}/beat`);
  if (r.status !== 200) signals.beat = { ok: false, why: `beat ${r.status}` };
  else {
    try {
      const j = JSON.parse(r.body);
      const age = Number.isFinite(j.age_minutes) ? j.age_minutes : null;
      signals.beat = { ok: age !== null && age <= 16, ageMin: age };
    } catch { signals.beat = { ok: false, why: 'beat unreadable' }; }
  }
}

// 3) workflows: متأخر أو واقف
{
  const regPath = 'ops/workflows-schedule.json';
  let reg = null;
  try { reg = JSON.parse(fs.readFileSync(regPath, 'utf8')); } catch {}
  if (!reg) signals.workflows = { ok: false, why: 'registry missing' };
  else {
    const r = await get(`https://api.github.com/repos/${REPO}/actions/runs?per_page=100`, TOKEN ? { authorization: `Bearer ${TOKEN}` } : {});
    if (r.status !== 200) signals.workflows = { ok: false, why: `runs API ${r.status}` };
    else {
      const runs = JSON.parse(r.body).workflow_runs || [];
      const byName = new Map();
      for (const run of runs) {
        const k = run.path ? run.path.split('/').pop() : run.name;
        if (!byName.has(k)) byName.set(k, []);
        byName.get(k).push(run);
      }
      const now = Date.now();
      const bad = [];
      for (const [file, cfg] of Object.entries(reg.workflows)) {
        if (cfg.on_demand) continue;
        const list = (byName.get(file) || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        const last = list[0];
        const maxGap = cfg.max_gap_minutes || reg.default_max_gap_minutes;
        const gap = last ? Math.round((now - new Date(last.created_at)) / 60000) : null;
        if (!last && maxGap <= 1440) bad.push({ file, verdict: 'stopped', gap: null, maxGap });
        else if (last && gap > maxGap) bad.push({ file, verdict: 'late', gap, maxGap });
      }
      signals.workflows = { ok: bad.length === 0, bad };
    }
  }
}

// ── قواعد القرار (ظل): كل قاعدة تقول السبب والإجراء المقترح ودرجة الخطورة ──
const plan = [];
const nowIso = new Date().toISOString();

if (signals.freshness && signals.freshness.ok === false) {
  plan.push({
    id: 'R1',
    trigger: `أحدث مقال عمره ${signals.freshness.ageMin ?? '؟'} دقيقة (الحد ١٢٠)`,
    action: 'dispatch generate.yml مرة واحدة',
    risk: 'low',
    why: 'التوليد لا ينشر بلا طبقة تحريرية؛ إعادة الإطلاق لا تكسر شيئًا ولا تكرر مقالًا (المرشحات تمنع التكرار).',
    preconditions: ['نبضة الوركر حية (R2 سليم)', 'الكوتة اليومية غير مستنفدة (تُقرأ من execution_history)'],
  });
}

if (signals.beat && signals.beat.ok === false) {
  plan.push({
    id: 'R2',
    trigger: `نبضة الوركر ${signals.beat.ageMin ?? 'غير مقروءة'} دقيقة (الحد ١٦)`,
    action: 'لا إصلاح آلي — تنبيه للمالك فقط',
    risk: 'high',
    why: 'الجدولة الميتة لا تُصلح من داخل الوركر؛ الحل الوحيد المعروف rollback، وقراره للمالك (بوابة §٦.٥).',
    preconditions: [],
  });
}

if (signals.workflows && signals.workflows.ok === false) {
  for (const w of signals.workflows.bad || []) {
    plan.push({
      id: `R3:${w.file}`,
      trigger: `${w.file} ${w.verdict === 'stopped' ? 'بلا تشغيل في ٢٤ ساعة' : `متأخر ${w.gap} دقيقة (المسموح ${w.maxGap})`}`,
      action: `dispatch ${w.file}`,
      risk: w.file.includes('publish') || w.file.includes('generate') ? 'medium' : 'low',
      why: 'إعادة الإطلاق آمنة للـworkflows القراءة/البناء؛ أي workflow يلمس النشر يحتاج تأكيدًا لأن تكراره قد ينشر مرتين.',
      preconditions: ['فحص التزامن: لا تشغيل جارٍ لنفس الـworkflow'],
    });
  }
}

const out = {
  at: nowIso,
  mode: 'shadow',
  note: 'لا شيء هنا نُفِّذ. هذه خطة فقط.',
  signals,
  plan,
  counts: { signals_bad: Object.values(signals).filter((s) => s && s.ok === false).length, actions: plan.length },
};

if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`# خطة الإصلاح (ظل) — ${nowIso}`);
  console.log(`\nالإشارات: ${Object.entries(signals).map(([k, v]) => `${k}=${v && v.ok ? 'سليم' : 'مش سليم'}`).join(' · ')}`);
  if (!plan.length) console.log('\nمفيش إجراء مقترح: كل الإشارات سليمة.');
  else {
    console.log(`\n| # | السبب | الإجراء المقترح | الخطورة |\n|---|---|---|---|`);
    for (const p of plan) console.log(`| ${p.id} | ${p.trigger} | ${p.action} | ${p.risk} |`);
  }
}
try { fs.writeFileSync('ops/repair/last-plan.json', JSON.stringify(out, null, 2)); } catch (e) { console.error(`تعذّر كتابة الخطة: ${e.message}`); }
