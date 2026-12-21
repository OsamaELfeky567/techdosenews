// «الناس اللي ورا الأخبار»: بيختار الشخصية الأكثر ظهورًا في أخبار الموقع آخر ٧ أيام، ومعاه
// المصادر اللي ظهرت فيها بالظبط — عشان المقال يتكتب من مصادر حقيقية مش من انطباع.
// الخطوة دي حتمية (بدون AI): بتقرأ أرشيف الموقع وتحسب. الكتابة بعدها بتحصل في المولّد.
// Usage: node scripts/figures.mjs [--pick] [--days 7] [--min 3]
import fs from 'node:fs';

const args = process.argv.slice(2);
const argVal = (name, def) => { const i = args.indexOf(name); return i > -1 && args[i + 1] && !String(args[i + 1]).startsWith('--') ? args[i + 1] : def; };
const days = +argVal('--days', 7);
const minMentions = +argVal('--min', 3);
const OUT = 'data/figures/candidate.json';

const FIGURES = [
  ['elon-musk', 'إيلون ماسك', 'Elon Musk', /elon\s*musk|إيلون\s*ماسك|ايلون\s*ماسك/i],
  ['sam-altman', 'سام ألتمان', 'Sam Altman', /sam\s*altman|سام\s*ألتمان|سام\s*التمان/i],
  ['jensen-huang', 'جنسن هوانج', 'Jensen Huang', /jensen\s*huang|جنسن\s*هوانج|جنسن\s*هوانغ/i],
  ['satya-nadella', 'ساتيا ناديلا', 'Satya Nadella', /satya\s*nadella|ساتيا\s*ناديلا/i],
  ['sundar-pichai', 'سندر بيتشاي', 'Sundar Pichai', /sundar\s*pichai|سندر\s*بيتشاي|سوندار\s*بيتشاي/i],
  ['mark-zuckerberg', 'مارك زوكربرج', 'Mark Zuckerberg', /zuckerberg|زوكربرج|زوكربيرج/i],
  ['tim-cook', 'تيم كوك', 'Tim Cook', /tim\s*cook|تيم\s*كوك/i],
  ['dario-amodei', 'داريو أمودي', 'Dario Amodei', /dario\s*amodei|داريو\s*أمودي|داريو\s*امودي/i],
  ['demis-hassabis', 'ديمس هاسابيس', 'Demis Hassabis', /demis\s*hassabis|ديمس\s*هاسابيس|هاسابيس/i],
  ['lisa-su', 'ليزا سو', 'Lisa Su', /lisa\s*su|ليزا\s*سو/i],
  ['andy-jassy', 'آندي جاسي', 'Andy Jassy', /andy\s*jassy|آندي\s*جاسي|اندي\s*جاسي/i],
  ['alex-karp', 'أليكس كارب', 'Alex Karp', /alex\s*karp|أليكس\s*كارب/i],
  ['arvind-srinivas', 'أرفيند سرينيفاس', 'Aravind Srinivas', /arvind\s*srinivas|أرفيند/i],
  ['mira-murati', 'ميرا موراتي', 'Mira Murati', /mira\s*murati|ميرا\s*موراتي/i],
  ['palmer-luckey', 'بالمر لاكي', 'Palmer Luckey', /palmer\s*luckey|بالمر\s*لاكي/i],
  ['jeff-bezos', 'جيف بيزوس', 'Jeff Bezos', /jeff\s*bezos|جيف\s*بيزوس/i],
  ['bill-gates', 'بيل جيتس', 'Bill Gates', /bill\s*gates|بيل\s*جيتس/i],
];

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const UA = 'TDArabiBot/1.0 (+https://td-arabi.com)';

// إشارة من بره: عناوين آخر أسبوع من نفس مصادر الـRSS بتاعة الموقع (مش من مقالاتنا بس،
// لأن مقالاتنا نادرًا ما بتذكر أسماء الأشخاص في العنوان).
function parseFeed(xml, src) {
  const out = [];
  const blocks = xml.split(/<item[\s>]|<entry[\s>]/i).slice(1);
  for (const b of blocks) {
    const t = (b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
    const l = (b.match(/<link[^>]*href="([^"]+)"/i) || b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1];
    const d = (b.match(/<(?:pubDate|updated|published)[^>]*>([\s\S]*?)<\/(?:pubDate|updated|published)>/i) || [])[1];
    if (!t) continue;
    const title = t.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ').trim();
    const link = String(l || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    const ts = d ? Date.parse(d) : 0;
    out.push({ title, link, ts: isNaN(ts) ? 0 : ts, source: src });
  }
  return out;
}

async function fetchFeeds() {
  const sources = rj('data/rss_sources.json', []).filter(s => s.enabled !== false);
  const from = Date.now() - days * 864e5;
  const items = [];
  await Promise.all(sources.map(async s => {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(s.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: ctl.signal });
      clearTimeout(t);
      if (!r.ok) return;
      const xml = await r.text();
      for (const it of parseFeed(xml, s.name)) if (!it.ts || it.ts >= from) items.push(it);
    } catch { /* مصدر واقع مش بيوقف المهمة */ }
  }));
  return items;
}


// تجميع العناوين اللي بتتكلم عن نفس القصة: كلمة-بكلمة، وأي عنوانين بيتشاركوا أكتر من ثلث الكلمات
// بيتحسبوا قصة واحدة. من غير كده، مصدر واحد بينشر ٣ زوايا لنفس الخبر بيخلي الشخص يبان «الأكثر ظهورًا».
const STOP = new Set(['the','a','an','and','or','of','to','in','on','for','with','as','at','by','from','is','are','be','after','over','new','says','said','his','her','its','that','this','he','she','it','how','why','what','من','في','على','عن','إلى','الى','مع','بعد','قبل','هذا','هذه','الذي','التي','أن','ان','كان','قد','ما','لا','و','أو','او','ثم','بين','حتى','كل','عند','عندما','يوم','خلال','ضد','حول','بسبب','إن','أكد','يكشف','كشف','جديد','جديدة','تقنية','إنفيديا','انفيديا']);
const tokens = t => new Set(String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
const jac = (a, b) => { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let i = 0; for (const w of A) if (B.has(w)) i++; return i / (A.size + B.size - i); };
function clusterStories(hits) {
  const clusters = [];
  for (const h of hits) {
    let best = null, bestSim = 0;
    for (const cl of clusters) for (const x of cl.items) {
      const s = jac(x.title, h.title);
      if (s > bestSim) { bestSim = s; best = cl; }
    }
    if (best && bestSim > 0.32) {
      best.items.push(h);
      if (bestSim > (best.evidence ? best.evidence.similarity : 0)) {
        const prev = best.items[best.items.length - 2];
        best.evidence = { pair: [best.items.indexOf(prev), best.items.length - 1], similarity: +bestSim.toFixed(2), shared_terms: sharedTerms(prev.title, h.title) };
      }
    } else {
      clusters.push({ items: [h], evidence: null });
    }
  }
  return clusters;
}
// الكلمات المشتركة الفعلية اللي خلّت عنوانين يتجمّعوا: بتتخزن مع الكلاستر عشان الدليل يبقى مقروء،
// مش مجرد رقم تشابه (طلب ops عبر main، 21 Dec 2026).
function sharedTerms(a, b) {
  const A = tokens(a), B = tokens(b);
  const out = [];
  for (const w of A) if (B.has(w)) out.push(w);
  return out.slice(0, 12);
}
const isoDay = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : '');
const outletOf = (h) => String(h.source || h.source_name || '').trim();
// الظهور = عنوان + منفذ + لينك + تاريخ. الظهور الناقص بيتسجّل بس مايتحسبش في العدّ.
const appearance = (h) => ({ title: String(h.title || ''), outlet: outletOf(h), link: String(h.link || ''), date: isoDay(h.ts) });
const complete = (a) => !!(a.title && a.outlet && a.link && a.date);
function clusterView(cl) {
  const items = cl.items.map(appearance);
  const usable = items.filter(complete);
  const outlets = [...new Set(usable.map((i) => i.outlet))];
  const ev = cl.evidence || null;
  const same_event = outlets.length >= 2 && !!ev && ev.similarity > 0.32 && ev.shared_terms.length >= 2;
  return {
    lead_title: items[0] ? items[0].title : '',
    items,
    outlets,
    independent_outlets: outlets.length,
    same_event,
    evidence: ev,
  };
}
let index = rj('data/articles/index.json', []);
if (!Array.isArray(index)) index = index.articles || [];
const now = Date.now();
const from = now - days * 864e5;
const recent = index.filter(a => a && a.path && a.status !== 'draft' && (Date.parse(a.date || '') || 0) >= from);
const feedItems = await fetchFeeds();
const counts = [];
for (const [key, ar, en, rx] of FIGURES) {
  const inFeeds = feedItems.filter(it => rx.test(it.title));
  const inSite = recent.filter(a => rx.test(String(a.title || '') + ' ' + String(a.source_title || '') + ' ' + String(a.excerpt || '')));
  const hits = [...inFeeds, ...inSite.map(a => ({ title: a.title, link: a.link || '', source: a.source_name || a.source || '', ts: Date.parse(a.date || '') || 0 }))];
  if (!hits.length) continue;
  const clusters = clusterStories(hits);
  const outlets = [...new Set(hits.map(outletOf).filter(Boolean))];
  counts.push({ key, ar, en, n: hits.length, feed: inFeeds.length, site: inSite.length, stories: clusters.length, outlets, clusters, hits });
}
counts.sort((a, b) => b.n - a.n || (Date.parse(b.hits[0].date || '') - Date.parse(a.hits[0].date || '')));
const top = counts[0];
const report = {
  as_of: new Date().toISOString().slice(0, 10),
  window_days: days,
  articles_in_window: recent.length,
  feed_items_in_window: feedItems.length,
  ranking: counts.slice(0, 6).map(c => ({ person: c.ar, mentions: c.n, headline_clusters: c.stories, outlets: c.outlets.length, in_feeds: c.feed, on_site: c.site })),
  picked: top ? { key: top.key, person_ar: top.ar, person_en: top.en, mentions: top.n, headline_clusters: top.stories, outlets: top.outlets } : null,
};
if (args.includes('--pick')) {
  fs.mkdirSync('data/figures', { recursive: true });
  // شرط الترشيح: ظهور كفاية + أكتر من مصدر واحد. ده ترشيح مش تصريح:
  // لازم حد يفتح المصادر ويتأكد إنها أحداث مستقلة قبل أي كتابة (شوف data/figures/verify-*.md).
  const MIN_OUTLETS = +argVal('--min-outlets', 2);
  const stories = (top ? top.clusters.map(clusterView) : []);
  const sameEventStories = stories.filter(s => s.same_event);
  const why = !top ? 'مفيش ظهورات'
    : top.n < minMentions ? `أقل من ${minMentions} ظهور في ${days} أيام`
    : top.outlets.length < MIN_OUTLETS ? `مصدر واحد بس (${top.outlets.join('، ')}) — محتاج مصدر تاني مستقل`
    : !sameEventStories.length ? `الظهورين من مصدرين مختلفين بس مش نفس الحدث (${stories.length} كلاستر، مفيش واحد فيهم مصدرين مستقلين بنفس الحدث)`
    : '';
  if (why) {
    fs.writeFileSync(OUT, JSON.stringify({
      ...report,
      ready: false,
      reason: why,
      same_event: false,
      publishable_by_evidence: false,
      stories,
      appearances: top ? top.hits.map(appearance) : [],
    }, null, 1) + '\n');
    console.log(JSON.stringify(report, null, 1));
    console.log(`[figures] no piece this week: ${why}`);
    process.exit(0);
  }
  const sources = top.hits.slice(0, 10).map(h => ({ title: h.title, link: h.link || '', source_name: outletOf(h), date: isoDay(h.ts) }));
  fs.writeFileSync(OUT, JSON.stringify({
    ...report,
    ready: true,
    person: report.picked,
    same_event: true,
    publishable_by_evidence: true,
    stories: sameEventStories,
    appearances: top.hits.map(appearance),
    sources,
  }, null, 1) + '\n');
  console.log(JSON.stringify(report, null, 1));
  console.log(`[figures] proposed ${top.ar} (${top.n} mentions, ${top.outlets.length} outlets) -> ${OUT} — needs a source check before any writing`);
}
