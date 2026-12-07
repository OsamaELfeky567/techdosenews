// Creates one GitHub issue when the daily Egypt price run rejected a price (>30% move in a day) or a source failed.
// Runs inside the phone-prices workflow with GITHUB_TOKEN; does nothing outside Actions.
import fs from 'fs';

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
if (!repo || !token) { console.log('[prices-alert] no GITHUB_REPOSITORY/GITHUB_TOKEN - skipping'); process.exit(0); }

let a = {};
try { a = JSON.parse(fs.readFileSync('data/phones/prices-alerts.json', 'utf8')); } catch {}
const list = Array.isArray(a.alerts) ? a.alerts : [];
const failed = (Array.isArray(a.sources) ? a.sources : []).filter(s => !s.ok);
if (!list.length && !failed.length) { console.log('[prices-alert] nothing to report'); process.exit(0); }

const lines = [];
if (failed.length) {
  lines.push('مصادر فشلت في سحب الأسعار (الصفحة احتفظت بآخر أسعار صحيحة):', '');
  for (const s of failed) lines.push(`- ${s.id}: ${s.error || 'no rows'}`);
  lines.push('');
}
if (list.length) {
  lines.push('أسعار تغيّرت بأكثر من ٣٠٪ في يوم واحد، فتم رفضها والاحتفاظ بالسعر السابق:', '');
  for (const x of list) lines.push(`- ${x.name || x.key} (${x.store}): ${x.old} ← ${x.new} (${x.pct}%)`);
}
lines.push('', `وقت التشغيل: ${a.at || new Date().toISOString()}`);

const title = `أسعار الموبايلات: ${list.length} سعر مرفوض${failed.length ? ` و${failed.length} مصدر فشل` : ''} — ${new Date().toISOString().slice(0, 10)}`;
try {
  const r = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'user-agent': 'td-prices', accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: JSON.stringify({ title, body: lines.join('\n') }),
  });
  console.log('[prices-alert] issue', r.status, (await r.text()).slice(0, 200));
} catch (e) {
  console.log('[prices-alert] error', e.message);
}
