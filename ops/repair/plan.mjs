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

// 1ب) آخر قرار في الـpipeline: لو كان skipped_daily_cap فالتوقف مقصود (سقف يومي)، مش عطل.
{
  const r = await get(`${SITE}/data/execution_history.json?t=${Date.now()}`);
  if (r.status === 200) {
    try {
      const j = JSON.parse(r.body);
      const last = (Array.isArray(j) ? j : [])[0];
      signals.history = last ? { ok: true, status: last.status, at: last.at } : { ok: true, status: null };
    } catch { signals.history = { ok: true, status: null }; }
  } else signals.history = { ok: false, why: `history ${r.status}` };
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
    // في الاختبار: PROBE_RUNS_JSON يشير لملف تشغيلات محفوظ بدل نداء الـAPI.
    let runsBody = null;
    if (process.env.PROBE_RUNS_JSON) {
      try { runsBody = fs.readFileSync(process.env.PROBE_RUNS_JSON, 'utf8'); } catch {}
    }
    const r = runsBody ? { status: 200, body: runsBody }
      : await get(`https://api.github.com/repos/${REPO}/actions/runs?per_page=100`, TOKEN ? { authorization: `Bearer ${TOKEN}` } : {});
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
      // تشغيلات جارية الآن: أي workflow له run بحالة in_progress/queued لا يُعاد إطلاقه.
      const busy = new Set();
      for (const run of runs) {
        if (run.status === 'in_progress' || run.status === 'queued') busy.add(run.path ? run.path.split('/').pop() : run.name);
      }
      // «متوقف مقصود»: workflow معطّل من إعدادات GitHub (state != active) مش عطل، فما يُقترحش إطلاقه.
      for (const w of bad) {
        if (process.env.PROBE_RUNS_JSON) { w.state = 'unknown'; continue; } // في الاختبار ما فيه API
        const wr = await get(`https://api.github.com/repos/${REPO}/actions/workflows/${w.file}`, TOKEN ? { authorization: `Bearer ${TOKEN}` } : {});
        try { w.state = JSON.parse(wr.body).state || 'unknown'; } catch { w.state = 'unknown'; }
      }
      signals.workflows = { ok: bad.length === 0, bad, busy: [...busy] };
    }
  }
}

// ── قواعد القرار (ظل): كل قاعدة تقول السبب والإجراء المقترح ودرجة الخطورة ──
const plan = [];
const nowIso = new Date().toISOString();

if (signals.freshness && signals.freshness.ok === false) {
  // R1 مقترح فقط لو النبضة حية ومفيش توليد جارٍ. غير كده يظهر **موقوفًا بسببه**، لا توصية.
  const blocked = [];
  if (!(signals.beat && signals.beat.ok)) blocked.push('النبضة ميتة أو غير معروفة (R2) — الإطلاق سيكون بلا جدولة تضمنه');
  if (signals.workflows && (signals.workflows.busy || []).includes('generate.yml')) blocked.push('توليد جارٍ بالفعل — إطلاق ثانٍ قد ينشر مرتين');
  if (signals.history && signals.history.status === 'skipped_daily_cap') {
    // الحارس ليوم التشغيل الحالي بتوقيت القاهرة فقط. رن من يوم سابق ما يمنعش إطلاق
    // بعد تجديد الحصة — السقف يُصفَّر مع اليوم لا مع مرور الوقت.
    const cairoDay = (iso) => new Date(new Date(iso).getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
    const sameDay = signals.history.at && cairoDay(signals.history.at) === cairoDay(new Date().toISOString());
    if (sameDay) {
      blocked.push(`آخر تشغيل اليوم (بتوقيت القاهرة) رجع skipped_daily_cap — الإطلاق مش هينشر، التوقف مقصود`);
    }
  }
  plan.push({
    id: 'R1',
    status: blocked.length ? 'blocked' : 'proposed',
    blocked_by: blocked,
    trigger: `أحدث مقال عمره ${signals.freshness.ageMin ?? '؟'} دقيقة (الحد ١٢٠)`,
    action: 'dispatch generate.yml مرة واحدة',
    risk: 'low',
    why: 'التوليد لا ينشر بلا طبقة تحريرية؛ إعادة الإطلاق لا تكسر شيئًا ولا تكرر مقالًا (المرشحات تمنع التكرار).',
    preconditions: ['نبضة الوركر حية (R2 سليم)', 'لا تشغيل توليد جارٍ', 'الكوتة اليومية غير مستنفدة'],
  });
}

if (signals.beat && signals.beat.ok === false) {
  plan.push({
    id: 'R2',
    status: 'blocked',
    blocked_by: ['قرار المالك مطلوب — rollback لا يُنفَّذ آليًا'],
    trigger: `نبضة الوركر ${signals.beat.ageMin ?? 'غير مقروءة'} دقيقة (الحد ١٦)`,
    action: 'لا إصلاح آلي — تنبيه للمالك فقط',
    risk: 'high',
    why: 'الجدولة الميتة لا تُصلح من داخل الوركر؛ الحل الوحيد المعروف rollback، وقراره للمالك (بوابة §٦.٥).',
    preconditions: [],
  });
}

if (signals.workflows && signals.workflows.ok === false) {
  // ما يقدر ينشر أو يبعت لجمهور: إطلاقه يحتاج قرارًا بشريًا، لا يُقترح آليًا أبدًا.
  const PUBLISH_CAPABLE = ['generate.yml','trend-desk.yml','publish-keeper.yml','auto-publish.yml','carousel.yml','x-post.yml','fb-story.yml','fb-tools-post.yml','news-video.yml','tts-article.yml','push-manual.yml','tg-digest.yml','backfill-social.yml'];
  for (const w of signals.workflows.bad || []) {
    const blocked = [];
    if ((signals.workflows.busy || []).includes(w.file)) blocked.push('تشغيل جارٍ لنفس الـworkflow الآن — إطلاق ثانٍ يزاحم أو يكرر');
    if (w.state && w.state !== 'active' && w.state !== 'unknown') blocked.push(`الworkflow معطّل في GitHub (state=${w.state}) — توقف مقصود، مش عطل`);
    if (PUBLISH_CAPABLE.includes(w.file)) blocked.push('قادر على النشر/الإرسال — تكراره قد ينشر مرتين، ويحتاج قرارًا بشريًا');
    plan.push({
      id: `R3:${w.file}`,
      status: blocked.length ? 'blocked' : 'proposed',
      blocked_by: blocked,
      trigger: `${w.file} ${w.verdict === 'stopped' ? 'بلا تشغيل في ٢٤ ساعة' : `متأخر ${w.gap} دقيقة (المسموح ${w.maxGap})`}`,
      action: `dispatch ${w.file}`,
      risk: blocked.length ? 'high' : 'low',
      why: 'الإطلاق آمن للـworkflows القراءة/البناء التي لا تنشر ولا ترسل؛ وما عداها موقوف بقرار.',
      preconditions: ['لا تشغيل جارٍ', 'الworkflow مفعّل (state=active)'],
    });
  }
}

const out = {
  at: nowIso,
  mode: 'shadow',
  note: 'لا شيء هنا نُفِّذ. هذه خطة فقط.',
  signals,
  plan,
  counts: {
    signals_bad: Object.values(signals).filter((s) => s && s.ok === false).length,
    proposed: plan.filter((p) => p.status === 'proposed').length,
    blocked: plan.filter((p) => p.status === 'blocked').length,
  },
};

if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`# خطة الإصلاح (ظل) — ${nowIso}`);
  console.log(`\nالإشارات: ${Object.entries(signals).map(([k, v]) => `${k}=${v && v.ok ? 'سليم' : 'مش سليم'}`).join(' · ')}`);
  if (!plan.length) console.log('\nمفيش إجراء مقترح: كل الإشارات سليمة.');
  else {
    console.log(`\n| # | السبب | الإجراء | الحالة | لماذا موقوف |\n|---|---|---|---|---|`);
    for (const p of plan) console.log(`| ${p.id} | ${p.trigger} | ${p.action} | ${p.status === 'proposed' ? 'مقترح' : '**موقوف**'} | ${(p.blocked_by || []).join(' · ') || '—'} |`);
    console.log(`\nمقترح: ${out.counts.proposed} · موقوف: ${out.counts.blocked} — **الظل لا ينفّذ شيئًا**.`);
  }
}
try {
  fs.mkdirSync('ops/repair', { recursive: true });
  fs.writeFileSync('ops/repair/last-plan.json', JSON.stringify(out, null, 2));
} catch (e) { console.error(`تعذّر كتابة الخطة: ${e.message}`); }
