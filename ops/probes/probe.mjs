#!/usr/bin/env node
/**
 * مجسّ TD بالعربي — المرحلة 3.١ (ظل، قراءة فقط)
 *
 * التشغيل: node ops/probes/probe.mjs [--strict]
 * بلا --strict: بيطبع النتيجة ويخرج 0 دائمًا (ظل).
 * مع --strict: يخرج 1 لو أي فحص سليم فشل (يُستخدم في المرحلة 4، وليس الآن).
 *
 * لا يكتب في الريبو ولا في KV، ولا يبعت تنبيهًا، ولا يعمل أي إصلاح.
 */
const STRICT = process.argv.includes('--strict');
const MODE = process.argv.includes('workflows') ? 'workflows' : 'all';
const SITE = process.env.PROBE_SITE || 'https://td-arabi.com';
const WORKER = process.env.PROBE_WORKER || 'https://td-bot.td-arabi.workers.dev';
const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const UA_WORKER = 'td-arabi-probe/1.0';
// في Actions بنقرأ GitHub API بتوكن الـworkflow (5,000 طلب/ساعة بدل 60) عشان P8 ما يبقاش
// «غير معروف» بسبب حد المعدل. محليًا التوكين مش موجود، فالحكم يبقى غير معروف بصراحة.
const GH_TOKEN = process.env.GITHUB_TOKEN || '';

const results = [];
const say = (s = '') => console.log(s);

async function get(url, ua, ms = 20000) {
  const t = new Date();
  const headers = { 'user-agent': ua };
  if (GH_TOKEN && url.startsWith('https://api.github.com/')) headers.authorization = 'Bearer ' + GH_TOKEN;
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
    const body = await r.text();
    return { ok: true, status: r.status, body, ms: Date.now() - t.getTime() };
  } catch (e) {
    return { ok: false, status: 0, body: '', error: String(e && e.message || e), ms: Date.now() - t.getTime() };
  }
}

function record(id, name, healthy, detail, level) {
  // level: 'ok' | 'warn' | 'fail'. التحذير ما بيفشلش التشغيل، والفشل بيفشّله في الوضع الصارم.
  const lv = level || (healthy ? 'ok' : 'fail');
  results.push({ id, name, level: lv, healthy: lv === 'ok', detail });
  const tag = lv === 'ok' ? 'OK  ' : lv === 'warn' ? 'WARN' : 'FAIL';
  say(`${tag} ${id} ${name} — ${detail}`);
}

/** آخر فتحة مرت (ساعة UTC من data/slots.json). */
function lastPassedSlot(nowUtc, slots) {
  const hours = [...slots].sort((a, b) => a - b);
  let last = null;
  for (const h of hours) {
    const at = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), nowUtc.getUTCDate(), h, 17, 0));
    if (at <= nowUtc) last = at;
  }
  if (!last) {
    const y = new Date(nowUtc.getTime() - 86400000);
    const h = hours[hours.length - 1];
    last = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), h, 17, 0));
  }
  return last;
}


/* ---------- فحص كل workflow على حدة ---------- */
async function checkWorkflows() {
  say('\n### الـworkflows: مين شغال، مين متأخر، مين واقف');
  const fs = await import('node:fs');
  let reg = null;
  try { reg = JSON.parse(fs.readFileSync('ops/workflows-schedule.json', 'utf8')); }
  catch { try { const r = await get('https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/ops/workflows-schedule.json?t=' + Date.now(), UA_WORKER); reg = JSON.parse(r.body); } catch {} }
  if (!reg) { record('W0', 'سجل المواعيد', false, 'ops/workflows-schedule.json غير مقروء'); return; }

  let runs = [];
  if (process.env.PROBE_RUNS_JSON) {
    try { runs = JSON.parse(fs.readFileSync(process.env.PROBE_RUNS_JSON, 'utf8')).workflow_runs || []; } catch {}
  } else {
    for (const page of [1, 2]) {
      const r = await get(`https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/runs?per_page=100&page=${page}`, UA_WORKER);
      if (r.status !== 200) { record('W0', 'قراءة التشغيلات', false, `GitHub API أعاد ${r.status || r.error} — الحالة غير معروفة، ولا تُقرأ كسليمة`); return; }
      try { runs = runs.concat(JSON.parse(r.body).workflow_runs || []); } catch {}
    }
  }

  const byName = new Map();
  for (const run of runs) {
    const key = run.path ? run.path.split('/').pop() : run.name;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(run);
  }

  const nowW = new Date();
  const rows = [], problems = [];
  for (const [file, cfg] of Object.entries(reg.workflows)) {
    if (cfg.on_demand || (reg.on_demand || []).includes(file)) continue;
    const list = (byName.get(file) || []).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const last = list.find((x) => x.created_at);
    const lastOk = list.find((x) => x.conclusion === 'success');
    const gap = last ? Math.round((nowW - new Date(last.created_at)) / 60000) : null;
    const maxGap = cfg.max_gap_minutes || reg.default_max_gap_minutes;
    // «واقف» للحاجة اللي المفروض تشتغل خلال ٢٤ ساعة. واللي موعده أطول (تغيير كود مثلًا)
    // ما ينفعش يتحاسب على غيابه، فيتكتب «لم يعمل في آخر ٢٤ ساعة» بلا حكم.
    const verdict = !last ? (maxGap <= 1440 ? 'stopped' : 'idle') : gap > maxGap ? 'late' : 'ok';
    const label = verdict === 'ok' ? 'شغال' : verdict === 'late' ? '**متأخر**' : verdict === 'stopped' ? '**واقف**' : 'لم يعمل في ٢٤ ساعة';
    rows.push(`| \`${file}\` | ${last ? last.created_at.replace('T', ' ').slice(0, 16) : '—'} | ${gap === null ? '—' : gap + ' د'} | ${maxGap} د | ${lastOk ? lastOk.created_at.replace('T', ' ').slice(0, 16) : '—'} | ${label} |`);
    if (verdict === 'late' || verdict === 'stopped') problems.push({ file, verdict, gap, maxGap });
  }

  say('\n| workflow | آخر تشغيل | الفجوة | المسموح | آخر نجاح | الحكم |\n|---|---|---|---|---|---|');
  rows.forEach(say);
  const late = problems.filter((x) => x.verdict === 'late');
  const stopped = problems.filter((x) => x.verdict === 'stopped');
  say('');
  record('W1', 'workflows متأخرة', late.length === 0,
    late.length ? late.map((x) => `${x.file} (${x.gap}د > ${x.maxGap}د)`).join(' · ') : 'لا شيء', late.length ? 'fail' : 'ok');
  record('W2', 'workflows واقفة (لا تشغيل في آخر ٢٤ ساعة)', stopped.length === 0,
    stopped.length ? stopped.map((x) => x.file).join(' · ') : 'لا شيء', stopped.length ? 'fail' : 'ok');
}

async function main() {
  const now = new Date();
  say(`# مجسّ TD بالعربي — ${now.toISOString()} (وضع ${STRICT ? 'صارم' : 'ظل'})\n`);

  // 1) الحافة أولًا: هل الموقع يقرأ لأي وكيل؟
  const edge = {};
  for (const [label, ua] of [['browser', UA_CHROME], ['googlebot', UA_GOOGLEBOT], ['worker', UA_WORKER]]) {
    const r = await get(SITE + '/', ua);
    edge[label] = r;
  }
  const edgeOk = edge.browser.status === 200 && edge.googlebot.status === 200;
  record('P1', 'الحافة تقرأ', edgeOk,
    `browser=${edge.browser.status || edge.browser.error} googlebot=${edge.googlebot.status || edge.googlebot.error} worker=${edge.worker.status || edge.worker.error}`);

  // 2) الحداثة: أحدث مقال مقابل آخر فتحة
  const idxRes = await get(SITE + '/data/articles/index.json', UA_WORKER);
  let newest = null, count = 0, slots = [4, 7, 9, 11, 13, 15, 17];
  try {
    const raw = JSON.parse(idxRes.body);
    const list = Array.isArray(raw) ? raw : (raw.articles || []);
    count = list.length;
    newest = list
      .map((a) => ({ path: a.path || a.url, date: a.date, title: a.title, no: a.no, audio: a.audio, image: a.image, source: a.source }))
      .filter((a) => a.date)
      .sort((a, b) => new Date(b.date) - new Date(a.date))[0] || null;
  } catch (e) {
    record('P2', 'الحداثة', false, `index.json غير مقروء: ${e.message}`);
  }
  try {
    const fs = await import('node:fs');
    if (fs.existsSync('data/slots.json')) {
      const j = JSON.parse(fs.readFileSync('data/slots.json', 'utf8'));
      if (Array.isArray(j.article_slots_utc) && j.article_slots_utc.length) slots = j.article_slots_utc;
    } else {
      // في CI بنعمل sparse checkout، فالملف قد لا يكون موجودًا: نقرأه من الريبو مباشرة.
      const r = await get('https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/data/slots.json?t=' + Date.now(), UA_WORKER);
      const j = JSON.parse(r.body);
      if (Array.isArray(j.article_slots_utc) && j.article_slots_utc.length) slots = j.article_slots_utc;
    }
  } catch {}

  if (newest) {
    const slot = lastPassedSlot(now, slots);
    const graceMs = 25 * 60000;
    const withinGrace = now - slot < graceMs;
    const ageMs = now - new Date(newest.date);
    const ageMin = Math.round(ageMs / 60000);
    const lateVsSlot = !withinGrace && new Date(newest.date) < slot;
    const overTwoHours = ageMs > 2 * 60 * 60000;
    // قرار المالك (18 Dec): التأخر عن الفتحة تحذير، والوصول لساعتين فشل. الفلاتر ترفض
    // مرشحين بشكل مشروع، فما ينفعش كل رفض يبقى إنذارًا؛ لكن ساعتين بلا مقال يعني أن النشر وقف.
    const level = overTwoHours ? 'fail' : lateVsSlot ? 'warn' : 'ok';
    record('P2', 'الحداثة', level === 'ok',
      `أحدث مقال ${newest.no || ''} بتاريخ ${newest.date} (عمره ${ageMin} دقيقة) · آخر فتحة ${slot.toISOString()}${withinGrace ? ' (داخل فترة السماح)' : lateVsSlot ? ' · متأخر عن الفتحة' : ''}${overTwoHours ? ' · **تجاوز ساعتين = النشر واقف**' : ''} · إجمالي ${count}`,
      level);
  }

  // 3) الكاناري: صفحة أحدث مقال كاملة
  if (newest && newest.path) {
    const page = await get(SITE + newest.path, UA_CHROME);
    const html = page.body || '';
    const hasSource = !!(newest.source && html.includes(newest.source));
    const hasImage = !!(newest.image && (html.includes('og:image') || html.includes('twitter:image')));
    const hasAudio = !!(newest.audio && newest.audio.url && html.includes(newest.audio.url.split('/').pop()));
    record('P3', 'الكاناري (سطر مصدر + صورة + صوت)', page.status === 200 && hasSource && hasImage && hasAudio,
      `status=${page.status} source=${hasSource} og:image=${hasImage} audio=${hasAudio}`);
  } else {
    record('P3', 'الكاناري', false, 'لا يوجد مقال حديث للفحص');
  }

  // 4) العامل
  const h = await get(WORKER + '/health', UA_WORKER);
  let workerOk = false;
  try { workerOk = h.status === 200 && JSON.parse(h.body).ok === true; } catch {}
  record('P4', 'الوركر /health', workerOk, `status=${h.status} body=${(h.body || h.error || '').slice(0, 60)}`);

  // 5) الإحصاءات
  const st = await get(WORKER + '/stats', UA_WORKER);
  let statsOk = false, statsTotal = null;
  try { const j = JSON.parse(st.body); statsTotal = j.site && j.site.articles_total; statsOk = st.status === 200 && typeof statsTotal === 'number'; } catch {}
  record('P5', 'الوركر /stats', statsOk, `status=${st.status} articles_total=${statsTotal}`);

  // 6) المقال الأحدث ظاهر على الرئيسية فعلًا (لا في index.json فقط)
  if (newest && newest.path) {
    const home = edge.browser.status === 200 ? edge.browser : await get(SITE + '/', UA_CHROME);
    const html = home.body || '';
    const shown = html.includes(newest.path);
    const firstLink = (html.match(/href="(\/news\/[^"]+)"/) || [])[1] || null;
    record('P6', 'أحدث مقال على الرئيسية', shown,
      shown ? `ظاهر (${newest.path})` : `غير ظاهر · أول رابط في الرئيسية: ${firstLink || 'لا يوجد'} · المتوقع ${newest.path}`);
  } else {
    record('P6', 'أحدث مقال على الرئيسية', false, 'لا يوجد مقال حديث للمقارنة');
  }

  // 7) نبضة الوركر: /beat بيرجع وقت آخر scheduled اتنفذ فعلًا (أي كرون، بأي نتيجة).
  // stats.updated مش نبضة: الإحصاءات بتتجمع لما حد يطلب /stats، فبتفضل قديمة والجدولة شغالة.
  const beat = await get(`${WORKER}/beat`, UA_WORKER);
  let beatObj = null;
  try { beatObj = JSON.parse(beat.body); } catch {}
  if (beat.status !== 200 || !beatObj) {
    record('P7', 'نبضة الوركر (/beat)', false, `status=${beat.status} — لا نبضة مقروءة`);
  } else if (!beatObj.last) {
    record('P7', 'نبضة الوركر (/beat)', false,
      `لا نبضة مسجّلة بعد (last=null) · الكرونات: ${Object.keys(beatObj.by_cron || {}).join(' · ')} — لو عدّى ١٦ دقيقة على النشر تبقى الجدولة ميتة`);
  } else {
    // الشكل: {"last":{"cron":"*/14 * * * *","at":"..."},"age_minutes":1,"by_cron":{...}}
    const lastAt = typeof beatObj.last === 'object' ? beatObj.last.at : beatObj.last;
    const lastCron = typeof beatObj.last === 'object' ? beatObj.last.cron : '';
    const ageMin = Number.isFinite(beatObj.age_minutes) ? beatObj.age_minutes
      : Math.round((Date.now() - new Date(lastAt).getTime()) / 60000);
    const perCron = Object.entries(beatObj.by_cron || {})
      .map(([c, t]) => `${c}: ${t ? Math.round((Date.now() - new Date(t).getTime()) / 60000) + 'د' : '—'}`).join(' · ');
    if (!Number.isFinite(ageMin)) {
      record('P7', 'نبضة الوركر (/beat)', false, `النبضة موجودة لكن عمرها غير قابل للحساب (last=${JSON.stringify(beatObj.last)}) — الحالة غير معروفة`);
    } else {
      const dead = ageMin > 16;
      record('P7', 'نبضة الوركر (/beat)', !dead,
        `آخر scheduled نُفِّذ عمره ${ageMin} دقيقة${lastCron ? ` (${lastCron})` : ''} · الحد 16 = 14 كرون + 2 سماح${dead ? ' · **الجدولة ميتة**' : ''} · لكل كرون: ${perCron}`);
    }
  }
  // 8) الفحص نفسه: هل أنا شغال؟ لو الفحص ما اشتغلش، مفيش حد هيعرف إنه ما اشتغلش.
  // بنقرأ تشغيلات هذا الـworkflow من GitHub ونقيس الفجوة بين آخر تشغيل ودلوقتي.
  try {
    const r = await get('https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/probes.yml/runs?per_page=5', UA_WORKER);
    if (r.status !== 200) {
      // «مش عارف» مش «سليم»: لو GitHub رفض القراءة، الحكم غير متاح والإشارة تبقى حمراء.
      record('P8', 'الفحص نفسه شغال', false, `تعذّر التحقق: GitHub API أعاد ${r.status || r.error || 'لا رد'} — الحالة غير معروفة، ولا تُقرأ كسليمة`);
    } else {
      const runs = (JSON.parse(r.body).workflow_runs || []);
      const prev = runs.find((x) => x.created_at && new Date(x.created_at) < now);
      const gap = prev ? Math.round((now - new Date(prev.created_at)) / 60000) : null;
      const selfOk = gap !== null && gap <= 45;
      record('P8', 'الفحص نفسه شغال', selfOk,
        gap === null ? 'لا يوجد تشغيل سابق للفحص — الجدولة لم تعمل أبدًا' : `آخر تشغيل للفحص قبلي عمره ${gap} دقيقة (المسموح 45) · التشغيل ${prev.id}`);
    }
  } catch (e) {
    record('P8', 'الفحص نفسه شغال', false, `تعذّر قراءة تشغيلات الفحص: ${e.message}`);
  }

  if (MODE === 'all') await checkWorkflows();

  // الملخص
  const failed = results.filter((r) => r.level === 'fail');
  const warned = results.filter((r) => r.level === 'warn');
  const okCount = results.filter((r) => r.level === 'ok').length;
  say(`\n**الخلاصة:** ${okCount}/${results.length} سليم${warned.length ? ` · ${warned.length} تحذير` : ''}${failed.length ? ` · ${failed.length} فشل` : ''}.`);
  if (warned.length) say(`تحذير: ${warned.map((f) => f.id).join(', ')}`);
  if (failed.length) say(`فشل: ${failed.map((f) => f.id).join(', ')}`);

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const fs = await import('node:fs');
    const md = [
      `## مجسّ TD بالعربي — ${now.toISOString()} (${STRICT ? 'صارم' : 'ظل'})`,
      '',
      '| # | الفحص | النتيجة | التفصيل |',
      '|---|---|---|---|',
      ...results.map((r) => `| ${r.id} | ${r.name} | ${r.level === 'ok' ? 'سليم' : r.level === 'warn' ? 'تحذير' : '**مش سليم**'} | ${String(r.detail).replace(/\|/g, '\\|')} |`),
      '',
      `**${okCount}/${results.length} سليم**${warned.length ? ` · ${warned.length} تحذير` : ''}${failed.length ? ` · ${failed.length} فشل` : ''}.`,
    ].join('\n');
    try { fs.appendFileSync(summaryPath, md + '\n'); } catch {}
  }

  if (STRICT && failed.length) process.exitCode = 1;
}

(async () => {
  if (MODE === 'workflows') {
    // وضع الـworkflows: بلا فحوص الموقع، وبملخص مكتوب بنفس الصيغة.
    say(`# فحص الـworkflows — ${new Date().toISOString()}`);
    await checkWorkflows();
    const failedW = results.filter((r) => r.level === 'fail');
    say(`\n**الخلاصة:** ${results.filter((r) => r.level === 'ok').length}/${results.length} سليم${failedW.length ? ` · ${failedW.length} فشل` : ''}.`);
    const sp = process.env.GITHUB_STEP_SUMMARY;
    if (sp) {
      const fs2 = await import('node:fs');
      const md = ['## فحص الـworkflows — ' + new Date().toISOString(), '', '| # | الفحص | النتيجة | التفصيل |', '|---|---|---|---|',
        ...results.map((r) => `| ${r.id} | ${r.name} | ${r.level === 'ok' ? 'سليم' : r.level === 'warn' ? 'تحذير' : '**مش سليم**'} | ${String(r.detail).replace(/\|/g, '\\|')} |`)].join('\n');
      try { fs2.appendFileSync(sp, md + '\n'); } catch {}
    }
    if (STRICT && failedW.length) process.exitCode = 1;
    return;
  }
  await main();
})().catch((e) => {
  say(`خطأ في المجسّ نفسه: ${e && e.message}`);
  if (STRICT) process.exitCode = 1;
});
