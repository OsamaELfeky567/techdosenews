// TD Arabi: one-article-per-run generator. Runs on GitHub Actions (Node 20, no dependencies).
// Flow: RSS -> filters -> dedupe -> Gemini (fallback Groq) -> checks -> index.json -> .run/result.json
import fs from 'fs';
import { execFileSync } from 'child_process';
import { articleUrl } from './lib/urls.mjs';
import { cleanBody, hasMarkdownLeak } from './lib/clean-body.mjs';
import { createRetryState } from './lib/ai-retry.mjs';
import { growToFloor, wordsOf } from './lib/expand.mjs';
import { lintTitle } from './title-lint.mjs';
import { AR_NUMBER_WORDS, bodyFactCheck, dropOrphanHeadings, structureProblems } from './article-guards.mjs';
import { layerProblem, factKindOf } from './lib/editorial-layer.mjs';
import { stripFiller, bodyProblem, summaryProblem, fillerSentenceRatio } from './lib/content-quality.mjs';

const E = process.env;
const DRY_RUN = E.DRY_RUN === 'true';
// 18 Dec 2026: one call may write the editorial layer and the extra paragraphs together (the free AI quota
// ran out because every article spent a second call on the layer). 'separate' restores the old path.
const LAYER_MODE = (E.LAYER_MODE || 'merged').toLowerCase();

const MAX_PER_DAY = +(E.MAX_PER_DAY || 6); // owner via main 19 Dec 2026: 4-6 articles a day, quality first - the ceiling is 6
const BASE_PER_DAY = +(E.BASE_PER_DAY || 6); // same decision: the base quota is the same 6, so the trend-only tier never kicks in by count
const TREND_MIN = +(E.TREND_MIN || 25);          // trend score needed for articles beyond BASE_PER_DAY
const FRESH_HOURS = +(E.FRESH_HOURS || 36);
const MIN_SCORE = +(E.MIN_SCORE || 60);
// 650 is the owner's floor and it is hard: a draft below it is grown, retried on another model, grown
// again, and then dropped - the cycle ends with no article. The default is 650 here as well, so a
// workflow that forgets MIN_WORDS can never quietly lower the gate (12 Dec).
// Owner via main, 21 Dec 2026: nothing publishes under 850 words. The median page sat at 689 and that is
// exactly what a low-value judgment keys on, so the floor is the rule, not the target.
const MIN_WORDS = +(E.MIN_WORDS || 850);
const EXPAND_CEILING = +(E.EXPAND_CEILING || 950);  // editorial ceiling for one article
const EXPAND_ROUNDS = +(E.EXPAND_ROUNDS || 4);   // 18 Dec 2026: provider quota is the bottleneck, four rounds is what a 200-350w draft needs      // append-only expansion rounds per draft
const MULTI_MIN_CHARS = +(E.MULTI_MIN_CHARS || 5000); // a source shorter than this is combined with related sources
const TREND_DESK = E.TREND_DESK === '1';           // hourly Google Trends desk (owner request 1 Dec): separate cap, quiet hours
const TREND_DESK_MAX = +(E.TREND_DESK_MAX || 12);
const HARD_BAN = /\b(bet|betting|casino|gambl\w*|poker|1xbet|lottery|odds|porn|quran|islam\w*|church|pope|prayer|fatwa)\b|مراهنات|رهان|قمار|كازينو|قرآن|فتوى|صلاة|كنيسة|الدين/i;
const SOFT_BAN = /\b(election|vote|parliament|minister|president|war|israel|gaza|trump|biden|hezbollah|hamas|killed|shooting|court|police)\b|انتخابات|حرب|غزة|إسرائيل|وزير|رئيس|برلمان|حزب|اغتيال|سياس|نائب|سفير|هجوم|قصف|اعتقال|محكمة/i;
const FIGURES = /\b(elon musk|musk|jensen huang|sam altman|tim cook|zuckerberg|jeff bezos|satya nadella|sundar pichai|lisa su|dario amodei|demis hassabis|bill gates|mark gurman|marques brownlee|mrbeast)\b|إيلون ماسك|ماسك|جينسن هوانغ|سام ألتمان|تيم كوك|زوكربيرغ|بيزوس|ساتيا ناديلا|سوندار بيتشاي|بيل غيتس/i;
const TREND_GEOS = ['EG', 'SA', 'AE', 'KW', 'QA', 'JO', 'MA', 'US', 'GB', 'CA', 'AU', 'IN', 'DE', 'FR', 'TR', 'JP', 'KR', 'BR'];
const BASE = 'https://td-arabi.com';
const GEMINI_MODELS = (E.GEMINI_MODELS || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map(s => s.trim()).filter(Boolean);
const GROQ_MODEL = E.GROQ_MODEL || 'openai/gpt-oss-120b';
// Second key, when the repo has one, is used as soon as the first answers 429/503. Empty env vars are ignored.
const GEMINI_KEYS = [...new Set([E.GEMINI_API_KEY, E.GEMINI_API_KEY_2, E.GEMINI_API_KEY_3, E.GEMINI_API_KEY_4, E.GEMINI_API_KEY_5, E.GEMINI_API_KEY_6].filter(Boolean))];
const GROQ_KEYS = [...new Set([E.GROQ_API_KEY, E.GROQ_API_KEY_2].filter(Boolean))];
const GEMINI_BASE = E.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
const GROQ_BASE = E.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
// 3 attempts per model with growing waits (2s, 6s), then that model is skipped for the rest of the run.
// (created below, once sleep and log exist)
const INDEX = 'data/articles/index.json';
const UA = 'Mozilla/5.0 (compatible; TDArabiBot/2.0; +https://td-arabi.com)';
// two sources may feed one article only when their headlines are about the same story
const TITLE_STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'you', 'your', 'new', 'how', 'why', 'what', 'when', 'about', 'after', 'into', 'over', 'more', 'than', 'will', 'can', 'not', 'its', 'has', 'have', 'was', 'were', 'are', 'all', 'but', 'out', 'now', 'one', 'two', 'get', 'gets', 'first', 'here', 'just', 'said', 'says', 'says', 'this', 'they', 'their', 'could', 'would', 'should', 'best', 'every', 'make', 'made', 'back', 'been', 'being', 'only', 'even', 'than', 'then', 'there', 'these', 'those', 'which', 'while', 'where', 'who', 'whom', 'very', 'much', 'many', 'most', 'some', 'such', 'into', 'onto', 'upon', 'also']);
const titleTokens = (t) => new Set(String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter(w => w.length >= 4 && !TITLE_STOP.has(w)));
const sameStory = (a, b) => { const A = titleTokens(a), B = titleTokens(b); if (!A.size || !B.size) return false; let n = 0; for (const w of A) if (B.has(w)) n++; return n >= 2; };

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const wj = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n', 'utf8');
const KW = rj('data/keywords.json', []).map(k => (typeof k === 'string' ? k : (k && k.q) || '')).filter(Boolean).map(s => String(s).toLowerCase());
const KW_BOOST = +(E.KW_BOOST || 30);   // a story that matches a real search query outranks a fresher one
const log = (...a) => console.log(...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RETRY = createRetryState({ sleep, log });

// ---- daily AI budget (owner via main, 18 Dec 2026) ----
// The free quotas are a daily pool, not a per-run one. Before this, the morning runs spent the whole pool
// and every afternoon run died on 429 as if the providers were down. The budget is spent at a pace: a run
// may only start while today's calls are behind the line that the elapsed part of the publishing window
// would allow, and it stops adding candidates once the day's total is reached. A run that finds the line
// already reached waits for tomorrow and is recorded as deferred, never as a failure.
const AI_BUDGET_FILE = 'data/ai-budget.json';
// One number for the whole pipeline (18 Dec 2026): the gate in scripts/ai-budget.mjs used to default to
// 600 while this script defaulted to 300, so the gate started runs that this script then deferred. Resolve
// it from the env, then from the budget file, then 300, in both scripts.
const AI_DAILY_BUDGET = +(E.AI_DAILY_BUDGET || (rj('data/ai-budget.json', {}) || {}).budget || 300);
const BUDGET_TZ_MIN = +(E.BUDGET_TZ_OFFSET_MIN || 120);   // Cairo
const BUDGET_WINDOW = [7, 23];                            // local hours the publishing day runs
const budgetNow = () => new Date(Date.now() + BUDGET_TZ_MIN * 60000);
function budgetState() {
  const day = budgetNow().toISOString().slice(0, 10);
  const st = rj(AI_BUDGET_FILE, {}) || {};
  if (st.day !== day) return { day, calls: 0, deferred_runs: 0, runs: 0 };
  return { day, calls: +(st.calls || 0), deferred_runs: +(st.deferred_runs || 0), runs: +(st.runs || 0) };
}

// Tracked trending topics (owner request): always pass the tech filter, get a trend boost, and may publish beyond the base quota.
const TRACKED_RX = /\bgta\s?(6|vi)\b|grand theft auto\s?(6|vi)\b|\brockstar games\b|جي ?تي ?اي? ?(6|٦)|جاتا ?(6|٦)|جراند ثيفت أوتو/i;
const GAMING_RX = /\b(gta|playstation|ps5|ps6|xbox|nintendo|switch 2|steam deck|steam|rockstar|esports|nvidia geforce|gpu|game pass|call of duty|fortnite|minecraft|elden ring|zelda|mario|battlefield|assassin's creed|resident evil|valve)\b|ألعاب|لعبة|بلايستيشن|إكس بوكس|نينتندو/i;
const TRACKED_BOOST = 40;
// Owner focus (1 Dec): phones (core), phone comparisons, EVs, AI companies/models, gaming companies, big tech. Score boosts only; quotas and quality gate unchanged.
// topics.md is the source of topic priority (owner decision 11 Dec: the Gulf comes first, Egypt second).
// Each table row `| boost | words |` becomes one boost rule; words are separated by Arabic or Latin commas.
// The list below stays as the fallback, so a missing or unreadable topics.md never stops the pipeline.
const TOPICS_MD = (() => { try { return fs.readFileSync('topics.md', 'utf8'); } catch { return ''; } })();
const TOPIC_RULES = (() => {
  const out = [];
  for (const line of TOPICS_MD.split('\n')) {
    const m = line.match(/^\|\s*(\d{1,3})\s*\|\s*([^|]+?)\s*\|\s*$/);
    if (!m) continue;
    const words = m[2].split(/[،,]/).map(w => w.trim()).filter(w => w.length > 1)
      .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (words.length) out.push([new RegExp('(' + words.join('|') + ')', 'i'), +m[1]]);
  }
  return out;
})();
const FOCUS = [
  ...TOPIC_RULES,
  [/\b(ev|evs|electric (car|vehicle|truck)s?|byd|rivian|lucid|xpeng|nio|polestar|tesla|ioniq|cybertruck|charging network|solid[- ]state battery)\b|سيارات? كهربائية|تسلا/i, 22],
  [/\b(iphone|galaxy s?\d*|galaxy (z|a)\w*|pixel|oneplus|xiaomi|oppo|vivo|honor|realme|huawei|nothing phone|smartphone|snapdragon|exynos|dimensity|a\d\d chip)\b|هاتف|آيفون|سامسونج|شاومي|هواوي/i, 12],
  [/\b(openai|anthropic|claude|gemini|chatgpt|gpt-?\d|llama|mistral|deepseek|grok|xai|copilot|sora|meta ai)\b|الذكاء الاصطناعي/i, 8],
  [/\b(apple|google|samsung|microsoft|meta|amazon|nvidia|intel|amd|qualcomm|tsmc|sony|nintendo|valve|epic games|ea|ubisoft|activision|take-two|rockstar|xbox|playstation)\b/i, 6],
];
const focusBoost = h => FOCUS.reduce((m, [rx, b]) => rx.test(h) ? Math.max(m, b) : m, 0);

// Best sellers (owner request 8 Dec, live): the phones people actually buy in Egypt get the highest priority.
// Names and order come from data/phones/best-sellers.json, which scripts/egypt-prices.mjs rebuilds daily from
// each Egyptian store's own popularity order. Set BS_BOOST=0 to switch the boost off without a code change.
const BS_BOOST = E.BS_BOOST === '0' ? 0 : 1;
// same text shape on both sides: lowercase, alef/hamza and ya unified, diacritics dropped
const bsNorm = t => String(t || '').toLowerCase().replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0649/g, '\u064a').replace(/[\u064b-\u0652]/g, '').replace(/\s+/g, ' ');
const BS_AR_BRAND = /^(سامسونج|آبل|ابل|شاومي|أوبو|اوبو|هونر|ريلمي|إنفينكس|انفينكس|تكنو|فيفو|هواوي|موتورولا|ناثينج|جوجل|ون بلس|نوكيا|اتش ام دي)\s+/;
const BS_EN_BRAND = /^(samsung|apple|xiaomi|redmi|oppo|vivo|honor|realme|infinix|tecno|huawei|nothing|oneplus|nokia|motorola|itel|hmd|google)\s+/i;
const rxEsc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BEST_SELLERS = (() => {
  if (!BS_BOOST) return [];
  const items = rj('data/phones/best-sellers.json', { items: [] }).items || [];
  const out = [];
  items.slice(0, 40).forEach((r, i) => {
    const rank = i + 1;
    const boost = rank <= 5 ? 100 : rank <= 10 ? 80 : rank <= 20 ? 60 : 15;   // strictly falling by rank (owner, 9 Dec)
    const pats = new Set();
    const ar = bsNorm(r.name_ar).trim(), en = bsNorm(r.name_en).trim();
    if (ar.length >= 4) { pats.add(rxEsc(ar)); const w = ar.replace(BS_AR_BRAND, '').trim(); if (w.length >= 4) pats.add(rxEsc(w)); }
    if (en.length >= 4) { pats.add(rxEsc(en)); const w = en.replace(BS_EN_BRAND, '').trim(); if (w.length >= 4) pats.add(rxEsc(w)); }
    // the model part on its own ("galaxy a17", "a6x", "reno 15f"), only when it mixes letters and digits
    const rest = en.replace(BS_EN_BRAND, '').trim();
    if (rest.length >= 3 && /\d/.test(rest) && /[a-z]/.test(rest)) pats.add(rxEsc(rest));
    if (pats.size) out.push({ rank, boost, name: r.name_ar || r.name_en, rx: new RegExp('(?:' + [...pats].join('|') + ')', 'i') });
  });
  return out;
})();
const bestSellerHit = h => { const n = bsNorm(h); return BEST_SELLERS.find(b => b.rx.test(n)) || null; };

// ---------- question desk (owner via main, 17 Dec 2026) -------------------------------------------
// What earns impressions is question-shaped («سعر …»، «مواصفات …»، «أفضل …»); the announce/launch news
// stream earns almost nothing. At least half of each day's output must be question-shaped. The daily
// volume, the 650-word floor and the source rules do not change: this is a targeting change only.
const Q_INTENTS = [
  ['price', /سعر|أسعار|اسعار|بكام|price/i],
  ['specs', /مواصفات|specs|specifications/i],
  ['best', /أفضل|افضل|أحسن|احسن|\bbest\b/i],
  ['compare', /مقارنة|مقارنه|\bvs\b|ضد /i],
  ['launch', /موعد الإطلاق|موعد الاطلاق|متى ينزل|تاريخ الإطلاق|تاريخ الاطلاق|release date/i],
  ['where', /أماكن الشراء|اماكن الشراء|من أين|من اين|فين أشتري|وين أشتري|where to buy/i],
  ['worth', /هل يستحق|هل يستاهل|يستحق الشراء|worth it/i],
];
function qIntentOf(t) { const s = String(t || ''); for (const [k, rx] of Q_INTENTS) if (rx.test(s)) return k; return ''; }
const QUESTION_SHARE_MIN = +(E.QUESTION_SHARE_MIN || 0.5);
// Owner via main, 20 Dec 2026: the day's six were all phones. At least two of a day's articles should be non-phone
// (companies, AI, crypto, world news). A steer, not a gate: a day with no worthy non-phone story stays short.
const MIX_NON_PHONE_MIN = +(E.MIX_NON_PHONE_MIN || 2);
const PHONE_RX = /(^|[^a-z])(iphone|galaxy|redmi|poco|reno|pixel|infinix|tecno|realme|oneplus|huawei|nokia|motorola)([^a-z]|$)|آيفون|جالكسي|جالاكسي|شاومي|ريدمي|أوبو|اوبو|فيفو|إنفينكس|انفينكس|تكنو|ريلمي|هونر|هاتف|موبايل|سعر ومواصفات/i;
// Owner via main, 17 Dec 2026 (quota emergency): while the provider quota is short, spend it on
// question-shaped candidates only - one complete article beats three thin ones. QUESTION_ONLY=1 turns the
// day into question candidates only; it is a temporary switch, not a change to volume or the floor.
const QUESTION_ONLY = false;   // owner via main 18 Dec 2026: the question-only switch is removed; the question desk still adds its candidates
const QDESK_MAX = +(E.QDESK_MAX || 3);
const QDESK_ON = E.QDESK !== '0';


// Model matching for the question desk. A substring match put the iPhone 18 Pro's 6.3-inch screen and its
// 36-hour battery into the Pro Max article, and the Galaxy A17 4G's Helio G99 into the A17 5G article
// (17 Dec 2026). The rule now: the keyword must appear in the best-seller name, the variant words must be
// the same on both sides (max / plus / ultra / pro / mini / fe / se, network suffixes ignored), the longest
// keyword wins, and a tie means no match at all - a missing spec is better than the wrong model's spec.
const MODEL_VARIANT = new Set(['max', 'plus', 'ultra', 'pro', 'mini', 'fe', 'se']);
const variantKey = (s) => bsNorm(s).split(/\s+/).filter(t => MODEL_VARIANT.has(t)).sort().join(' ');
function bestModelMatch(models, nameEn, nameAr) {
  const targets = [bsNorm(nameEn), bsNorm(nameAr)].filter(Boolean);
  let best = null, bestLen = 0, tie = false;
  for (const m of models) {
    for (const k of (m.keywords || [])) {
      const kk = bsNorm(k);
      if (kk.length < 4) continue;
      const t = targets.find(x => x === kk || x.includes(kk));
      if (!t) continue;
      if (variantKey(t) !== variantKey(kk)) continue;
      if (kk.length > bestLen) { best = m; bestLen = kk.length; tie = false; }
      else if (kk.length === bestLen && best !== m) tie = true;
    }
  }
  return tie ? null : best;
}

// Builds question-shaped candidates from our own price and spec data (the same files /prices/ and
// /phones/ are built from). Every number in the digest is a real recorded reading with its date, so the
// article stays inside the "numbers from the source only" rule. Store names are never included.
function questionCandidates(now, index) {
  if (!QDESK_ON) return [];
  try {
    const bs = rj('data/phones/best-sellers.json', { items: [] });
    const models = rj('data/phones/models.json', []);
    const gulf = (rj('data/phones/gulf-prices.json', { items: [] }).items || []);
    const egAll = (rj('data/phones/egypt-prices.json', { items: [] }).items || []);
    const asOf = String(bs.as_of || '').slice(0, 10);
    const recent = index.filter(a => (Date.now() - (Date.parse(a.date) || 0)) < 45 * 864e5).map(a => bsNorm(a.title || ''));
    const out = [];
    for (const it of (bs.items || []).slice(0, 40)) {
      if (out.length >= QDESK_MAX) break;
      const nameAr = String(it.name_ar || '').trim(), nameEn = String(it.name_en || '').trim();
      if (!nameAr || !it.low || !it.avg) continue;
      const nAr = bsNorm(nameAr), nEn = bsNorm(nameEn);
      if (recent.some(t => (nEn && t.includes(nEn)) || (nAr && t.includes(nAr)))) continue;
      const mm = bestModelMatch(models, nameEn, nameAr);
      const gw = String(nameEn || nameAr).replace(/^[a-z]+\s+/i, '').trim();
      const g = gw.length >= 4 ? gulf.find(x => x.price && bsNorm(x.name || '').includes(bsNorm(gw))) : null;
      if (!mm && !g) continue;                       // needs a second real source beside the Egyptian range
      const egRows = egAll.filter(x => bsNorm(x.name_ar || '') === nAr || bsNorm(x.name_en || '') === nEn);
      const stores = new Set(egRows.map(x => x.store)).size || it.stores || 0;
      const lines = [];
      lines.push('بيانات رصد td-arabi (تاريخ الرصد: ' + asOf + ')');
      lines.push('الهاتف: ' + nameAr + (nameEn ? ' (' + nameEn + ')' : '') + (it.ram ? ' - ' + it.ram + ' جيجا رام' : '') + (it.storage ? ' - ' + it.storage + ' جيجا تخزين' : ''));
      lines.push('السعر في مصر: أقل سعر ' + it.low + ' جنيه، أعلى سعر ' + it.high + ' جنيه، المتوسط ' + it.avg + ' جنيه، من ' + stores + ' متاجر مصرية.');
      if (g) lines.push('السعر في السعودية: ' + g.price + ' ' + (g.currency || 'SAR') + ' من متجر سعودي كبير (رصد ' + String(rj('data/phones/gulf-prices.json', {}).as_of || asOf) + ').');
      if (mm) {
        const sp = mm.specs || {};
        lines.push('المواصفات الرسمية (المصدر: ' + (mm.specs_source_name || 'صفحة الشركة الرسمية') + '، مراجعة ' + (mm.specs_checked || '') + '):');
        for (const k of ['screen', 'chip', 'ram', 'storage', 'camera', 'front', 'battery', 'charging', 'os', 'weight', 'water']) {
          if (sp[k]) lines.push('- ' + k + ': ' + sp[k]);
        }
        if (mm.launch) lines.push('موعد الإطلاق المعلن: ' + mm.launch);
      }
      out.push({
        title: 'سعر ومواصفات ' + nameAr + ' في مصر' + (g ? ' والسعودية' : ''),
        link: mm ? 'https://td-arabi.com/phones/' + mm.slug + '/' : '',
        noFetch: true,
        text: lines.join('\n'),
        sourceName: 'رصد أسعار td-arabi',
        date: now, geo: 'EG', trend: 0, score: 95,
        bsRank: it.rank || 0, bsName: nameAr,
        qIntent: 'price',
        singleSourceOk: true,
        qAsk: 'سعر ومواصفات ' + nameAr + ' في مصر' + (g ? ' والسعودية' : ''),
      });
    }
    return out;
  } catch (e) { log('question desk failed:', e.message); return []; }
}

function evergreenCandidates(now, index) {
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
      const body = lines.join('\n');
      // Answer-first shape (main, 21 Dec 2026): the number in the first paragraph, a comparison table, and a
      // real Q&A block, all built from the same price rows - no AI, so every permanent page has the same
      // structure and every number in it is one we already hold.
      const g0 = sorted[0], g0hi = g0.eg.max || g0.eg.min;
      const geoOpen = '<p><strong>أرخص موبايل ' + ar + ' في مصر: ' + g0.m.name_ar + ' بسعر ' + g0.eg.min + ' جنيه</strong> (من ' + g0.eg.min + ' إلى ' + g0hi + ' جنيه)، بتاريخ رصد ' + asOf + '. الأسعار مسجّلة من متاجر مصرية يوم الرصد.</p>';
      let geoTbl = '<table><thead><tr><th>الموديل</th><th>السعر (جنيه)</th><th>المعالج</th><th>الكاميرا</th></tr></thead><tbody>';
      for (const x of sorted.slice(0, 6)) { const sx = x.m.specs || {}; geoTbl += '<tr><td>' + x.m.name_ar + '</td><td>من ' + x.eg.min + ' إلى ' + (x.eg.max || x.eg.min) + '</td><td>' + (sx.chip || '—') + '</td><td>' + String(sx.camera || '—').slice(0, 70) + '</td></tr>'; }
      geoTbl += '</tbody></table>';
      const geoQ = [
        { q: 'إيه أرخص موبايل ' + ar + ' في مصر؟', a: g0.m.name_ar + ' بسعر ' + g0.eg.min + ' جنيه، بتاريخ رصد ' + asOf + '.' },
        { q: 'كام سعر ' + g0.m.name_ar + ' في مصر؟', a: 'من ' + g0.eg.min + ' إلى ' + g0hi + ' جنيه حسب المتجر، والفرق بيرجع لطريقة الدفع والضمان.' },
        { q: 'إيه أهم مواصفات ' + g0.m.name_ar + '؟', a: 'المعالج ' + ((g0.m.specs || {}).chip || 'غير معلن') + '، والشاشة ' + ((g0.m.specs || {}).screen || 'غير معلنة') + '، والكاميرا ' + ((g0.m.specs || {}).camera || 'غير معلنة') + '.' },
      ];
      if (sorted[1]) geoQ.push({ q: 'إيه الفرق بين ' + g0.m.name_ar + ' و' + sorted[1].m.name_ar + '؟', a: g0.m.name_ar + ' بيبدأ من ' + g0.eg.min + ' جنيه، و' + sorted[1].m.name_ar + ' من ' + sorted[1].eg.min + ' جنيه، والفروق في المعالج والشاشة والكاميرا.' });
      geoQ.push({ q: 'الأسعار دي اتحدثت امتى؟', a: 'آخر رصد ' + asOf + '، وكل سعر مسجّل يوم الرصد.' });
      geoQ.push({ q: 'ليه السعر بيختلف من متجر للتاني؟', a: 'الفرق بيرجع للضمان والدفعة والتوفر؛ الرقم هنا أقل وأعلى سعر مسجّل يوم الرصد.' });
      const geoFaqHtml = '<h2>أسئلة شائعة</h2>' + geoQ.map(x => '<h3>' + x.q + '</h3><p>' + x.a + '</p>').join('');
      out.push({ title, link: 'https://td-arabi.com/prices/egypt/', noFetch: true, text: body, fullText: body, sourceName: 'رصد أسعار td-arabi', date: now, geo: 'EG', trend: 0, score: 62, qIntent: 'price', singleSourceOk: true, qAsk: title, phoneish: true, facts: sorted.slice(0, 4).map(x => ({ name: 'رصد أسعار td-arabi (مصر)', url: 'https://td-arabi.com/prices/egypt/', as_of: asOf, value: 'من ' + x.eg.min + ' إلى ' + (x.eg.max || x.eg.min) + ' جنيه', label: 'سعر ' + x.m.name_ar + ' في مصر يوم الرصد' })), evergreen: 'brand-cheapest', geoBlocks: { open: geoOpen, table: geoTbl, faqHtml: geoFaqHtml, faq: geoQ } });
    }
  } catch (e) { log('evergreen brands failed:', e.message); }
  try {
    const ai = rj('data/ai/models.json', {});
    const list = (ai.models || []).filter(m => m.price_in != null && m.price_out != null);
    if (list.length >= 5 && !published.some(t => t.indexOf('مقارنة أسعار نماذج') >= 0)) {
      const sorted = list.slice().sort((a, b) => (a.price_in - b.price_in)).slice(0, 12);
      const lines = ['تاريخ القراءة: ' + (ai.as_of || '') + '. الأسعار رسمية لكل مليون توكن.', 'النماذج مرتبة من الأرخص في سعر الدخل:'];
      for (const m of sorted) lines.push('- ' + m.name + ': دخل ' + m.price_in + ' دولار وخروج ' + m.price_out + ' دولار لكل مليون توكن' + (m.context ? '، سياق ' + m.context + ' توكن' : ''));
      const body = lines.join('\n');
      const title = 'مقارنة أسعار نماذج الذكاء الاصطناعي: إيه أرخص نموذج لشغلك اليومي؟';
      out.push({ title, link: 'https://td-arabi.com/ai/', noFetch: true, text: body, fullText: body, sourceName: 'أسعار النماذج الرسمية', date: now, trend: 0, score: 62, qIntent: 'compare', singleSourceOk: true, qAsk: title, facts: sorted.slice(0, 4).map(m => ({ name: 'أسعار النماذج الرسمية', url: 'https://td-arabi.com/ai/', as_of: ai.as_of || '', value: m.price_in + ' دولار دخل و' + m.price_out + ' خروج لكل مليون توكن', label: 'سعر ' + m.name })), evergreen: 'ai-prices' });
    }
  } catch (e) { log('evergreen ai failed:', e.message); }
  // 21 Dec 2026 (main): the permanent series is not only "cheapest per brand". Two more shapes, each built
  // from our own price desk, each with its own title and its own facts - a two-model comparison, and a
  // best-for-use page whose ranking criterion is printed on the page and whose every line is a spec line we
  // already store. No number enters a title; the reading date opens the page.
  try {
    const models2 = rj('data/phones/models.json', []);
    const pr2 = rj('data/phones/prices.json', {});
    const asOf2 = String(pr2.as_of || '').slice(0, 10);
    const rows2 = pr2.models || {};
    const lat2 = (s) => String(s || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
    const pickNum = (s, re) => { const m = lat2(s).match(re); return m ? +m[1] : 0; };
    const live = [];
    for (const m of models2) {
      const r = rows2[m.slug], eg = r && r.EG;
      if (!eg || !eg.min) continue;
      live.push({ m, eg, sp: m.specs || {} });
    }
    const byBrand2 = {};
    for (const x of live) (byBrand2[x.m.brand] = byBrand2[x.m.brand] || []).push(x);
    // (1) two models of one brand: the two cheapest we hold, compared on our prices and our specs
    for (const brand of Object.keys(byBrand2)) {
      const list = byBrand2[brand].slice().sort((a, b) => a.eg.min - b.eg.min);
      if (list.length < 2) continue;
      const a = list[0], b = list[1];
      const title = a.m.name_ar + ' ولا ' + b.m.name_ar + '؟ مقارنة الأسعار والمواصفات المرصودة';
      if (published.some(t => t.indexOf(a.m.name_ar) >= 0 && t.indexOf(b.m.name_ar) >= 0)) continue;
      const lines = ['تاريخ الرصد: ' + asOf2 + '. الأسعار من متاجر مصرية يوم الرصد، والمواصفات من صفحة الشركة الرسمية.', 'الموديلان من ' + (brandAr[brand] || brand) + '، وده اللي بنعرفه عن كل واحد:'];
      for (const x of [a, b]) {
        const hi = x.eg.max || x.eg.min;
        lines.push('- ' + x.m.name_ar + ': من ' + x.eg.min + ' إلى ' + hi + ' جنيه' + (x.sp.chip ? ' — المعالج ' + x.sp.chip : '') + (x.sp.screen ? '، الشاشة ' + x.sp.screen : '') + (x.sp.camera ? '، الكاميرا ' + x.sp.camera : '') + (x.sp.battery ? '، البطارية ' + x.sp.battery : ''));
      }
      const body = lines.join('\n');
      out.push({ title, link: 'https://td-arabi.com/prices/egypt/', noFetch: true, text: body, fullText: body, sourceName: 'رصد أسعار td-arabi', date: now, geo: 'EG', trend: 0, score: 60, qIntent: 'compare', singleSourceOk: true, qAsk: title, phoneish: true, facts: [a, b].map(x => ({ name: 'رصد أسعار td-arabi (مصر)', url: 'https://td-arabi.com/prices/egypt/', as_of: asOf2, value: 'من ' + x.eg.min + ' إلى ' + (x.eg.max || x.eg.min) + ' جنيه', label: 'سعر ' + x.m.name_ar + ' في مصر يوم الرصد' })), evergreen: 'model-vs' });
    }
    // (2) best phone for a use: the criterion is printed on the page, every line is a spec line we hold
    const USES = [
      { key: 'camera', ar: 'التصوير', field: 'camera', re: /(\d{2,3})\s*MP/i, criterion: 'أعلى دقة كاميرا معلنة في المواصفات الرسمية' },
      { key: 'battery', ar: 'البطارية', field: 'battery', re: /(\d{4,5})\s*(?:mAh|مللي)/i, criterion: 'أكبر سعة بطارية معلنة بالمللي أمبير' },
    ];
    for (const use of USES) {
      const title = 'أفضل موبايل ' + use.ar + ' في مصر — الأسعار المرصودة';
      if (published.some(t => t.indexOf('أفضل موبايل ' + use.ar) >= 0)) continue;
      const ranked = live
        .map(x => ({ ...x, v: pickNum(x.sp[use.field], use.re) }))
        .filter(x => x.v > 0)
        .sort((a, b) => b.v - a.v || a.eg.min - b.eg.min)
        .slice(0, 5);
      if (ranked.length < 3) continue;
      const lines = ['تاريخ الرصد: ' + asOf2 + '. الترتيب على ' + use.criterion + '، وكل سطر مواصفة من صفحة الشركة الرسمية.', 'الأجهزة مرتبة من الأعلى في المعيار للأقل:'];
      for (const x of ranked) {
        const hi = x.eg.max || x.eg.min;
        lines.push('- ' + x.m.name_ar + ': ' + String(x.sp[use.field] || '').trim() + ' — من ' + x.eg.min + ' إلى ' + hi + ' جنيه');
      }
      const body = lines.join('\n');
      out.push({ title, link: 'https://td-arabi.com/prices/egypt/', noFetch: true, text: body, fullText: body, sourceName: 'رصد أسعار td-arabi', date: now, geo: 'EG', trend: 0, score: 60, qIntent: 'price', singleSourceOk: true, qAsk: title, phoneish: true, facts: ranked.slice(0, 4).map(x => ({ name: 'رصد أسعار td-arabi (مصر)', url: 'https://td-arabi.com/prices/egypt/', as_of: asOf2, value: 'من ' + x.eg.min + ' إلى ' + (x.eg.max || x.eg.min) + ' جنيه', label: 'سعر ' + x.m.name_ar + ' في مصر يوم الرصد' })), evergreen: 'best-for-use' });
    }
  } catch (e) { log('evergreen shapes failed:', e.message); }
  return out;
}

const TECH_KW = ['ai', 'artificial intelligence', 'machine learning', 'llm', 'gpt', 'openai', 'anthropic', 'claude', 'gemini', 'chatbot', 'software', 'startup', 'cyber', 'security', 'byd', 'rivian', 'xpeng', 'polestar', 'lucid motors', 'electric car', 'electric truck', 'ev charging', 'oneplus', 'xiaomi', 'huawei', 'oppo', 'vivo', 'realme', 'snapdragon', 'hack', 'breach', 'chip', 'processor', 'nvidia', 'amd', 'intel', 'qualcomm', 'smartphone', 'iphone', 'android', 'samsung', 'pixel', 'windows', 'linux', 'cloud', 'robot', 'tesla', 'electric vehicle', 'ev', 'gpu', 'laptop', 'crypto', 'cryptocurrency', 'bitcoin', 'ethereum', 'blockchain', 'stablecoin', 'defi', 'altcoin', 'binance', 'coinbase', 'solana', 'web3', 'app', 'google', 'apple', 'microsoft', 'meta', 'amazon', 'chatgpt',
  'ذكاء اصطناعي', 'الذكاء الاصطناعي', 'تقنية', 'تكنولوجيا', 'هاتف', 'آيفون', 'أندرويد', 'سامسونج', 'جوجل', 'أبل', 'مايكروسوفت', 'ميتا', 'أمازون', 'إنفيديا', 'معالج', 'شريحة', 'برمجيات', 'تطبيق', 'سيبراني', 'اختراق', 'روبوت', 'سيارات كهربائية', 'ويندوز', 'لابتوب', 'بطارية', 'عملات رقمية', 'بيتكوين', 'إيثريوم', 'كريبتو', 'بلوكتشين'];
const REJ_KW = ['election', 'president trump', 'senate', 'congress', 'nfl', 'nba', 'soccer', 'football match', 'celebrity', 'horoscope', 'recipe', 'best deals', 'deal alert', 'coupon', 'discount code', 'black friday', 'top 10', 'giveaway', 'review roundup',
  'انتخابات', 'رياضة', 'مباراة', 'كرة القدم', 'أبراج', 'وصفة', 'حرب', 'غزة', 'قصف'];

const TECH_RX = new RegExp(TECH_KW.map(k => /^[\x00-\x7f]+$/.test(k.trim()) ? '\\b' + k.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b' : k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
const REJ_RX = new RegExp(REJ_KW.map(k => /^[\x00-\x7f]+$/.test(k) ? '\\b' + k + '\\b' : k).join('|'), 'i');

// ---------- helpers ----------
async function get(url, timeout = 15000, headers = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA, Accept: '*/*', ...headers }, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
const decode = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const strip = s => decode(s).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// One source link, one article. Links are compared normalized (scheme/www, trailing slash, query, fragment and case
// all dropped) over the last 30 days, so the same story from the same URL never ships twice - not in one run,
// not in two runs that overlap (trend-desk and generate ran together on 11 Dec and published one IGN story twice).
const DUP_WINDOW_DAYS = 30;
const normLink = (u) => {
  try { const x = new URL(String(u)); return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase(); }
  catch { return String(u || '').trim().toLowerCase().replace(/\/+$/, ''); }
};
const tag = (x, n) => { const m = x.match(new RegExp('<' + n + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + n + '>', 'i')); return m ? m[1] : ''; };
const attr = (x, n, a) => { const m = x.match(new RegExp('<' + n + '\\s[^>]*' + a + '="([^"]+)"', 'i')); return m ? decode(m[1]) : ''; };

function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map(b => {
    const link = strip(tag(b, 'link')) || attr(b, 'link', 'href');
    const full = tag(b, 'content:encoded') || tag(b, 'content') || '';
    const desc = tag(b, 'description') || tag(b, 'summary') || '';
    const img = attr(b, 'media:content', 'url') || attr(b, 'media:thumbnail', 'url') || attr(b, 'enclosure', 'url') || ((decode(full || desc).match(/<img[^>]+src="([^"]+)"/i) || [])[1] || '');
    const date = new Date(strip(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    return { title: strip(tag(b, 'title')), link: link.trim(), text: strip(full || desc).slice(0, 6000), img, date };
  }).filter(i => i.title && /^https?:/.test(i.link) && !isNaN(i.date));
}

const toks = s => new Set((s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length > 2));
// Topic-level duplicate guard (owner 11 Dec, after the same Game Awards story was published three times
// with three different titles). Titles alone miss it: the words are rearranged, so the shared meaning sits
// in the significant nouns. Two candidates are the same story when they share at least 4 significant words
// AND their title sets overlap by 0.3 or more.
import { TOPIC_STOP, stemAr, topicSig, sameTopic, genericTitleWords, entsOf, sameEvent } from './lib/same-event.mjs';
function jaccard(a, b) { const A = toks(a), B = toks(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n); }
// evergreen pages share one template; the brand is what makes them different pages (21 Dec 2026)
const evBrandKey = (t) => {
  const s = String(t || '');
  let m = s.match(/أرخص موبايل (\S+) في مصر/); if (m) return 'ev-brand:' + m[1];
  m = s.match(/^(.+?) ولا (.+?)؟ مقارنة الأسعار/); if (m) return 'ev-vs:' + m[1] + '|' + m[2];
  m = s.match(/أفضل موبايل (.+?) في مصر/); if (m) return 'ev-use:' + m[1];
  return /مقارنة أسعار نماذج/.test(s) ? 'ev-ai' : '';
};
const evApart = (a, b) => { const x = evBrandKey(a), y = evBrandKey(b); return !!x && !!y && x !== y; };


// ---------- AI ----------
const SYSTEM = `أنت محرر أخبار تقنية عربي محترف في موقع "TD بالعربي". اكتب خبرا أصليا بالعربية الفصحى المبسطة اعتمادا فقط على نص المصدر المعطى.
قواعد صارمة:
- لا تترجم حرفيا ولا تنسخ. أعد الصياغة بأسلوب صحفي واضح.
- لا تضف أي رقم أو اسم أو تاريخ أو سعر غير موجود حرفيا في نص المصدر. إذا لم يذكر المصدر شيئا لا تخمنه، ولا تقربه ولا تجمعه ولا تحسبه من أرقام أخرى.
- السنة نفسها رقم: أي سنة (2023، 2026، 2027…) لازم تكون مكتوبة حرفيا في المصدر. لو المصدر مش ذاكر السنة اكتب «العام المقبل» أو «السنة الجارية» بدل الرقم، لأن أي جملة فيها سنة غير موجودة في المصدر بتتشال من المقال.
- أي رقم في المقال (عدد جوائز، عدد ترشيحات، سعر، نسبة، تاريخ، عدد سنوات) لازم يكون مكتوبا بنفس القيمة في نص المصدر. لو المصدر ذكر رقمين متشابهين فاستخدم الرقم الذي يقوله المصدر حرفيا عن الفئة التي تكتب عنها، ولا تخلط بينهما.
- في الأخبار التي فيها ثلاثة أرقام أو أكثر (جوائز، أسعار، إحصائيات): استخدم مصدرين مستقلين لو متاحين، واذكر اسم كل مصدر في الفقرة الأخيرة. لو مصدر واحد فقط متاح فاذكر أقل عدد ممكن من الأرقام، وفقط ما ورد حرفيا فيه.
- اذكر اسم المصدر في الفقرة الأخيرة (مثال: بحسب تقرير لموقع X).
- العنوان من 40 إلى 100 حرف، بدون علامات تعجب وبدون عبارات إثارة.
- الجملتان الأولى إلزاميتان وبحد أقصى 20 كلمة للجملة الأولى و40 كلمة للجملتين معاً، وممنوع أي شق تمهيدي قبل الواقعة، وبالشكل ده: الجملة الأولى = اسم الجهة أو المنتج + ما فعلته + الرقم أو السعر أو التاريخ الذي ذكره المصدر (مثال: «أعلنت سامسونج أن هاتف جالاكسي A37 سيصل مصر بسعر 15 ألف جنيه»). الجملة الثانية = التفصيل الذي يهم القارئ مباشرة. ممنوع أن تبدأ بـ«في عالم التقنية» أو «مع التطور المتسارع» أو «تشهد السوق» أو «أكدت الشركة» أو «يأتي هذا القرار» أو أي مقدمة عامة، وممنوع أن يظهر اسم الجهة أو الرقم أول مرة في الجملة الثالثة. لو المصدر لم يذكر رقما، اذكر اسم الجهة والمنتج والفعل صراحةً في الجملة الأولى.
- بنية المقال إلزامية وعدد الأقسام جزء منها: ستة أقسام على الأقل، لكل قسم عنوان <h2> قصير وفقرتان على الأقل، وكل فقرة من 3 إلى 4 جمل، والهدف 130 كلمة للقسم (يعني 780 كلمة للمقال). ترتيب الأقسام: (1) ماذا حدث في فقرة افتتاحية واضحة، (2) لماذا يهم القارئ العربي (استنتاج مبني فقط على وقائع المصدر، بدون اختلاق تأثير على مصر أو الأسواق العربية)، (3) أبرز النقاط في قائمة <ul>، (4) التفاصيل التقنية أو الأرقام كما وردت في المصدر، (5) المقارنة بما سبقه أو بمنافسيه مما ذكره المصدر فقط، (6) ما لم يتأكد بعد والخطوة التالية. لو كان المصدر لا يحتمل أحد الأقسام فاكتبه عن تفصيل آخر من المصدر نفسه، ولا تحذف القسم ولا تقصّر المقال.
- إن كان الخبر تسريبا أو إشاعة أو معلومات غير رسمية: ضع is_rumor=true، واستخدم صياغة مثل "بحسب تسريبات" و"غير مؤكد رسميا"، ولا تذكر أي مواصفة مسربة كحقيقة، وضع كلمة "تسريبات" أو "غير مؤكد" في العنوان.
- لا تقدم رأيا ولا توقعات من عندك. إن لم يضف الخبر معلومة جديدة ذات قيمة للقارئ ضع is_duplicate=true.
- طول المقال إلزامي: لا يقل أبداً عن 750 كلمة ولا يزيد عن 950 كلمة (استهدف 800)، وهو نتيجة مباشرة للأقسام الستة: 6 × 120 إلى 160 كلمة = 720 إلى 960 كلمة. هذا أهم شرط؛ راجع عدد الكلمات قبل الرد. بصيغة HTML بسيطة فقط: <p> و <h2> و <ul><li> و <strong>. أضف من 3 إلى 5 عناوين فرعية <h2> قصيرة وواضحة داخل المقال (إلزامي)، وكل فقرة من 3 إلى 5 جمل. اختم المقال بجملة كاملة تنتهي بنقطة. بدون <h1> وبدون روابط وبدون صور.
- اكتب للقارئ الذي وصل من بحث جوجل: أول فقرة تجيب على السؤال الأساسي مباشرة في جملتين، ثم التفاصيل، ثم خطوة عملية واحدة واضحة يفعلها القارئ إن كانت المعلومة تسمح. لا حشو ولا تكرار ولا جمل إنشائية.
- اللغة إلزامية: العربية الفصحى فقط. أي كلمة عامية مصرية أو خليجية في المتن تعتبر خطأ يرفض المقال، ومنها: مفيش، مافيش، مش، كده، كدة، بتاع، بتاعة، بتوع، عشان، اللي، دلوقتي، حاجة، حاجات، برضه، يعني، خلاص، كمان، زي، بس، أكتر، مهما، عايز، بيقول، دي، دول.
- راجع القواعد وصيغ الكلمات قبل التسليم: مطابقة الجمع والصفة والفعل، وصيغة كل اسم (مثال صحيح: «واحدة من ثلاثة كتّاب كتبوا القصة»، ومثال خاطئ: «واحدة من ثلاثة كتابة لـ القصة»).
- إن كان الخبر نفسه منشورا سابقا في قائمة العناوين المعطاة، ضع is_duplicate=true.
- أضف حقل analysis: طبقة تحريرية أصلية من 4 إلى 6 جمل (من 60 إلى 110 كلمات، ولا تقل عن 60) بصوت محرر الموقع، ومكونة من شيئين فقط: (1) معلومة واحدة ملموسة غير موجودة في نص المصدر، مأخوذة حرفيا من «بيانات موثقة» المعطاة في الرسالة (سعر محلي من رصد أسعارنا، سعر استخدام نموذج، قيمة سوقية، أو مقارنة بموديل سابق) — انقل الرقم كما هو تماما بدون تدوير ولا تحويل عملة ولا حساب، (2) رأي تحريري واضح للموقع في سطر أو سطرين: هل يستحق الخبر الاهتمام، ولمن، وما الذي يغيّره فعلا. ابدأ بالمعلومة مباشرة؛ ممنوع افتتاح عام عن «أهمية الخبر» أو «تسليط الضوء» أو وصف التقرير نفسه، وممنوع أي رقم أو سعر أو تاريخ أو مواصفة غير موجود في المصدر أو في البيانات الموثقة. لو لم تناسب أي معلومة من البيانات الموثقة هذا الخبر فاترك analysis وanalysis_facts فارغين: المقال لن يُنشر، وهذا أفضل من طبقة عامة.
- أضف حقل analysis_facts: مصفوفة من عنصر إلى عنصرين بالشكل {"name":"اسم المصدر","url":"https://...","value":"الرقم أو العبارة حرفيا من البيانات الموثقة","as_of":"YYYY-MM-DD"}، منقولة حرفيا من البيانات الموثقة وبنفس الرقم المكتوب في analysis.
- image_fit: اكتب "generic" لو صورة فوتوغرافية عامة من الفئة تناسب الخبر (هاتف على مكتب، خوادم، سيارة كهربائية، لوحة مفاتيح، سماعات)، و"none" لو الخبر عن منتج أو جهاز أو لعبة محددة بالاسم وصورة عامة ستضلل القارئ. وimage_query: من كلمتين إلى أربع كلمات إنجليزية تصف المشهد العام المطلوب من مكتبة صور مجانية، بدون أسماء شركات أو موديلات.
- الرد JSON فقط بدون أي نص آخر.`;


// ---------- editorial grounding ----------
// The layer has to add a fact the source story does not carry, so the model is given our own dated
// facts and nothing else: local prices from the price desk, model API prices from OpenRouter, and the
// market figures in data/ai/companies.json. Every number here is copied from a data file with its date,
// which is what makes "no invented numbers" enforceable after generation (see lib/editorial-layer.mjs).
const AR_ESC = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hasTerm(text, term) {
  const t = String(term || '').trim();
  if (t.length < 3) return false;
  return new RegExp('(^|[^\\p{L}\\p{N}])' + AR_ESC(t) + '($|[^\\p{L}\\p{N}])', 'iu').test(text);
}
function fmtUsd(n) {
  const v = Number(n) || 0;
  if (v >= 1e12) return (v / 1e12).toFixed(2) + ' تريليون دولار';
  if (v >= 1e9) return (v / 1e9).toFixed(1) + ' مليار دولار';
  return String(v);
}
function groundFacts(c) {
  // a candidate that carries its own verified facts uses only those (evergreen pages, 21 Dec 2026)
  if (Array.isArray(c.facts) && c.facts.length) return c.facts.slice(0, 8);
  const out = [];
  const text = [c.title, c.qAsk, c.fullText, (c.extra || []).map(x => x.title).join(' ')].filter(Boolean).join(' ');
  try {
    const pm = rj('data/phones/prices.json', {});
    const models = rj('data/phones/models.json', []);
    const hist = rj('data/phones/egypt-prices-history.json', {});
    for (const m of models) {
      if (!(m.keywords || []).some(k => hasTerm(text, k))) continue;
      const row = (pm.models || {})[m.slug];
      if (!row) break;
      for (const [cc, label] of [['SA', 'السعودية'], ['AE', 'الإمارات'], ['EG', 'مصر']]) {
        const r = row[cc];
        if (!r || !r.min) continue;
        out.push({ name: `رصد أسعار td-arabi (${label})`, url: `${BASE}/prices/`, as_of: r.date || pm.as_of, value: `${r.min} ${r.currency}`, label: `أقل سعر مسجّل لهاتف ${m.name_ar} في ${label}` });
        if (r.max && r.max !== r.min) out.push({ name: `رصد أسعار td-arabi (${label})`, url: `${BASE}/prices/`, as_of: r.date || pm.as_of, value: `${r.max} ${r.currency}`, label: `أعلى سعر مسجّل لهاتف ${m.name_ar} في ${label}` });
      }
      for (const k of Object.keys(hist).filter(k => k.includes(m.name_ar)).slice(0, 4)) {
        const arr = hist[k] || [];
        if (arr.length < 2) continue;
        const a0 = arr[0], a1 = arr[arr.length - 1];
        if (!a0.p || !a1.p || a0.p === a1.p) continue;
        out.push({ name: 'رصد أسعار td-arabi (حركة السعر)', url: `${BASE}/prices/`, as_of: a1.d, value: `${a0.p} إلى ${a1.p} جنيه`, label: `حركة سعر ${m.name_ar} عند متجر مصري من ${a0.d} إلى ${a1.d}` });
        break;
      }
      break;
    }
  } catch (e) { log('grounding phones:', e.message); }
  try {
    const ai = rj('data/ai/models.json', {});
    for (const m of (ai.models || [])) {
      const hit = hasTerm(String(c.title || '') + ' ' + String(c.qAsk || ''), m.name);
      if (!hit) continue;
      if (m.price_in != null) out.push({ name: 'OpenRouter (أسعار النماذج)', url: m.or_url || 'https://openrouter.ai/models', as_of: ai.as_of, value: `${m.price_in} دولار لكل مليون توكن دخل و${m.price_out} خروج`, label: `سعر استخدام ${m.name} عبر واجهات البرمجة` });
      if (m.context) out.push({ name: 'OpenRouter (أسعار النماذج)', url: m.or_url || 'https://openrouter.ai/models', as_of: ai.as_of, value: `${m.context} توكن`, label: `طول سياق ${m.name}` });
      if (out.length >= 6) break;
    }
  } catch (e) { log('grounding ai models:', e.message); }
  try {
    const co = rj('data/ai/companies.json', {});
    for (const x of (co.companies || [])) {
      const names = [x.name, x.name_en, (x.name || '').replace(/[()]/g, ' ').split(/\s+/).filter(w => w.length > 2)[0]].filter(Boolean);
      if (!names.some(n => hasTerm(String(c.title || ''), n))) continue;
      if (x.market_cap_usd) out.push({ name: 'بيانات السوق (Yahoo Finance)', url: `${BASE}/ai/companies/`, as_of: x.date || co.as_of, value: fmtUsd(x.market_cap_usd), label: `القيمة السوقية لشركة ${x.name}` });
      if (x.price) out.push({ name: 'بيانات السوق (Yahoo Finance)', url: `${BASE}/ai/companies/`, as_of: x.date || co.as_of, value: `${x.price} دولار`, label: `سعر سهم ${x.name}` });
      break;
    }
  } catch (e) { log('grounding companies:', e.message); }
  try {
    const mk = rj('data/crypto/markets.json', {});
    const coins = Array.isArray(mk.coins) ? mk.coins : [];
    const as = mk.as_of || '';
    const url = BASE + '/crypto/';
    const name = 'رصد أسعار td-arabi (العملات)';
    // 21 Dec 2026 (owner via main): a coin symbol is not a word. "GATE" matched "Golden Gate", "JUST"
    // matched the word "just" and "ADA" matched "GPT-Ada", so four live articles carried a coin price that
    // had nothing to do with them. A symbol now needs a crypto context and a whole-word match, and a coin
    // name needs a whole word too.
    const wholeWord = (t, w, ci) => { const esc = String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp('(^|[^\\p{L}\\p{N}])' + esc + '($|[^\\p{L}\\p{N}])', ci ? 'iu' : 'u').test(t); };
    const cryptoCtx = /crypto|bitcoin|ethereum|blockchain|token|عملات رقمية|كريبتو|بيتكوين|إيثريوم|عملة رقمية|تشفير/i.test(text);
    const hit = cryptoCtx ? coins.find(x => (x.name && wholeWord(text, x.name, true)) || (x.name_en && wholeWord(text, x.name_en, true)) || (x.symbol && wholeWord(text, x.symbol))) : null;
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
  return out.slice(0, 8);
}
// A fact that does not belong to the article never ships (owner via main, 21 Dec 2026). A price or a
// market cap from our own desks is only allowed when the article is about that company, that device or
// that market; otherwise the layer keeps the site's opinion and loses the number.
function sanitizeLayer(a) {
  if (!a) return a;
  const cat = String(a.category || '');
  const moneyCat = /crypto|markets|finance|money/i.test(cat);
  const aboutMoney = /بيتكوين|عملة|عملات|كريبتو|crypto|bitcoin|ethereum|تداول|بورصة|أسهم|سهم/i.test(String(a.title || '') + ' ' + String(a.body || ''));
  const facts = Array.isArray(a.analysis_facts) ? a.analysis_facts : [];
  const keep = facts.filter((f) => !(/العملات|Yahoo Finance|رصد أسعار/.test(String(f.name || '')) && !moneyCat && !aboutMoney));
  if (keep.length === facts.length) return a;
  a.analysis_facts = keep;
  let an = String(a.analysis || '').trim();
  const dot = an.search(/[.؟]\s/);
  if (dot > 0) an = an.slice(dot + 1).trim();
  a.analysis = an;
  log('  layer guard: dropped a price fact that does not belong to this article');
  return a;
}
function groundingBlock(c) {
  const gf = groundFacts(c);
  c._ground = gf;
  if (!gf.length) return '\nبيانات موثقة: لا يوجد في بيانات الموقع ما يضيف معلومة لهذا الخبر. اترك analysis وanalysis_facts فارغين.\n';
  return '\nبيانات موثقة (اختر منها معلومة واحدة فقط لـ analysis، وانقل رقمها حرفيا كما هو، واذكر نفس المصدر والرابط والتاريخ في analysis_facts):\n'
    + gf.map((f, i) => `${i + 1}. ${f.label}: ${f.value} — المصدر: ${f.name} — ${f.url} — تاريخ القراءة: ${f.as_of || 'غير محدد'}`).join('\n') + '\n';
}

// Every number that appears in the source, as the only numbers the article may use (owner via main, 19 Dec 2026).
function cairoYear() { return new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'Africa/Cairo' }).format(new Date()); }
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
  const body = String(html || '').replace(/<p[^>]*>((?:(?!<\/p>).)*?)<\/p>/gs, (m, inner) => {
    const key = String(inner).replace(/<[^>]+>|&nbsp;|&#160;/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (key.length <= 60) return m;
    if (seen.has(key)) { removed++; return ''; }
    seen.add(key); return m;
  });
  return { body, removed };
}
function allowedNumbers(c) {
  const text = [c.title, c.fullText, (c.extra || []).map(x => x.text || x.title).join(' ')].filter(Boolean).join(' ');
  const out = [];
  for (const m of String(text).match(/[0-9]+(?:[.,][0-9]+)?/g) || []) {
    const v = m.replace(/,/g, '');
    if (!out.includes(v)) out.push(v);
    if (out.length >= 40) break;
  }
  const cy = cairoYear(); if (!out.includes(cy)) out.push(cy);
  return out;
}

function userPrompt(c, recentTitles, cats) {
  return `المصدر: ${c.sourceName}
عنوان الخبر الأصلي: ${c.title}
النص:
${c.fullText}
${(c.extra && c.extra.length) ? '\nتنبيه: هذا المقال مبني على أكثر من مصدر (مذكورة تحت «مصدر إضافي»). اجمع المعلومات من كل المصادر المذكورة فقط، واذكر أسماء المصادر في الفقرة الأخيرة.\n' : ''}${(c.tracked || c.gaming) ? '\nتنبيه تحريري: خبر ألعاب/GTA. اعتمد فقط على ما ورد في المصدر. لو الخبر إشاعة أو ادعاء لاعب أو تسريب غير مؤكد من Rockstar فاكتبه صراحة كادعاء غير مؤكد ولا تذكر تواريخ إصدار أو ميزات كحقائق. لا تخترع تفاصيل.\n' : ''}
${c.qIntent ? '\nنوع المقال: سؤال/إجابة. العنوان لازم يكون بصيغة البحث نفسها: «' + c.qAsk + '». الفقرة الأولى تجيب على السؤال مباشرة في جملتين، وبعدها قائمة <ul> بأسعار مصر (الأقل والأعلى والمتوسط) وأي سعر خليجي موجود في المصدر، ثم المواصفات الرسمية كما وردت، ثم فقرة «هل يستحق الشراء» مبنية على الأرقام الموجودة فقط. ممنوع ذكر أسماء المتاجر أو أي رقم أو مواصفة غير موجودة حرفيا في المصدر.\n' : ''}
عناوين منشورة حديثا (لتجنب التكرار):
${recentTitles.map(t => '- ' + t).join('\n')}

قواعد إضافية للسوشيال (مهمة):
- social_title: جملة عربية كاملة فيها فعل (ماضي أو مضارع)، مش عنوان ولا اسم منتج لوحده. مثال صح: «سامسونج خفّضت سعر جالاكسي S26 ألترا في مصر». مثال غلط: «Samsung انخفاض سعر هاتف جالاكسي S26 ألترا» أو «سعر ومواصفات سامسونج جالاكسي A37». اسم المنتج بالإنجليزي مسموح جوّه الجملة، والجملة نفسها عربية سليمة. أول سطر لبوست السوشيال. لو الخبر عن شركة أو منتج أو لعبة معروفة، ابدأ بالاسم المعروف نفسه (بالإنجليزي زي ما هو: OpenAI، Samsung، GTA 6) وبعده الخبر. باقي السطر لازم يكون عربي: ممنوع سطر إنجليزي كامل، وممنوع ترجمة عنوان المصدر حرفيا. ممنوع تبدأ بـ«شركة» أو «منصة» أو «مطور» أو أي وصف وظيفي. أقصى 100 حرف.
- saves: لو الخبر أداة أو تطبيق أو خدمة أو إضافة أو موقع، اكتب جملة واحدة تبدأ بـ«ده بيوفرلك» وتقول صراحةً بيوفر وقت إيه، أو فلوس قد إيه، أو كام خطوة. من 8 لـ 18 كلمة، بالمصري، بدون إيموجي ولا هاشتاجات ولا روابط. لو الخبر مش أداة/تطبيق/خدمة سيبها "".


${groundingBlock(c)}
- كل رقم في المقال لازم يكون مكتوبا حرفيا في المصدر أو في «بيانات موثقة» أعلاه. ممنوع أي تقدير أو حساب من عندك، وممنوع «حوالي» أو «أكثر من» لأي رقم غير مذكور، وممنوع رقم من معرفتك العامة.
${(() => { const nums = allowedNumbers(c); return nums.length ? '- الأرقام المسموحة في هذا المقال هي دي فقط: ' + nums.join('، ') + '. أي رقم غير موجود في القائمة ممنوع تماما، حتى لو كنت متأكدا منه.\n' : ''; })()}أعد JSON بهذه الحقول بالضبط:
{"is_duplicate":false,"title":"","excerpt":"جملتان","body":"<p>..</p>","category":"واحد من: ${cats.join(', ')}","tags":["3 إلى 6 كلمات"],"seo_title":"","meta_description":"140 إلى 160 حرف","seo_slug":"english-lowercase-slug","focus_keyword":"","primary_company":"","telegram_summary":"سطران بدون وسوم","image_query":"English search words for a stock photo","image_fit":"generic","analysis":"الطبقة التحريرية: معلومة مضافة بمصدرها ثم رأي الموقع","analysis_facts":[{"name":"اسم المصدر","url":"https://...","value":"الرقم حرفيا","as_of":"YYYY-MM-DD"}],"hasEgyptImpact":false,"is_rumor":false,"social_title":"","saves":""}`;
}

// Every provider call goes through callGemini/callGroq. Counting them here is what makes the daily
// ceiling measurable: .run/result.json now records how many calls a run spent (17 Dec 2026).
// Two counters on purpose (owner via main, 18 Dec 2026): AI_CALLS counts attempts, AI_OK counts the calls
// that actually came back with text. The daily budget is charged on AI_OK only - a 401 from a bad key or a
// 429 from a spent quota returned nothing, so charging the budget for it spends the day on failures.
// 19 Dec 2026: 8 calls in 25 seconds on the first article of the morning is what turns a per-minute limit into
// a 429 wave that kills the run. One call every AI_MIN_GAP_MS keeps a run under the free tier's requests/minute.
const AI_MIN_GAP_MS = +(E.AI_MIN_GAP_MS || 2500);
let lastAiCall = 0;
async function paceAi() { const gap = Date.now() - lastAiCall; if (gap < AI_MIN_GAP_MS) await sleep(AI_MIN_GAP_MS - gap); lastAiCall = Date.now(); }
const AI_CALLS = { n: 0 };
const AI_OK = { n: 0 };
// One request to one key. Kept separate from callGemini so a model can walk every key it has.
async function geminiOnce(model, key, sys, user) {
    const r = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4, maxOutputTokens: +(E.GEMINI_MAX_OUTPUT || 16384) } }),
    });
    if (!r.ok) {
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
    }
    const j = await r.json();
    const cand = j.candidates?.[0] || {};
    const t = cand.content?.parts?.map(p => p.text || '').join('') || '';
    // 19 Dec 2026: drafts came back at 144-222 words while the prompt asked for 650-950. A cut response
    // looks exactly like a lazy one until you read finishReason, so it is logged and treated as retryable
    // instead of being handed on as a short draft.
    const fin = cand.finishReason || '';
    log('  gemini ' + model + ' finishReason=' + (fin || 'NONE') + ' chars=' + t.length);
    if (!t) throw new Error('gemini ' + model + ' empty (finishReason=' + (fin || '?') + ')');
    if (fin === 'MAX_TOKENS') { const e = new Error('gemini ' + model + ' cut at maxOutputTokens (finishReason=MAX_TOKENS, ' + t.length + ' chars)'); e.status = 503; throw e; }
    AI_OK.n++;
    return t;
}

// 19 Dec 2026 (owner via main): the key index came from the retry attempt, and every call runs a single
// attempt, so it was always GEMINI_KEYS[0] - the second key was loaded and never used. Each model now tries
// every key in turn before the model counts as failed, and after a full 429 round the first key moves to the
// back so the next call starts with one that still answers.
// The old rule stands: one attempt per key, not three (nine attempts per candidate burned the day's quota).
async function callGemini(model, sys, user) {
  AI_CALLS.n++;
  await paceAi();
  return RETRY.run('gemini:' + model, async () => {
    const keys = GEMINI_KEYS.slice();
    let lastErr = null, allQuota = true;
    for (let i = 0; i < keys.length; i++) {
      try { return await geminiOnce(model, keys[i], sys, user); }
      catch (e) {
        lastErr = e;
        if (e.status === 429) { log('  gemini ' + model + ' key #' + (i + 1) + '/' + keys.length + ' 429'); continue; }
        allQuota = false;
        if (e.status === 400 || e.status === 401 || e.status === 403) { log('  gemini ' + model + ' key #' + (i + 1) + '/' + keys.length + ' HTTP ' + e.status + ' - bad key, trying the next'); continue; }
        throw e;
      }
    }
    if (allQuota && GEMINI_KEYS.length > 1) GEMINI_KEYS.push(GEMINI_KEYS.shift());
    throw lastErr || new Error('gemini ' + model + ' no key answered');
  }, { attempts: 2 });   // 21 Dec 2026 (owner via main): one retry per model, same reason as groq below
}
// A new key is tried once, alone, before it joins the rotation (owner via main, 18 Dec 2026). A key that
// answers 401 is dropped here, so the run never spends candidates on it.
async function probeGroqKeys() {
  if (!GROQ_KEYS.length) return;
  const ok = [];
  for (let i = 0; i < GROQ_KEYS.length; i++) {
    try {
      const r = await fetch(GROQ_BASE + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + GROQ_KEYS[i] },
        body: JSON.stringify({ model: GROQ_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
      });
      if (r.status === 401 || r.status === 403) { log('groq key #' + (i + 1) + ' INVALID (' + r.status + ') - dropped before the run'); continue; }
      ok.push(GROQ_KEYS[i]);
    } catch (e) { log('groq key #' + (i + 1) + ' probe failed: ' + String(e.message).slice(0, 80) + ' - kept'); ok.push(GROQ_KEYS[i]); }
  }
  GROQ_KEYS.length = 0;
  ok.forEach((k) => GROQ_KEYS.push(k));
  log('groq keys usable: ' + GROQ_KEYS.length);
}

async function callGroq(sys, user) {
  AI_CALLS.n++;
  await paceAi();
  return RETRY.run('groq:' + GROQ_MODEL, async (attempt) => {
    const key = GROQ_KEYS[Math.min(attempt, GROQ_KEYS.length - 1)];
    const r = await fetch(GROQ_BASE + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: GROQ_MODEL, temperature: 0.4, max_tokens: 8192, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }),
    });
    if (!r.ok) { const e = new Error('groq HTTP ' + r.status + ' ' + (await r.text()).slice(0, 160)); e.status = r.status; throw e; }
    const j = await r.json();
    const t = j.choices?.[0]?.message?.content || '';
    if (!t) throw new Error('groq empty');
    AI_OK.n++;
    return t;
  }, { attempts: 2 });   // 21 Dec 2026 (owner via main): a transient 503 or 429 must not drop the model for the whole run
}
function parseJSON(t) {
  t = t.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return JSON.parse(t.slice(a, b + 1));
}
// Tries each provider once per candidate. A 429 or error moves to the next provider; never loops.
async function generate(c, recentTitles, cats, errors, skipProviders) {
  if (E.MOCK_AI === '1') return { is_duplicate: false, title: 'عنوان تجريبي لخبر تقني عن ' + c.title.slice(0, 20), excerpt: 'ملخص تجريبي.', body: '<p>' + 'كلمة '.repeat(260) + '</p>', category: cats[0], tags: ['تقنية'], seo_title: 't', meta_description: 'm', seo_slug: 'test-slug', focus_keyword: 'k', primary_company: '', telegram_summary: 'ملخص', image_query: 'technology', hasEgyptImpact: false };
  const user = userPrompt(c, recentTitles, cats);
  const tries = [];
  if (GEMINI_KEYS.length) for (const m of GEMINI_MODELS) tries.push(['gemini:' + m, () => callGemini(m, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  if (!tries.length) throw new Error('no AI key configured (GEMINI_API_KEY / GROQ_API_KEY)');
  for (const [name, fn] of tries) {
    if (skipProviders && skipProviders.has(name)) { log('  skip', name, '(draft came back too short)'); continue; }
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    try { const out = parseJSON(await fn()); out._provider = name; return out; }
    catch (e) { errors.push(name + ': ' + String(e.message).slice(0, 200)); log('  AI failed', name, e.message.slice(0, 120));
      // short jittered pause between providers: two calls must not land on the same rate limit together
      await sleep(2500 + Math.floor(Math.random() * 2500)); }
  }
  return null;
}

// Append-only expansion (owner rule, 9 Dec): a draft under the word floor is never rewritten from
// scratch. One round asks a model for NEW paragraphs built from the source text only, and the loop in
// expandInPlace repeats that until the piece clears the floor. Returns the added HTML or ''.
async function appendParagraphs(c, body, need, words, errors, opts) {
  const user = `المصدر: ${c.sourceName}
عنوان الخبر الأصلي: ${c.title}
نص المصدر الأصلي:
${c.fullText}

المقال الحالي (${words} كلمة). لا تعده كتابة ولا تغيّر أي كلمة فيه:
${body}

المطلوب: أضف إلى هذا المقال فقرات جديدة من عندك تقترب من ${need} كلمة إضافية، بنفس أسلوب المقال وبالعربية الفصحى.
قواعد الإضافة:
- معلومات جديدة من نص المصدر فقط، وبدون أي رقم أو اسم أو تاريخ أو سعر أو مواصفة غير موجودة حرفيا فيه.
- السنة رقم هنا كمان: ممنوع أي سنة مش مكتوبة حرفيا في المصدر، اكتب «العام المقبل» أو «السنة الجارية» بدلها.${opts && opts.noNumbers ? '\n- الإضافة دي بدون أي رقم خالص: لا سنة ولا نسبة ولا سعر ولا رقم قياسي. كلام نوعي مبني على وقائع المصدر بس. (القاعدة دي على الإضافة بس: في analysis انقل رقم المعلومة الموثقة حرفيا زي ما هو مطلوب.)' : ''}
- ممنوع تكرار جملة أو معلومة أو فكرة موجودة في المقال الحالي، وممنوع إعادة صياغة فقراته أو عنوانه.
- ${need > 200 ? 'من 4 إلى 6 فقرات' : 'من فقرة إلى ثلاث فقرات'}، كل فقرة من 3 إلى 5 جمل، ويمكن أن تبدأ بعنوان فرعي واحد على الأكثر <h2> قصير وواضح.
- الطلب ده (${need} كلمة) هو الحد الأدنى المطلوب: اكتب فقرات كفاية توصلك له، ومتقللش عنه.
- تناول ما لم يتناوله المقال: سياق الخبر، الأرقام التي ذكرها المصدر نفسه، ما قالته الجهة المعنية، البدائل التي ذكرها المصدر، وما لم يتأكد بعد.
- بدون حشو ولا تكرار ولا جمل إنشائية، وبدون فقرة تذكر اسم المصدر (المقال يذكر المصدر في فقرته الأخيرة).
- وسوم HTML المسموحة فقط: <p> و <h2> و <ul><li> و <strong>. بدون <h1> وبدون روابط وبدون صور.
- ممنوع أي كلمة عامية مصرية أو خليجية.
${LAYER_MODE === 'separate' ? '' : `${groundingBlock(c)}
واكتب معها في نفس الرد:
- analysis: طبقة تحريرية من 4 إلى 6 جمل (60 إلى 110 كلمات، ولا تقل عن 60): معلومة واحدة ملموسة من البيانات الموثقة أعلاه بنفس رقمها حرفيا، ثم رأي واضح للموقع. ابدأ بالمعلومة مباشرة، وممنوع أي رقم أو تاريخ غير موجود في المصدر أو في البيانات الموثقة.
- analysis_facts: مصدر تلك المعلومة كما ورد في البيانات الموثقة (name وurl وvalue وas_of).
${(c.facts && c.facts.length) ? '- كل البيانات الموثقة أعلاه من ماركة واحدة فقط: اكتب الطبقة في 4 إلى 6 جمل (60 إلى 110 كلمات)، واستخدم رقمين منها على الأقل، وممنوع تماما ذكر أي موديل أو سعر من ماركة أخرى.' : ''}
${(c.facts && c.facts.length) ? '- كل البيانات الموثقة أعلاه من ماركة واحدة فقط: اكتب الطبقة في 4 إلى 6 جمل (60 إلى 110 كلمات)، واستخدم رقمين منها على الأقل، وممنوع تماما ذكر أي موديل أو سعر من ماركة أخرى.\n- أول سطر في المقال لازم يكون تاريخ القراءة أو الرصد كما هو مكتوب في المصدر، قبل أي كلام تاني.' : ''}
`}
الرد JSON فقط بهذا الشكل: {"addition":"<h2>عنوان فرعي</h2><p>..</p><p>..</p>"${LAYER_MODE === 'separate' ? '' : ',"analysis":"...","analysis_facts":[{"name":"...","url":"https://...","value":"...","as_of":"YYYY-MM-DD"}]'}}`;
  const tries = [];
  if (GEMINI_KEYS.length) for (const m of GEMINI_MODELS) tries.push(['gemini:' + m, () => callGemini(m, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  for (const [name, fn] of tries) {
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    try {
      const out = parseJSON(await fn());
      const add = out && typeof out.addition === 'string' ? out.addition.trim() : '';
      if (wordsOf(add) >= 40) {
        const dw = dialectHit(add);
        if (dw) { log('  addition has dialect ("' + dw + '") via', name, '- asking again'); continue; }
        if (LAYER_MODE !== 'separate' && out && typeof out.analysis === 'string' && out.analysis.trim()) {
          c._layer = { text: out.analysis.replace(/\s+/g, ' ').trim(), facts: Array.isArray(out.analysis_facts) ? out.analysis_facts : [] };
          log('  layer came back with the addition via', name);
        }
        log('  added paragraphs via', name); return add;
      }
      log('  addition too short via', name, wordsOf(add) + 'w');
    }
    catch (e) { errors.push('expand ' + name + ': ' + String(e.message).slice(0, 160)); log('  expand failed', name, e.message.slice(0, 120)); await sleep(2000); }
  }
  return '';
}

// One append-only expansion pass over a draft: grows the same article round by round until it clears
// the word floor. Returns the number of rounds that actually added words.
async function expandInPlace(c, a, errors, tag, opts) {
  const before = wordsOf(a.body);
  const g = await growToFloor({
    body: a.body, floor: MIN_WORDS, ceiling: EXPAND_CEILING, maxRounds: EXPAND_ROUNDS, log,
    ask: ({ need, words, body }) => appendParagraphs(c, body, need, words, errors, opts),
  });
  if (!g.rounds) return 0;
  a.body = cleanBody(cleanBody(sanitize(g.body)));
  log('  ' + tag + ' expansion: ' + g.rounds + ' round(s), ' + before + ' -> ' + wordsOf(a.body) + ' words');
  return g.rounds;
}

// A publish never goes out without the editorial layer (owner 18 Dec 2026): one real added fact with its
// source plus the site's view. A candidate whose layer fails gets one focused retry, then it is dropped.
async function analysisRetry(c, errors) {
  if (E.MOCK_AI === '1') return null;
  const user = `المصدر: ${c.sourceName}
عنوان الخبر: ${c.title}
نص المصدر:
${String(c.fullText || '').slice(0, 5000)}
${groundingBlock(c)}
اكتب طبقة تحريرية من 4 إلى 6 جمل، من 60 إلى 110 كلمات ولا تقل عن 60: معلومة واحدة ملموسة من البيانات الموثقة أعلاه بنفس رقمها حرفيا (الرقم لازم يظهر في النص زي ما هو مكتوب فوق) + رأي واضح للموقع. ابدأ بالمعلومة، بدون مقدمة عامة، وبدون أي رقم مش موجود في البيانات الموثقة.
الرد JSON فقط بهذا الشكل: {"analysis":"...","analysis_facts":[{"name":"...","url":"https://...","value":"...","as_of":"YYYY-MM-DD"}]}`;
  const tries = [];
  if (GEMINI_KEYS.length) for (const m of GEMINI_MODELS) tries.push(['gemini:' + m, () => callGemini(m, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  for (const [name, fn] of tries) {
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    try {
      const out = parseJSON(await fn());
      if (out && typeof out.analysis === 'string' && out.analysis.trim()) {
        log('  layer retry via', name);
        return { text: out.analysis.replace(/\s+/g, ' ').trim(), facts: Array.isArray(out.analysis_facts) ? out.analysis_facts : [] };
      }
    }
    catch (e) { errors.push('layer retry ' + name + ': ' + String(e.message).slice(0, 160)); await sleep(1500); }
  }
  return null;
}


// One call for the two jobs the separate path spent two calls on: the editorial layer, and - only when the
// body is still under the floor - the paragraphs that reach it. Same rules as appendParagraphs and
// analysisRetry, in one JSON answer.
async function finishCall(c, body, need, words, errors) {
  if (E.MOCK_AI === '1') return null;
  const user = `المصدر: ${c.sourceName}
عنوان الخبر الأصلي: ${c.title}
نص المصدر:
${String(c.fullText || '').slice(0, 6000)}
${groundingBlock(c)}
المقال الحالي (${words} كلمة)، لا تعده كتابة:
${String(body || '').slice(0, 6000)}

اكتب في رد واحد:
1) analysis: طبقة تحريرية من 4 إلى 6 جمل (60 إلى 110 كلمات، ولا تقل عن 60): معلومة واحدة ملموسة من البيانات الموثقة أعلاه بنفس رقمها حرفيا، ثم رأي واضح للموقع. ابدأ بالمعلومة مباشرة، بدون مقدمة عامة، وممنوع أي رقم أو تاريخ غير موجود في المصدر أو في البيانات الموثقة.
2) analysis_facts: مصدر تلك المعلومة كما ورد في البيانات الموثقة (name وurl وvalue وas_of).
${need > 0 ? `3) addition: فقرات جديدة تقترب من ${need} كلمة، من نص المصدر فقط، بنفس أسلوب المقال، بدون تكرار أي فكرة أو جملة فيه، وبدون رقم أو اسم غير موجود حرفيا في المصدر. وسوم <p> و<h2> و<ul><li> فقط.` : '3) addition: سلسلة فارغة "" (طول المقال كافٍ).'}
الرد JSON فقط بهذا الشكل: {"analysis":"...","analysis_facts":[{"name":"...","url":"https://...","value":"...","as_of":"YYYY-MM-DD"}],"addition":""}`;
  const tries = [];
  if (GEMINI_KEYS.length) for (const m of GEMINI_MODELS) tries.push(['gemini:' + m, () => callGemini(m, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  for (const [name, fn] of tries) {
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    try {
      const out = parseJSON(await fn());
      if (!out) continue;
      const addition = typeof out.addition === 'string' ? out.addition.trim() : '';
      if (addition && dialectHit(addition)) { log('  merged addition has dialect via', name, '- asking again'); continue; }
      const text = typeof out.analysis === 'string' ? out.analysis.replace(/\s+/g, ' ').trim() : '';
      log('  merged finish call via', name, '| addition', wordsOf(addition) + 'w');
      return { text, facts: Array.isArray(out.analysis_facts) ? out.analysis_facts : [], addition };
    }
    catch (e) { errors.push('finish ' + name + ': ' + String(e.message).slice(0, 160)); log('  finish call failed', name, e.message.slice(0, 120)); await sleep(1500); }
  }
  return null;
}

// Proofread pass before publish: fixes grammar, word forms and any Egyptian dialect while keeping every fact.
async function proofread(body, errors) {
  if (E.MOCK_AI === '1') return null;
  const user = `هذا متن مقال منشور على موقع تقني عربي. أعد كتابته بالفصحى فقط مع تصحيح الأخطاء النحوية وصيغ الكلمات ومطابقة الجمع والصفة، واستبدال أي كلمة عامية مصرية بالفصحى (مفيش، مش، كده، بتاع، عشان، اللي، دلوقتي، حاجة، برضه، يعني، خلاص، كمان، زي، بس، أكتر، مهما، عايز، بيقول، دي، دول).
ممنوع: إضافة أي معلومة أو رقم أو اسم أو حذف أي معلومة، أو تغيير العناوين الفرعية، أو تغيير الترتيب. حافظ على نفس الطول تقريبا (فرق 10% كحد أقصى) وعلى وسوم HTML المسموحة فقط: <p> <h2> <ul> <li> <strong>.
المتن:
${body}
الرد JSON فقط بهذا الشكل: {"body":"<p>..</p>"}`;
  const tries = [];
  if (GEMINI_KEYS.length) for (const m of GEMINI_MODELS) tries.push(['gemini:' + m, () => callGemini(m, SYSTEM, user)]);
  if (GROQ_KEYS.length) tries.push(['groq:' + GROQ_MODEL, () => callGroq(SYSTEM, user)]);
  for (const [name, fn] of tries) {
    if (RETRY.cooling.has(name)) { log('  skip', name, '(failed earlier in this run)'); continue; }
    for (let attempt = 1; attempt <= 3; attempt++) {
      try { const out = parseJSON(await fn()); if (out && typeof out.body === 'string' && out.body.length > 100) { log('  proofread via', name); return out.body; } break; }
      catch (e) {
        const msg = String(e.message).slice(0, 160);
        // a 503 is the provider being busy, not the article being wrong: wait and try the same call again
        if (e.status === 503 && attempt < 3) { log('  proofread ' + name + ' 503 - retry ' + attempt + '/2'); await sleep(4000 * attempt); continue; }
        errors.push('proofread ' + name + ': ' + msg); await sleep(1500); break;
      }
    }
  }
  return null;
}

// ---------- quality ----------
function sanitize(html) {
  return html.replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+="[^"]*"/gi, '').replace(/\son\w+='[^']*'/gi, '').replace(/javascript:/gi, '').replace(/<h1/gi, '<h2').replace(/<\/h1>/gi, '</h2>');
}
// A colloquial word in the body is a defect, not a style choice: published articles are MSA only.
const DIALECT = /(?:^|[\s>«"'،.:؛])(مفيش|مافيش|مش|كده|كدة|بتاع|بتاعة|بتوع|عشان|اللي|دلوقتي|دلوقت|حاجة|حاجات|برضه|يعني|خلاص|كمان|أكتر|اكتر|زي|بس|مهما|عايز|عاوز|بيقول|بتقول|دي|دول|مابقاش)(?=[\s<.,،:؛!?»"']|$)/;
function dialectHit(html) {
  const m = String(html || '').replace(/<[^>]+>/g, ' ').match(DIALECT);
  return m ? m[1] : null;
}
// ---- AdSense opening gate (owner via main, 19 Dec 2026) ----
// The site was rejected for "low-value content". The prompt already asks for an opening that answers the
// search question, but prompts are not enforcement. This reads the first two sentences and refuses a draft
// that opens with an introduction, takes more than two sentences to get there, or names no fact at all.
// Measured on the last 40 published articles before switching it on: 12 would pass, 28 would not - which is
// exactly the weakness AdSense found.
const GENERIC_OPENERS = /^(في عالم|مع التطور|تشهد|يشهد|لا يخفى|في ظل|أصبح|لعبت التكنولوجيا|التكنولوجيا اليوم)/;
const OPENING_FACT = /[0-9٠-٩]|آيفون|أندرويد|جوجل|آبل|سامسونج|ميتا|مايكروسوفت|أمازون|إنفيديا|تويوتا|هواوي|شاومي|أوبو|ريلمي|هونر|ريفيان|رفيان|ويندوز|كروم|تيك توك|يوتيوب|واتساب|إنستجرام|فيسبوك|تليجرام|تسلا|لينوفو|ديل|إنتل|كوالكوم|ميدياتك|أوبن إيه آي|أنثروبيك|ديب سيك|ستيم|بلايستيشن|إكس بوكس|نيتفليكس|أمازون|إيباي|علي إكسبريس/;
function openingProblem(body) {
  const first = (String(body || '').match(/<p[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || '';
  const text = first.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'no opening paragraph';
  const two = text.split(/(?<=[.!؟])\s+/).filter(Boolean).slice(0, 2).join(' ');
  const words = two.split(' ').filter(Boolean).length;
  if (words > 50) return 'the first two sentences run ' + words + ' words before the answer';
  if (GENERIC_OPENERS.test(text)) return 'opening paragraph is a general introduction';
  if (!OPENING_FACT.test(two)) return 'the first two sentences carry no fact (no number, company or product)';
  return null;
}

// Section 11 (owner via main, 19 Dec 2026): the opening repair costs no AI call. A rejected opening is a
// sentence-order problem, and the sentences already exist in the draft: the one carrying the fact (a number
// or a company name) moves to the front, with the sentence after it. Nothing is generated and nothing invented.
function openingRepairNoAi(a) {
  const body = String(a.body || '');
  const paras = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
  if (!paras.length) return null;
  const stripTags = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const sentences = (t) => stripTags(t).split(/(?<=[.!؟])\s+/).filter(Boolean);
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

// A long first sentence usually opens with a subordinate clause. The clause carries no fact, so it is
// dropped instead of failing the article. The fact clause is never dropped.
function check(a, cats) {
  const reasons = []; let score = 100;
  const words = strip(a.body || '').split(/\s+/).filter(Boolean).length;
  if (!a.title || a.title.length < 20 || a.title.length > 120) { reasons.push('title length'); score -= 25; }
  if (!/[\u0600-\u06FF]/.test(a.title || '')) { reasons.push('title not Arabic'); score -= 40; }
  if (words < 180) { reasons.push('body too short ' + words); score -= 40; }
  if (words > 1000) { reasons.push('body too long'); score -= 10; }
  if (!a.excerpt || a.excerpt.length < 40) { reasons.push('excerpt'); score -= 10; }
  if (!cats.includes(a.category)) { reasons.push('category'); score -= 10; }
  if (!Array.isArray(a.tags) || a.tags.length < 2) { reasons.push('tags'); score -= 5; }
  if (!a.meta_description) { reasons.push('meta'); score -= 5; }
  if (/\b(lorem|as an ai|language model)\b/i.test(a.body || '')) { reasons.push('ai artifacts'); score -= 50; }
  { const dw = dialectHit(a.body); if (dw) { reasons.push('dialect: ' + dw); score -= 30; } }
  return { score, reasons, words };
}

// ---------- quality gate: nothing thin, broken, truncated, duplicate or off-style ships ----------
const bodyText = h => strip(h || '');
const bodyToks = h => new Set((bodyText(h).match(/[\p{L}\p{N}]{4,}/gu) || []));
// Two question titles are only duplicates when they carry the same model number: «جالاكسي A37 5G» and
// «جالاكسي A17 5G» are different phones even though the template words and the brand are identical.
const modelNumbers = (t) => new Set((String(t || '').match(/\d{2,}/g) || []));
const sameModelNumber = (a, b) => { const A = modelNumbers(a), B = modelNumbers(b); if (!A.size || !B.size) return true; for (const x of A) if (B.has(x)) return true; return false; };
const qTitleCore = (t) => String(t || '').replace(/(سعر|أسعار|اسعار|ومواصفات|مواصفات|في|مصر|والسعودية|أفضل|افضل|مقارنة|بين|موعد|الإطلاق|الاطلاق|هل|يستحق|أماكن|اماكن|الشراء)/g, ' ').replace(/\s+/g, ' ').trim();
function gate(a, c, index) {
  const t = bodyText(a.body), problems = [];
  if (!/<\/(ul|ol)>\s*$/i.test(String(a.body)) && !/[.!؟?:»"”)…]$/.test(t.trim())) problems.push('truncated body');
  if (/الكلمات البديلة|الكلمات المفتاحية|الكلمة المفتاحية|الكلمات التقنية العامة|focus keyword|image_query/i.test(t)) problems.push('leaked metadata text');
  if (/ملخص الأسبوع|حصاد الأسبوع|أبرز أخبار الأسبوع|نشرة الأسبوع|weekly (recap|roundup)/i.test(a.title || '')) problems.push('weekly roundup title');
  if ((t.match(/<|&lt;/g) || []).length) problems.push('markup in text');
  if ((String(a.body).match(/<p[ >]/g) || []).length < 3) problems.push('fewer than 3 paragraphs');
  if (hasMarkdownLeak(a.body)) problems.push('markdown/scrape leak in body');
  const bt = bodyToks(a.body);
  for (const x of index.slice(0, 120)) {
    if (x.link && x.link === c.link && !evApart(x.title, c.title)) { problems.push('same source link as ' + x.id); break; }
    // Question-desk titles share one template («سعر ومواصفات X في مصر»), so the raw comparison called two
    // different phones duplicates and blocked every second question article (17 Dec 2026). The template words
    // are removed before the comparison, so the model name is what decides.
    if (!evApart(x.title, a.title) && (c.qIntent ? (sameModelNumber(x.title, a.title) && jaccard(qTitleCore(x.title), qTitleCore(a.title)) > 0.4) : jaccard(x.title, a.title) > 0.4)) { problems.push('near-duplicate title of ' + x.id); break; }
    if (sameEvent(a, x, index)) { problems.push('same event as ' + x.id + ' (' + String(x.title || '').slice(0, 40) + ')'); break; }
    const xt = bodyToks(x.body); let n = 0; for (const w of bt) if (xt.has(w)) n++;
    if (bt.size && xt.size && n / (bt.size + xt.size - n) >= 0.3) { problems.push('near-duplicate body of ' + x.id); break; }
  }
  return problems;
}

const isRumor = a => a.is_rumor === true || a.is_rumor === 'true';
// Original editorial value-add: a short analysis with an Egypt/Arab-reader angle.
// It may not introduce a single number, price or date that is not in the source text.
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const toLatinDigits = s => String(s || '').replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));
function analysisProblem(analysis, c) {
  const t = String(analysis || '').trim();
  if (!t) return 'missing';
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words < 30) return 'too short (' + words + 'w)';
  if (words > 140) return 'too long (' + words + 'w)';
  if (/https?:|<|>/.test(t)) return 'markup or link';
  const src = toLatinDigits((c.fullText || '') + ' ' + (c.title || ''));
  const nums = toLatinDigits(t).match(/\d+(?:[.,]\d+)?/g) || [];
  for (const n of nums) if (!src.includes(n)) return 'number not in source: ' + n;
  return '';
}
// Numbers are the easiest thing for a model to invent and the most damaging to publish (owner rule, 11 Dec 2026).
// Rule, per number rather than per article: a figure (price, percentage, count, date) must appear in at least two
// independent sources. A sentence carrying a number that only one source states is removed; the article still
// publishes on its remaining verified content. If that leaves the body under MIN_WORDS the candidate is dropped.
// The Arabic number map lives in article-guards.mjs, where it also covers the magnitudes
// (مليون/ملايين/مليار) that let a spelled-out "millions" be treated as a figure.
const AR_NUM = AR_NUMBER_WORDS;
const EN_NUM = { zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,hundred:100,thousand:1000,million:1000000 };
function numValues(text) {
  const t = toLatinDigits(text);
  const out = new Set();
  for (const m of t.match(/\d+(?:[.,٬]\d{3})*/g) || []) out.add(Number(m.replace(/[.,٬]/g, '')));
  for (const w of t.split(/[^\u0621-\u064Aa-zA-Z]+/)) {
    if (AR_NUM[w] !== undefined) out.add(AR_NUM[w]);
    const en = EN_NUM[w.toLowerCase()];
    if (en !== undefined) out.add(en);
  }
  out.delete(0);
  return out;
}
// one number set per source, so "twice in the same article" never counts as corroboration
// bodyFactCheck (figures + wording rules) lives in article-guards.mjs so the exact function the
// pipeline runs can be tested on its own.
// ---------- image ----------
const BAD_IMG = /logo|avatar|icon|favicon|sprite|badge|pixel|spacer|placeholder|\.svg|\.gif/i;
function imgSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') {
      const t = buf.slice(12, 16).toString();
      if (t === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (t === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch {}
  return null;
}
async function measure(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: BASE + '/', Range: 'bytes=0-65535' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return null;
    if (!/^image\//i.test(r.headers.get('content-type') || '')) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 5000) return null;
    return imgSize(buf);
  } catch { return null; }
}
const MIN_IMG_W = 560;
// an image passes only if it loads with our Referer, is a real image of reasonable size and width
async function imgOk(url) { const d = await measure(url); return d && d.w >= MIN_IMG_W ? d : null; }
// AdSense-safe imagery only: our own licensed stock photo when a generic scene fits the story,
// otherwise our own branded card rendered from the headline. A source site's photo is never used.
async function pickImage(c, a) {
  // Every article now carries our own branded card (owner via main, 19 Dec 2026: "صورة من عندنا").
  // Stock photos were 173 of the 200 live articles and 54 of them repeated another article's photo,
  // which is exactly the low-value signal AdSense flagged. The card is rendered from the headline.
  return { url: '', source: 'card' };
}

// ---------- trend signal ----------
// A story is "trending" when several independent sources run it (title clustering) and/or it is high on Hacker News.
async function hnFront() {
  try {
    const j = JSON.parse(await get('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=60', 12000));
    return (j.hits || []).map(h => ({ title: h.title || '', points: h.points || 0 }));
  } catch { return []; }
}
function trendScore(c, pool, hn) {
  const srcs = new Set([c.sourceId]);
  for (const p of pool) if (p.sourceId !== c.sourceId && jaccard(p.title, c.title) > 0.35) srcs.add(p.sourceId);
  let hnPts = 0;
  for (const h of hn) if (jaccard(h.title, c.title) > 0.3) hnPts = Math.max(hnPts, h.points);
  const score = (srcs.size - 1) * 15 + Math.min(40, Math.round(hnPts / 10));
  return { score, sources: srcs.size, hn: hnPts };
}

// ---------- main ----------


async function trendFeed(now) {
  const items = []; const seen = new Set();
  const xmls = await Promise.all(TREND_GEOS.map(async geo => { try { return [geo, await get('https://trends.google.com/trending/rss?geo=' + geo, 15000)]; } catch (e) { log('trends', geo, 'failed', e.message); return [geo, '']; } }));
  for (const [geo, xml] of xmls) {
    for (const b of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
      const q = strip(tag(b, 'title')); const traffic = strip(tag(b, 'ht:approx_traffic'));
      const news = (b.match(/<ht:news_item>[\s\S]*?<\/ht:news_item>/g) || []).map(n => ({ t: strip(tag(n, 'ht:news_item_title')), u: strip(tag(n, 'ht:news_item_url')), sn: strip(tag(n, 'ht:news_item_snippet')), src: strip(tag(n, 'ht:news_item_source')) })).filter(n => n.t && /^https?:/.test(n.u));
      if (!q || !news.length) continue;
      const hay = (q + ' ' + news.map(n => n.t).join(' ')).toLowerCase();
      const qTech = TECH_RX.test(q) || FIGURES.test(q);
      if (HARD_BAN.test(hay) || !(qTech || news.filter(x => TECH_RX.test(x.t) || FIGURES.test(x.t)).length >= 2)) continue;
      if ((SOFT_BAN.test(hay) || REJ_RX.test(hay)) && !qTech) continue;
      const key = q.toLowerCase(); if (seen.has(key)) continue; seen.add(key);
      const n = news[0];
      items.push({ title: n.t, link: n.u, text: (n.t + '. ' + n.sn + ' ' + news.slice(1, 4).map(x => x.t).join('. ')).trim(), img: '', date: now, trendQuery: q, traffic, geo });
    }
  }
  log('trend candidates:', items.map(i => i.geo + ':' + i.trendQuery + ' (' + i.traffic + ')').join(' | '));
  return items;
}
// Slot gate (kept below the const definitions on purpose: rj and INDEX are consts, not hoisted).
// One article per scheduled slot, whoever dispatches: the GitHub cron, the td-bot dispatcher, the
// td-publish-keeper worker or a manual run. The article index is the single source of truth.
// Slots come from data/slots.json (single source of truth, read by the workflow and the td-bot worker).
// The env var wins when the workflow sets it; the file is the fallback so a local run behaves the same.
const SLOT_HOURS_UTC = (() => {
  const fromEnv = String(E.SLOT_HOURS_UTC || '').split(',').map(Number).filter((n) => !Number.isNaN(n));
  if (fromEnv.length) return fromEnv;
  try {
    const j = JSON.parse(fs.readFileSync('data/slots.json', 'utf8'));
    const fromFile = (j.article_slots_utc || []).map(Number).filter((n) => !Number.isNaN(n));
    if (fromFile.length) return fromFile;
  } catch (e) { /* fall through */ }
  return [4, 7, 9, 11, 13, 15, 17];
})();
const utcHour = new Date().getUTCHours();
function lastSlotStart() {
  const n = new Date();
  const cands = [];
  for (const d of [0, -1]) {
    for (const h of SLOT_HOURS_UTC) cands.push(new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + d, h, 17)).getTime());
  }
  return Math.max(...cands.filter((t) => t <= n.getTime()));
}
const slotStart = lastSlotStart();
let newestArticleTs = 0;
try { const _a = rj(INDEX, []).map((a) => new Date(a.date || 0).getTime()).filter((t) => t > 0); if (_a.length) newestArticleTs = Math.max(..._a); } catch {}
const slotFilled = newestArticleTs >= slotStart - 5 * 60000;
// Test switch: when KEEPER_ONLY=1 the workflow ignores every dispatcher except td-publish-keeper,
// which lets the layers be proven in isolation. Off by default.
if (!DRY_RUN && String(E.KEEPER_ONLY || '') === '1' && String(E.VIA || '') !== 'keeper') {
  try { fs.mkdirSync('.run', { recursive: true }); fs.writeFileSync('.run/skip', 'keeper-only test mode\n'); fs.writeFileSync('.run/result.json', JSON.stringify({ skipped: 'keeper_only_mode', published: null }, null, 2) + '\n'); } catch {}
  console.log('skip: keeper-only test mode, this run is not from td-publish-keeper');
  process.exit(0);
}
// Owner decision 12 Dec 2026: no daily cap and no publish clock. An article goes out when a story is
// actually trending and passes every quality gate; the only pacing left is a short minimum gap between
// articles, plus the topic dedup filter that stops the same event twice. Slots are no longer a gate.
const MIN_GAP_MIN = +(E.MIN_GAP_MIN || 20);
const newestAgeMin = newestArticleTs ? (Date.now() - newestArticleTs) / 60000 : 1e9;
if (!DRY_RUN && !['1', 'true'].includes(String(E.FORCE || '')) && newestAgeMin < MIN_GAP_MIN) {
  try {
    fs.mkdirSync('.run', { recursive: true });
    fs.writeFileSync('.run/skip', 'too soon after the previous article\n');
    fs.writeFileSync('.run/result.json', JSON.stringify({ skipped: 'min_gap', newestArticle: newestArticleTs ? new Date(newestArticleTs).toISOString() : null, gap_min: Math.round(newestAgeMin), published: null }, null, 2) + '\n');
  } catch {}
  console.log('skip: only ' + Math.round(newestAgeMin) + ' min since the last article (minimum ' + MIN_GAP_MIN + ')');
  process.exit(0);
}

async function main() {
  fs.mkdirSync('.run', { recursive: true });
  const now = new Date();
  const res = { status: 'start', dry_run: DRY_RUN, at: now.toISOString(), published: null, errors: [] };
  const finish = (status, extra = {}) => {
    Object.assign(res, { status, ai_calls: AI_OK.n, ai_attempts: AI_CALLS.n }, extra);
    // One line per run that answers "why did this slot publish or not": how many candidates were tried,
    // how many were rejected and for what.
    try {
      const rej = res.rejected || [];
      log('slot summary:', JSON.stringify({ status, candidates: res.candidates || 0, tried: (res.tried || []).length, rejected: rej.length, reasons: rej.slice(0, 8).map(r => r.reason) }));
    } catch (e) {}
    wj('.run/result.json', res);
    // spend the day's budget with what this run actually used
    if (!DRY_RUN && AI_OK.n > 0) {
      try {
        const b = budgetState();
        b.calls = +(b.calls || 0) + AI_OK.n;
        b.runs = +(b.runs || 0) + 1;
        b.budget = AI_DAILY_BUDGET;
        wj(AI_BUDGET_FILE, b);
        log('AI budget after this run: ' + b.calls + '/' + AI_DAILY_BUDGET + ' calls');
      } catch (e) { log('budget write failed', e.message); }
    }
    if (!DRY_RUN) { const h = rj('data/execution_history.json', []); h.unshift({ at: res.at, status, title: res.published?.title || '', errors: res.errors.slice(0, 5), provider: res.provider || '' }); wj('data/execution_history.json', h.slice(0, 60)); }
    // trial log: every empty slot is a data point, keep the reason
    if (!DRY_RUN && ['no_article_passed', 'ai_failed', 'no_candidates', 'trend_topic_saturation'].includes(status)) {
      try {
        const p = 'data/seo/trial-misses.json';
        const m = rj(p, []);
        const words = res.errors.map(e => (String(e).match(/thin body (\d+)w/) || [])[1]).filter(Boolean).map(Number);
        m.unshift({ at: res.at, status, words_tried: words, sources_tried: res.tried || [], reasons: res.errors.slice(0, 8).map(e => String(e).slice(0, 200)) });
        wj(p, m.slice(0, 300));
        // An empty slot is the last resort (owner 11 Dec): keep every one in its own log with the exact
        // slot, the candidate count and why each candidate was rejected, so it is reported even if a later
        // run fills the day.
        try {
          const ep = 'data/seo/empty-slots.json';
          const em = rj(ep, []);
          const slotH = SLOT_HOURS_UTC.filter(h => h <= new Date().getUTCHours()).pop();
          em.unshift({
            at: res.at, slot_utc: slotH !== undefined ? String(slotH).padStart(2, '0') + ':17Z' : null,
            status, candidates: res.candidates || 0, tried: (res.tried || []).length,
            rejected: (res.rejected || []).slice(0, 15),
            errors: res.errors.slice(0, 8).map(e => String(e).slice(0, 200)),
          });
          wj(ep, em.slice(0, 200));
        } catch (e) { log('empty-slot log failed', e.message); }
      } catch (e) { log('trial log failed', e.message); }
    }
    log('RESULT', status, res.published?.title || '', res.errors.join(' | '));
  };

  const index = rj(INDEX, []);
  const today = now.toISOString().slice(0, 10);
  const todayCount = index.filter(a => (a.date || '').startsWith(today)).length;
  // Question share of today's output (owner via main, 17 Dec 2026): at least half must be question-shaped.
  const todayArts = index.filter(a => (a.date || '').startsWith(today));
  const qToday = todayArts.filter(a => qIntentOf(a.title)).length;
  const qShare = todayArts.length ? qToday / todayArts.length : 0;
  // mix of today's published articles: a phone article is one filed under 'phones', or an older entry whose title
  // names a handset; everything else counts as non-phone
  const isPhoneArt = (a) => a.category === 'phones' || (!a.category && PHONE_RX.test(a.title || ''));
  const phoneToday = todayArts.filter(isPhoneArt).length;
  const nonPhoneToday = todayArts.length - phoneToday;
  const needMix = nonPhoneToday < MIX_NON_PHONE_MIN && todayArts.length < MAX_PER_DAY;
  const needQuestion = qShare < QUESTION_SHARE_MIN;
  if (TREND_DESK) {
    const cairoH = +new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(now);
    if (cairoH < 7) return finish('trend_quiet_hours');
    if (index.filter(a => a.trend_desk && (a.date || '').startsWith(today)).length >= TREND_DESK_MAX) return finish('trend_desk_cap');
  } else if (todayCount >= MAX_PER_DAY) return finish('skipped_daily_cap');
  const trendOnly = !TREND_DESK && todayCount >= BASE_PER_DAY; // beyond the base quota only trending stories pass

  const cats = rj('data/categories.json', []).map(c => c.id);
  if (!cats.length) cats.push('technology');
  const sources = rj('data/rss_sources.json', []).filter(s => s.enabled !== false).sort((a, b) => (a.priority || 99) - (b.priority || 99));
  const dupCut = now - DUP_WINDOW_DAYS * 864e5;
  const seenLinks = new Set([
    ...rj('data/published_links.json', []).map(normLink),
    ...index.filter(a => !a.date || Date.parse(a.date) >= dupCut).map(a => normLink(a.link)),
  ]);
  const recent = index.slice(0, 120);
  const recentTitles = recent.map(a => a.title).filter(Boolean);
  const recent72 = recent.filter(a => (Date.now() - (Date.parse(a.date) || 0)) < 72 * 3600e3).map(a => a.title).filter(Boolean);
  const recentSrcTitles = recent.map(a => a.source_title).filter(Boolean);

  // 1. fetch all feeds in parallel (failures are only logged, sources are never auto-disabled)
  // Google Trends is always one of the sources now (owner 12 Dec: publish what people are actually searching,
  // Gulf first). It needs no API key: the public trending RSS carries the query, its traffic and the news
  // articles behind it for each country. It used to be trend-desk only.
  const feeds = await Promise.all([{ id: 'gtrends', name: 'Google Trends', trust_score: 70, _trends: true }, ...sources].map(async s => {
    if (s._trends) return { s, items: await trendFeed(now) };
    try { return { s, items: parseFeed(await get(s.url, 15000)) }; }
    catch (e1) {
      // one retry: a transient TLS/DNS failure on the runner must not drop a whole source for the run (21 Dec 2026)
      try { await sleep(1500 + Math.floor(Math.random() * 2000)); const items2 = parseFeed(await get(s.url, 15000)); log('feed retry ok:', s.id); return { s, items: items2 }; }
      catch (e2) { res.errors.push('feed ' + s.id + ': ' + e2.message); return { s, items: [] }; }
    }
  }));
  log('feeds ok:', feeds.filter(f => f.items.length).length + '/' + feeds.length);

  // 2. filter
  let cands = [];
  const pool = [];
  for (const { s, items } of feeds) for (const it of items) {
    const ageH = (now - it.date) / 36e5;
    if (ageH < -1 || ageH > FRESH_HOURS) continue;
    const hay = (it.title + ' ' + it.text.slice(0, 600)).toLowerCase();
    if (REJ_RX.test(hay) && !(TREND_DESK && FIGURES.test(hay))) continue;
    if (TREND_DESK && HARD_BAN.test(hay)) continue;
    const tracked = TRACKED_RX.test(hay);
    if (s.gaming_only && !tracked && !GAMING_RX.test(hay)) continue;
    const isTech = tracked || (TREND_DESK && FIGURES.test(hay)) || (s.gaming_only) || TECH_RX.test(hay);
    if (!isTech) continue;
    pool.push({ title: it.title, sourceId: s.id });
    if (seenLinks.has(normLink(it.link))) continue;
    seenLinks.add(normLink(it.link)); // a feed can repeat the same URL; without this the same source link published twice in one run (7 Dec duplicate)
    if ([...recentSrcTitles, ...recentTitles].some(t => jaccard(t, it.title) > 0.55)) continue;
    // same event, different headline: compare against the last 72 hours of published titles by topic words
    if (recent72.some(t => sameTopic(t, it.title))) { log('topic duplicate skipped:', it.title.slice(0, 70)); continue; }
    if (!TREND_DESK && it.text.length < 120) continue;
    const bsh = bestSellerHit(hay);
    // A story that is trending in the Gulf scores higher than the same story trending elsewhere (owner: Gulf first).
    const GEO_BOOST = { SA: 20, AE: 16, KW: 14, QA: 14, BH: 14, OM: 12, EG: 8 }[it.geo] || 0;
    cands.push({ ...it, tracked, gaming: !!s.gaming_only, sourceId: s.id, sourceName: s.name, trust: s.trust_score || 50, ageH, geo: it.geo || '', bsRank: bsh ? bsh.rank : 0, bsName: bsh ? bsh.name : '', phoneish: (s.category === 'mobile') || PHONE_RX.test(it.title), score: (s.trust_score || 50) - ageH * 1.5 + focusBoost(hay) + GEO_BOOST + (bsh ? bsh.boost : 0) });
    const kwHit = KW.find(k => k.length > 3 && hay.includes(k));
    if (kwHit) { const last = cands[cands.length - 1]; last.kw = kwHit; last.score += KW_BOOST; }
  }
  const hn = await hnFront();
  for (const c of cands) { const t = trendScore(c, pool, hn); c.trend = t.score; c.trendSources = t.sources; c.hnPoints = t.hn; c.score += t.score; if (c.tracked) { c.trend += TRACKED_BOOST; c.score += TRACKED_BOOST; } }
  if (TREND_DESK) cands = cands.filter(c => c.sourceId === 'gtrends' || c.trend >= TREND_MIN);
  if (trendOnly) { cands = cands.filter(c => c.trend >= TREND_MIN); log('trend-only mode (' + todayCount + '/' + MAX_PER_DAY + ' today), trending candidates:', cands.length); }
  // Question desk: when today is short of the question share, real question candidates (built from our own
  // price and spec readings) join the pool and are tried before the news stream.
  if (needQuestion || QUESTION_ONLY) {
    const qc = questionCandidates(now, index);
    if (qc.length) { qc.forEach(c => { c.phoneish = true; }); cands.push(...qc); log('question desk:', qc.length, 'candidates |', qc.map(c => c.title.slice(0, 45)).join(' || ')); }
    else log('question desk: no candidate (share ' + qShare.toFixed(2) + ')');
  }
  // evergreen queue (main, 21 Dec 2026): opens when the fresh stream cannot carry the day. It is tried after the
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
  if (E.QDESK_DEBUG === '1') { log('QDESK_DEBUG:', JSON.stringify((cands.filter(c => c.qIntent) || []).map(c => ({ title: c.title, digest: c.text })), null, 1).slice(0, 5000)); return finish('qdesk_debug'); }
  log('question mix today:', qToday + '/' + todayArts.length, '(share ' + qShare.toFixed(2) + ')', needQuestion ? '-> question candidates boosted' : '-> on target');
  log('top trends:', cands.slice().sort((a, b) => b.trend - a.trend).slice(0, 5).map(c => c.trend + ' [' + c.trendSources + ' src, HN ' + c.hnPoints + '] ' + c.title.slice(0, 60)).join(' || '));
  // remove near-duplicates among candidates, best first
  cands.sort((a, b) => b.score - a.score);
  const uniq = [];
  for (const c of cands) if (!uniq.some(u => jaccard(u.title, c.title) > 0.55 && !evApart(u.title, c.title))) uniq.push(c);
  // 26) drop candidates that repeat a published title before any AI call (main, 19 Dec 2026)
  {
    const clashTitle = (c) => {
      for (const x of index.slice(0, 120)) {
        if (!x || !x.title) continue;
        try {
          if (!evApart(x.title, c.title) && (c.qIntent ? (sameModelNumber(x.title, c.title) && jaccard(qTitleCore(x.title), qTitleCore(c.title)) > 0.4) : jaccard(x.title, c.title) > 0.4)) return x.id;
        } catch { }
      }
      return '';
    };
    const kept = []; const hits = [];
    for (const c of uniq) { const hit = clashTitle(c); if (hit) hits.push(hit); else kept.push(c); }
    if (hits.length) { uniq.length = 0; uniq.push(...kept); log('  title pre-filter: ' + hits.length + ' candidate(s) repeat a published title (' + [...new Set(hits)].slice(0, 3).join(', ') + ')'); }
  }
  // 18 Dec 2026 (owner via main): spend the scarce provider quota on the candidates most likely to clear the
  // floor. A longer source is the best predictor of a longer draft, so the first 25 candidates are re-ordered
  // by source length, and the score order is kept for the rest.
  {
    const head = uniq.slice(0, 25).sort((a, b) => (b.text || '').length - (a.text || '').length);
    const tail = uniq.slice(25);
    uniq.length = 0; uniq.push(...head, ...tail);
    log('quota order: longest sources first ->', head.slice(0, 5).map(c => (c.text || '').length + 'ch ' + c.title.slice(0, 35)).join(' | '));
  }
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
  } else log('mix today:', phoneToday, 'phone /', nonPhoneToday, 'non-phone of', todayArts.length, '(target', MIX_NON_PHONE_MIN + ')');
  const bsHits = uniq.filter(c => c.bsRank).slice(0, 5);
  if (bsHits.length) log('best-seller stories:', bsHits.map(c => '#' + c.bsRank + ' ' + c.title.slice(0, 55)).join(' || '));
  log('candidates:', uniq.length);
  if (E.BS_DEBUG === '1') log('rank:', uniq.slice(0, 12).map((c, i) => (i + 1) + ')' + Math.round(c.score) + (c.bsRank ? ' bs#' + c.bsRank : '') + ' ' + c.title.slice(0, 40)).join(' | '));
  if (!uniq.length) return finish('no_candidates');

  // Trend desk variety guard: at most TREND_TOPIC_MAX trend articles per tracked topic per day,
  // so the desk does not flood the site with one story (thin/duplicate risk, indexing health).
  // Topic balance (owner 12 Dec 2026: coverage collapsed into gaming). The cluster guard now runs on every
  // run, not just the trend desk: one story cannot own the day, and gaming is capped harder than the rest.
  {
    const TOPIC_MAX = +(E.TREND_TOPIC_MAX || 3);
    const TOPIC_RX = [
      ['gta6', /\bgta\s?(6|vi)\b|grand theft auto|جي\s?تي\s?(?:إيه|اي|ايه|أي)?\s?(?:6|٦)|جراند ثيفت/i],
      ['iphone', /\biphone\b|آيفون/i],
      ['samsung', /\bsamsung\b|galaxy\b|سامسونج|جالكسي/i],
      ['xiaomi', /\bxiaomi\b|\bredmi\b|شاومي|ريدمي/i],
      ['pixel', /\bpixel\b|بكسل/i],
      ['tesla', /\btesla\b|تسلا/i],
      ['openai', /\bopenai\b|chatgpt|سام ألتمان/i],
      ['nvidia', /\bnvidia\b|جيفورس/i],
      ['apple', /\bapple\b|أبل/i],
      ['google', /\bgoogle\b|جوجل/i],
      ['microsoft', /\bmicrosoft\b|مايكروسوفت/i],
      ['meta', /\bmeta\b|facebook|فيسبوك/i],
      ['playstation', /\bplaystation\b|\bps5\b|بلايستيشن/i],
      ['xbox', /\bxbox\b|إكس بوكس/i],
      ['nintendo', /\bnintendo\b|نينتندو|سويتش/i],
    ];
    const keyOf = (t) => { const k = TOPIC_RX.find(([, rx]) => rx.test(String(t || ''))); return k ? k[0] : ''; };
    const counts = {};
    for (const a of index.filter(x => (x.date || '').startsWith(today))) {
      const k = keyOf(a.title + ' ' + (a.source_title || '')); if (k) counts[k] = (counts[k] || 0) + 1;
    }
    const before = uniq.length;
    for (let i = uniq.length - 1; i >= 0; i--) {
      // A question page is a product, not a news story: three Samsung phones are three different pages, while
      // three stories about one launch are one story. The cluster cap stays for news only (18 Dec 2026).
      if (uniq[i].qIntent) continue;
      const k = keyOf(uniq[i].title);
      const cap = k === 'gta6' || k === 'playstation' || k === 'xbox' || k === 'nintendo' ? Math.min(2, TOPIC_MAX) : TOPIC_MAX;
      if (k && (counts[k] || 0) >= cap) uniq.splice(i, 1);
    }
    // a cluster that already ran today is demoted, so the day stays mixed instead of following one story
    for (const c of uniq) { if (c.qIntent) continue; const k = keyOf(c.title); if (k && (counts[k] || 0) >= 1) c.score -= 25; }
    // سقف أخبار العملات الرقمية (قرار المالك 13 ديسمبر 2026): ٣ أخبار في اليوم كحد أقصى، والباقي
    // يفضل ملخص جوه صفحة /crypto/ — عشان العملات ما تغرقش أخبار التقنية.
    {
      const CRYPTO_RX = /(bitcoin|ethereum|crypto|cryptocurrency|blockchain|stablecoin|defi|altcoin|solana|xrp|dogecoin|binance|coinbase|nft|web3|بيتكوين|إيثريوم|عملات رقمية|كريبتو|بلوكتشين)/i;
      const CRYPTO_MAX = +(E.CRYPTO_MAX || 3);
      const cryptoToday = index.filter(x => (x.date || '').startsWith(today) && (x.category === 'crypto' || CRYPTO_RX.test(x.title || ''))).length;
      if (cryptoToday >= CRYPTO_MAX) {
        const b2 = uniq.length;
        for (let i = uniq.length - 1; i >= 0; i--) if (CRYPTO_RX.test(uniq[i].title)) uniq.splice(i, 1);
        log('crypto cap:', cryptoToday, 'today, dropped', b2 - uniq.length, 'crypto candidates');
      }
    }
    log('trend topic guard:', JSON.stringify(counts), 'dropped', before - uniq.length, 'of', before);
    if (!uniq.length) return finish('trend_topic_saturation');
  }

  // 3. try up to 5 candidates. Owner rule (9 Dec): the best-seller weight decides the order, so a
  // best-seller phone is tried before any other story (ranks 1-5 before 6-10 before 11-20 before
  // 21-40); the rest follow by score, and the longer source only breaks a tie.
  const bsWeight = c => (c.bsRank ? (c.bsRank <= 5 ? 100 : c.bsRank <= 10 ? 80 : c.bsRank <= 20 ? 60 : 15) : 0);
  const tryOrder = (a, b) => {
    if (needQuestion && !!a.qIntent !== !!b.qIntent) return a.qIntent ? -1 : 1;
    const wa = bsWeight(a), wb = bsWeight(b);
    if (wa !== wb) return wb - wa;
    if (wa > 0 && a.bsRank !== b.bsRank) return a.bsRank - b.bsRank;
    if (Math.round(b.score) !== Math.round(a.score)) return b.score - a.score;
    return ((b.text || '').length) - ((a.text || '').length);
  };
  uniq.sort(tryOrder);
  log('try order:', uniq.slice(0, 5).map((c, i) => (i + 1) + ') ' + (c.bsRank ? 'best-seller #' + c.bsRank + ' ' : '') + Math.round(c.score) + ' ' + c.title.slice(0, 50)).join(' | '));
  // Leave room for narration and the site build: stop opening new candidates after this long.
  const RUN_BUDGET_MS = +(E.RUN_BUDGET_MIN || 22) * 60000;   // stays under the job's 30-minute timeout: a killed job never commits, so the run must end on its own
  const runStart = Date.now();
  // Owner rule (11 Dec): a failed candidate never leaves the slot empty - move to the next one in the same
  // run and keep going until something publishes or the list is spent. Every rejection is recorded with its
  // reason so the slot report can say how many were tried and why they failed.
  // 19 Dec 2026: a run used to walk every candidate until the 22-minute budget ran out. One run spent 31
  // drafts + 9 expansions + 10 proofreads and published nothing, and the project's free requests were gone by
  // 07:00. Eight candidates is enough for one article; the dispatcher brings another run in under an hour.
  // A source with no site data behind it cannot carry an editorial layer (owner via main, 19 Dec 2026). The
  // check costs nothing here and saves the whole generation on a draft that would be refused at the end.
  // 21 Dec 2026 (main): zero-article runs are not acceptable while the fresh pool still has candidates. The
  // source gate stays first (a story with no site data behind it usually cannot carry a layer), but it orders
  // the run instead of emptying it, and the ungrounded tail is capped so it cannot spend the quota.
  const MAX_UNGROUNDED_TRY = +(E.MAX_UNGROUNDED_TRY || 3);
  {
    for (const c of uniq) { try { c._ground = groundFacts(c); } catch { c._ground = []; } c._grounded = (c._ground || []).length > 0; }
    const g = uniq.filter(c => c._grounded), rest = uniq.filter(c => !c._grounded);
    log('  source gate: ' + g.length + ' of ' + uniq.length + ' candidates carry site data for the layer; ' + rest.length + ' follow without data, at most ' + MAX_UNGROUNDED_TRY + ' of them per run');
    // the mix steer belongs here, after every other ordering: non-phone first inside each group while the day is short
    const mixFront = (arr) => { const np = arr.filter(c => !c.phoneish), ph = arr.filter(c => c.phoneish); const k = Math.min(np.length, Math.max(0, MIX_NON_PHONE_MIN - nonPhoneToday), 2); const out = []; for (let i = 0; i < k; i++) { if (np[i]) out.push(np[i]); if (ph[i]) out.push(ph[i]); } return [...out, ...ph.slice(k), ...np.slice(k)]; };
    uniq.length = 0; uniq.push(...mixFront(g), ...mixFront(rest).slice(0, MAX_UNGROUNDED_TRY));
  }
  // Per-run try budget (owner via main, 21 Dec 2026). A dispatch can still set max_try and that wins - the
  // worker sends 1 on a forced retry of an empty slot - but with no input a run tries 2 candidates, and 3
  // while today's calls are still under 60% of the daily budget. Reason: one provider 503 or one gate failure
  // on the first candidate emptied a whole slot (21 Dec: "layer rejected: too short (41w)", "structure 1 empty
  // <li>"), while the same pool published from a later candidate. Candidates rejected before any AI call
  // (duplicate, daily cap, entity) cost nothing, so a second try costs at most one extra call.
  // The daily quota itself lives in scripts/ai-budget.mjs and is not decided here.
  const BUDGET_FILE_TRY = rj('data/ai-budget.json', {}) || {};
  const BUDGET_TOTAL = +(BUDGET_FILE_TRY.budget || 300);
  const BUDGET_TODAY = +(BUDGET_FILE_TRY.day === new Date().toISOString().slice(0, 10) ? (BUDGET_FILE_TRY.calls || 0) : 0);
  const TRY_DEFAULT = BUDGET_TODAY < BUDGET_TOTAL * 0.6 ? 3 : 2;
  const MAX_TRY = +(E.MAX_TRY || Math.min(uniq.length, TRY_DEFAULT));
  log('try budget: ' + MAX_TRY + ' candidate(s) this run (' + BUDGET_TODAY + '/' + BUDGET_TOTAL + ' calls today, default ' + TRY_DEFAULT + ')');
  // 17 Dec 2026: three runs in a row died on the first 429 (Groq rate limit + Gemini "high demand") and
  // nothing published for six hours. A provider failure now costs one candidate, not the run.
  // 17 Dec 2026 (owner via main): the free quota was being spent growing drafts that then failed the
  // floor anyway - 16 to 19 expansion rounds per published article. Two rules now:
  //   1. a draft far below the floor is rejected BEFORE any expansion round;
  //   2. only the first EXPAND_MAX_CANDIDATES candidates in a run may be expanded at all.
  // The 650-word floor itself does not move.
  const EXPAND_MIN_RATIO = +(E.EXPAND_MIN_RATIO || 0.22);       // 19 Dec 2026: drafts come back at 144-222w; 0.35 rejected 22 of them in one day, so any draft over ~145w gets one expansion round instead of a rejection
  const EXPAND_MAX_CANDIDATES = +(E.EXPAND_MAX_CANDIDATES || 8);  // 18 Dec 2026: 6 -> 12 -> 8 (owner via main: generate.mjs is one owner's file). A draft needs 2-3 expansion rounds, but at 12 one run spent its whole free quota on growth and every provider ended the run on 429. 8 keeps the growth and leaves quota for the draft calls. Measure a full day before lifting.
  let expandedCandidates = 0;
  await probeGroqKeys();
  log('providers: gemini keys=' + GEMINI_KEYS.length + ' models=' + GEMINI_MODELS.join(',') +
      ' | groq keys=' + GROQ_KEYS.length + ' model=' + GROQ_MODEL +
      ' | expand max candidates=' + EXPAND_MAX_CANDIDATES);
  // 19 Dec 2026: candidates were capped, calls were not - eight candidates with growth and retries still came to
  // dozens of requests, and one 291-word draft cost a call for nothing. A run may spend at most this many AI
  // calls; the dispatcher brings another run in under an hour, so nothing is lost.
  const AI_RUN_MAX = +(E.AI_RUN_MAX || 30);
  const MAX_PROVIDER_FAILS = +(E.MAX_PROVIDER_FAILS || 6);  // 18 Dec 2026: 4 -> 6. Six candidates in a row with no provider answering is a real outage, not a burst; below that the run keeps looking instead of dying on one 429 wave.
  const PROVIDER_BACKOFF_MS = +(E.PROVIDER_BACKOFF_SEC || 40) * 1000;  // 18 Dec 2026: 25s -> 40s, long enough for a model in its 75s cooldown to come back. The 22-minute RUN_BUDGET_MS still caps the whole run.
  let providerFails = 0;
  // 19 Dec 2026: the count of candidates that failed only on quota. It was assigned without ever being
  // declared, so the first provider-exhausted candidate ended the run with a ReferenceError instead of a
  // clean deferral (and the run went red, so nothing was committed).
  let quotaFails = 0;
  let quotaStreak = 0;

// Audit 18 Dec, item 3: no entity may fill the day, the same event is never rewritten inside 72 hours,
// and a US-local story with no Egyptian or Gulf reader is not our news.
const US_LOCAL = /الضمان الاجتماعي|ميديكير|ميديكيد|401k|ضريبه الدخل الامريكي|ولاية امريكيه|الكونغرس الامريكي|البيت الابيض يعلن/i;
const GULF_EG_ANGLE = /مصر|السعوديه|الخليج|الامارات|الكويت|قطر|البحرين|عمان|ريال|جنيه|درهم/i;
function entityKey(c) {
  const t = [c.title, c.qAsk].filter(Boolean).join(' ');
  const m = t.match(/[A-Za-z][A-Za-z0-9.+-]{2,}/);
  if (c.primary_company) return String(c.primary_company).toLowerCase();
  if (m) return m[0].toLowerCase();
  const tag = String((c.tags || [])[0] || '').trim();
  if (tag) return tag.toLowerCase();
  // no Latin name and no tag yet (tags are written by the model later): use the first significant word
  const stop = new Set(['هذه', 'هذا', 'بعد', 'قبل', 'حول', 'خلال', 'ضد', 'بين', 'على', 'إلى', 'من', 'في', 'عن', 'كيف', 'لماذا', 'أفضل', 'افضل', 'جديد', 'جديدة', 'ومواصفات', 'مواصفات', 'سعر', 'أسعار', 'اسعار', 'ومقارنة', 'مقارنة', 'أماكن', 'اماكن', 'يستحق', 'الشراء', 'شراء', 'موعد', 'الإطلاق', 'الاطلاق', 'دليل', 'مراجعة', 'ومراجعة', 'أخبار', 'اخبار']);
  const w = String(c.title || '').split(/\s+/).find((x) => x.length > 4 && !stop.has(x));
  return w ? w.toLowerCase() : '';
}
function entityHistoryProblem(c, opts) {
  const title = String(c.title || '');
  if (US_LOCAL.test(title + ' ' + String(c.fullText || '').slice(0, 400)) && !GULF_EG_ANGLE.test(title)) return 'US-local story with no Egypt/Gulf angle';
  const key = entityKey(c);
  if (!key) return 'no named entity';
  const now = Date.now(), h24 = 24 * 3600e3, h72 = 72 * 3600e3;
  const recent = index.filter(a => { const t = a.date ? new Date(a.date).getTime() : 0; return t && now - t < h72; });
  // A version with a dot (One UI 9.5, Muse Glimmer 1.5) or a letter-suffixed model code (Pixel 11a) is a
  // specific product, and two outlets word the same launch differently enough to slip past every other test:
  // the One UI 9.5 beta went out twice in 15 minutes on 21 Dec 2026. One page per version per 72h.
  {
    const versionSigs = (t) => {
      const s = String(t || '').toLowerCase();
      const out = new Set();
      const re = /([a-z][a-z0-9]{1,14})[\s-]*(\d+\.\d+|\d+[a-z]\b)/g;
      let m;
      while ((m = re.exec(s))) out.add(m[1] + m[2]);
      return out;
    };
    const mineV = versionSigs(title);
    if (mineV.size) {
      const dupV = recent.find((a) => {
        const theirs = versionSigs(String(a.title || '') + ' ' + String(a.source_title || ''));
        for (const s of mineV) if (theirs.has(s)) return true;
        return false;
      });
      if (dupV) return 'same product version within 72h: ' + [...mineV].join(', ') + ' (already ' + dupV.id + ')';
    }
  }
  // Arabic-only titles have no Latin token to compare, so the test below never ran on them and the same
  // Saylor/bitcoin story was generated twice in 12 minutes (21 Dec 2026). Two outlets covering one story
  // share its content words even when the sentences differ. Brand pages are excluded: they share a template.
  if (!c.evergreen) {
    const AR_STOP = new Set(['هذه', 'هذا', 'ذلك', 'التي', 'الذي', 'على', 'إلى', 'الى', 'عن', 'مع', 'بعد', 'قبل', 'حول', 'خلال', 'ضد', 'بين', 'في', 'من', 'أن', 'ان', 'إن', 'قد', 'كان', 'كانت', 'يكون', 'أيضا', 'ايضا', 'لكن', 'حتى', 'ولا', 'وهو', 'وهي', 'كما', 'منذ', 'عند', 'لدى', 'نحو', 'دون', 'غير', 'بشأن', 'حاجة', 'جديد', 'جديدة', 'أول', 'اول', 'اليوم', 'أمس', 'غدا', 'عام', 'سنة', 'شركة', 'تقنية', 'تكنولوجيا', 'أخبار', 'اخبار', 'تقرير', 'مصدر', 'مصادر']);
    const arTokens = (t) => new Set(String(t || '')
      .replace(/[^\p{Script=Arabic}\p{N} ]+/gu, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^(ال|وال|بال|كال|فال|لل|و|ب|ل|ف)/, ''))
      .filter((w) => w.length >= 4 && !AR_STOP.has(w)));
    const mineAr = arTokens(title);
    if (mineAr.size >= 3) {
      const clashAr = recent.find((a) => {
        const theirs = arTokens(String(a.title || '') + ' ' + String(a.source_title || ''));
        let n = 0;
        for (const w of mineAr) if (theirs.has(w)) n++;
        return n >= 3;
      });
      if (clashAr) return 'same Arabic story within 72h as ' + clashAr.id;
    }
  }
  // same story from another outlet: the Arabic titles differ, the Latin product names do not (main, 20 Dec 2026)
  {
    const EN_STOP = new Set(['with', 'from', 'that', 'this', 'have', 'will', 'been', 'they', 'their', 'about', 'after', 'into', 'over', 'more', 'than', 'which', 'while', 'when', 'what', 'your', 'also', 'just', 'says', 'said', 'report', 'news', 'update', 'could', 'would', 'should', 'these', 'those', 'there', 'here', 'then', 'them', 'made', 'make', 'first', 'best', 'new', 'model', 'models', 'the', 'and', 'for', 'deal', 'deals', 'ultra', 'again', 'under', 'back', 'worth', 'wait', 'case', 'cases', 'leather', 'discount', 'cashback', 'price', 'prices', 'review', 'reviews', 'best', 'first', 'new', 'launch', 'launches', 'coming', 'update', 'updates', 'report', 'video', 'photos', 'photo', 'image', 'images', 'design', 'designs', 'specs', 'spec', 'test', 'tests', 'sale', 'sales', 'offer', 'offers', 'free', 'month', 'months', 'week', 'weeks', 'today', 'tomorrow', 'year', 'years', 'users', 'people', 'world', 'time', 'times', 'work', 'works', 'give', 'gives', 'take', 'takes', 'look', 'looks', 'get', 'gets', 'can', 'could', 'still', 'more', 'most', 'less', 'only', 'even', 'just', 'like', 'now', 'next', 'last']);
    const lat = (t) => new Set(String(t || '').replace(/[^A-Za-z0-9 ]/g, ' ').toLowerCase().split(/ +/).filter(w => w.length > 3 && !EN_STOP.has(w)));
    const mine = lat(title + ' ' + (c.title || ''));
    if (mine.size) {
      const df = {};
      for (const a of index.slice(0, 60)) for (const w of lat((a.title || '') + ' ' + (a.source_title || ''))) df[w] = (df[w] || 0) + 1;
      const clash = recent.find(a => {
        const theirs = lat((a.title || '') + ' ' + (a.source_title || ''));
        let sh = 0, rare = 0;
        for (const w of mine) if (theirs.has(w)) { sh++; if ((df[w] || 0) <= 2) rare++; }
        return sh >= 2 && rare >= 1;
      });
      if (clash) return 'same source story as ' + clash.id;
    }
  }
  const ofEntity = recent.filter(a => [a.title, ...(a.tags || []), a.primary_company || ''].join(' ').toLowerCase().includes(key));
  const day = ofEntity.filter(a => now - new Date(a.date).getTime() < h24);
  if (c.evergreen) {
    // Owner via main, 21 Dec 2026: the evergreen cap must never close a slot. It only decides the ORDER -
    // a news candidate always wins over an evergreen page - and when nothing but evergreen is left, the page
    // is published instead of ending the run with nothing. (The cap still keeps the day at 6 permanent pages
    // whenever real news exists.)
    const evToday = index.filter(a => { const t = a.date ? new Date(a.date).getTime() : 0; return t && now - t < h24 && /أرخص موبايل |مقارنة أسعار نماذج|أفضل موبايل |ولا .*مقارنة الأسعار/.test(String(a.title || '')); });
    const capApplies = !(opts && opts.onlyEvergreenLeft);
    if (capApplies && evToday.length >= 6) return 'evergreen daily cap: 6 permanent pages already today';
  } else if (day.length >= 3) return `entity daily cap: ${key} already has ${day.length} today`;
  if (/gta|جي تي ايه/.test(key) && day.length >= 2) return `topic cap: GTA already has ${day.length} today`;
  if (ofEntity.some(a => sameTopic(a.title, title) && !evApart(a.title, title))) return `same event within 72h: ${key}`;
  return '';
}

  res.ai_calls_start = AI_CALLS.n;
  const reject = (c, reason) => { (res.rejected = res.rejected || []).push({ title: String(c.title || '').slice(0, 90), source: c.sourceName || '', reason }); log('  rejected:', reason); };
  res.candidates = uniq.length;
  log('candidate source lengths:', uniq.slice(0, 6).map(x => (x.text || '').length).join(','));
  // Permanent removal list (owner via main, 21 Dec 2026): a page we took down must never come back. The
  // Razr Flex 27 article was removed for being written about a protection page, and the pipeline rebuilt the
  // same slug from the same source the next day. Every row in data/health/removed-articles.json now bans its
  // source URL, its title (same story from another outlet) and its slug.
  const REMOVED_ROWS = rj('data/health/removed-articles.json', []) || [];
  const banSlugOf = (p) => String(p || '').replace(/^\/news\//, '').replace(/\/$/, '').replace(/-[a-z0-9]{6}$/, '').toLowerCase();
  const banLink = (u) => String(u || '').trim().replace(/[?#].*$/, '').replace(/\/$/, '');
  const BANNED_SLUGS = new Set(REMOVED_ROWS.map((r) => banSlugOf(r.path)).filter(Boolean));
  const BANNED_LINKS = new Set(REMOVED_ROWS.map((r) => banLink(r.source_url || r.link)).filter(Boolean));
  const BANNED_TITLES = REMOVED_ROWS.map((r) => String(r.title || '')).filter((t) => t.length > 15);
  for (const c of uniq) {
    if ((res.tried || []).length >= MAX_TRY) { log('  tried ' + res.tried.length + ' candidate(s) (cap ' + MAX_TRY + ') - stopping'); break; }
    if (AI_CALLS.n >= AI_RUN_MAX) { log('  this run has spent ' + AI_CALLS.n + ' AI calls (cap ' + AI_RUN_MAX + ') - stopping'); res.run_cap = AI_CALLS.n; return finish('run_cap'); }
    if (Date.now() - runStart > RUN_BUDGET_MS) { log('time budget spent - stop trying new candidates'); res.errors.push('time budget spent after ' + (res.tried || []).length + ' candidates'); break; }
    log('try:', (c.bsRank ? 'best-seller #' + c.bsRank + ' | ' : '') + c.sourceName, '|', c.title);
    {
      const link = banLink(c.link);
      const bannedByLink = link && BANNED_LINKS.has(link);
      const bannedByTitle = BANNED_TITLES.some((t) => jaccard(t, c.title) > 0.55);
      if (bannedByLink || bannedByTitle) { res.errors.push('candidate rejected: on the permanent removal list'); reject(c, 'on the permanent removal list'); continue; }
    }
    c._used = true;
    // Is any non-evergreen candidate still untried? If not, an evergreen page may go over the cap rather than
    // leave the slot empty (owner via main, 21 Dec 2026).
    const onlyEvergreenLeft = !uniq.some((x) => !x._used && !x.evergreen);
    { const eh = entityHistoryProblem(c, { onlyEvergreenLeft }); if (eh) { res.errors.push('candidate rejected: ' + eh); reject(c, eh); continue; } }
    (res.tried = res.tried || []).push(c.sourceName);
    c.fullText = c.text;
    if (!c.noFetch && c.link) { try { const t = strip(await get('https://r.jina.ai/' + c.link, 15000, { Accept: 'text/plain' })); if (t.length > c.text.length) c.fullText = t.slice(0, 7000); } catch {} }
    // A source that answers with a protection page is not a story: on 21 Dec 2026 the Razr Flex 27 article
    // was written about a human-verification page ("تواجه مواقع الإنترنت تحديات أمنية ... التحقق البشري").
    // The text is rejected here, before any AI call, and the candidate is recorded with the reason.
    {
      const PROT_RX = /just a moment|checking your browser|attention required|access denied|captcha|cloudflare|verify you are human|ddos protection|enable javascript and cookies|التحقق البشري|تحديات أمنية|خدمات حماية متطورة|رمز التحقق|الطلبات غير المتوقعة/i;
      if (PROT_RX.test(String(c.fullText || '').slice(0, 5000))) { res.errors.push('candidate rejected: source returned a protection page'); reject(c, 'source is a protection page, not a story'); continue; }
    }
    // Combine the story with up to two related sources: a short source needs them to reach MIN_WORDS, and every
    // article needs a second independent source for its numbers (owner rule, 11 Dec: one source is not enough).
    if (true) {
      const extra = [];
      for (const x of uniq) {
        if (c.evergreen) break;
        if (x === c || x._used || (x.text || '').length < 1200) continue;
        if (evApart(c.title, x.title)) continue;
        if (!sameStory(c.title, x.title)) continue;
        extra.push(x); x._used = true;
        if (extra.length >= 2) break;
      }
      if (extra.length) {
        c.extra = extra.map(x => ({ name: x.sourceName, title: x.title }));
        c.fullText = [c.fullText, ...extra.map(x => '\n\n--- مصدر إضافي: ' + x.sourceName + ' | ' + x.title + '\n' + (x.text || '').slice(0, 6000))].join('');
        log('  multi-source:', extra.map(x => x.sourceName).join(' + '), 'total chars', c.fullText.length);
      }
    }
    const errsBefore = res.errors.length;
    let a = await generate(c, recentTitles.slice(0, 25), cats, res.errors);
    a = sanitizeLayer(a);
    // A 429 or a "high demand" answer is temporary: move to the next candidate instead of ending the run.
    // The run only ends as ai_failed when every provider failed for several candidates in a row.
    if (!a) {
      if (E.MOCK_AI) continue;
      providerFails = (providerFails || 0) + 1;
      // Judge this candidate by the errors IT produced. The old check looked at the tail of every error in
      // the run, so one rejection note ("same event within 72h") sitting next to six 429s turned a spent
      // quota into ai_failed and a red run (19 Dec 2026).
      const mine = res.errors.slice(errsBefore).map(String);
      const quotaThis = mine.length > 0 && mine.every(e => /429|quota|exceed|rate limit|503|high demand/i.test(e));
      if (quotaThis) quotaFails = (quotaFails || 0) + 1;
      // Two candidates in a row where every provider answered 429/503 means the project's daily requests are
      // gone (they reset at 00:00 Pacific = 10:00 Cairo). Until now the run kept trying for twenty minutes:
      // the 07:22 run made ~90 attempts, none could succeed, and every run after it was just as stuck.
      quotaStreak = quotaThis ? quotaStreak + 1 : 0;
      const everyAttempt429 = quotaThis && mine.length > 0 && mine.every(e => /429/.test(e));
      if (everyAttempt429) log('  every key and model answered 429 - the day\'s requests are spent, ending the run now');
      if (quotaStreak >= 2 || everyAttempt429) { log('  two candidates in a row with no provider answering - the quota is spent, ending the run'); return finish('deferred_quota'); }
      res.provider_failures = providerFails;
      log('  providers failed for this candidate (' + providerFails + '/' + MAX_PROVIDER_FAILS + ')');
      if (providerFails >= MAX_PROVIDER_FAILS) {
        // A run that dies because every provider is out of quota is waiting, not broken (owner via main,
        // 18 Dec 2026): record it as deferred so the day is never reported as an outage.
        const quotaOnly = (quotaFails || 0) >= providerFails;
        log('  providers refused ' + providerFails + ' candidates in a row - ending the run (' + (quotaOnly ? 'quota, deferred' : 'ai_failed') + ')');
        return finish(quotaOnly ? 'deferred_quota' : 'ai_failed');
      }
      await sleep(PROVIDER_BACKOFF_MS);   // space the calls so the next candidate does not collide with the same limit
      continue;
    }
    providerFails = 0;
    if (a.is_duplicate === true || a.is_duplicate === 'true') { log('  duplicate per AI'); seenLinks.add(c.link); if (!DRY_RUN) { const pl = rj('data/published_links.json', []); pl.push(c.link); wj('data/published_links.json', pl); } reject(c, 'duplicate per AI'); continue; }
    a.body = cleanBody(cleanBody(sanitize(String(a.body || ''))));
    // an empty list item is a formatting slip, not a reason to lose the article (owner via main, 19 Dec 2026)
    { const before = a.body; a.body = a.body.replace(/<li>\s*<\/li>/gi, '').replace(/<ul>\s*<\/ul>/gi, ''); if (a.body !== before) log('  removed empty list items'); }
    // Audit 18 Dec, item 3: the filler sections (spec lists, storage/RAM paragraphs, "hardware and software
    // integration") go before anything is measured, so the word floor is filled with real content.
    { const cl = stripFiller(a.body); if (cl.removedSections || cl.removedSentences) { log('  filler stripped:', cl.removedSections, 'section(s),', cl.removedSentences, 'sentence(s)'); a.body = cleanBody(cleanBody(sanitize(cl.html))); } }
    { let op = openingProblem(a.body); if (op) { log('  opening gate: ' + op); const fixed = openingRepairNoAi(a); if (fixed) { a.body = cleanBody(cleanBody(sanitize(fixed))); op = openingProblem(a.body); } if (op) { res.errors.push('opening gate: ' + op); log('  opening gate: still weak after the reorder (' + op + ') - candidate rejected'); reject(c, 'opening gate: ' + op); continue; } else log('  opening gate pass after repair'); } else log('  opening gate pass'); }
    let q = check(a, cats);
    let rounds = 0;
    log('  quality', q.score, q.reasons.join(','), 'words', q.words);
    // The floor never moves: a short draft is grown in place, one appended section per round.
    if (q.words < MIN_WORDS) {
      // Question-desk candidates are exempt from the pre-expansion rejection: their source is a compact
      // price/spec digest, so the first draft is short by shape, not by weakness (17 Dec 2026). They still
      // have to reach the 650 floor through the same expansion rounds, and the two-candidate expansion cap
      // and the floor itself do not move.
      if (!c.qIntent && q.words < MIN_WORDS * EXPAND_MIN_RATIO) {
        res.errors.push('thin before expansion ' + q.words + 'w < ' + Math.round(MIN_WORDS * EXPAND_MIN_RATIO));
        log('  thin draft ' + q.words + 'w is under ' + Math.round(MIN_WORDS * EXPAND_MIN_RATIO) + 'w - rejected without spending expansion rounds');
        reject(c, 'thin before expansion (' + q.words + 'w)');
        continue;
      }
      if (expandedCandidates >= EXPAND_MAX_CANDIDATES) {
        res.errors.push('expansion budget spent (' + expandedCandidates + ' candidates already grown)');
        log('  expansion budget spent - rejecting ' + q.words + 'w draft instead of growing it');
        reject(c, 'thin, expansion budget spent (' + q.words + 'w)');
        continue;
      }
      expandedCandidates++;
      rounds += await expandInPlace(c, a, res.errors, 'draft');
      q = check(a, cats); log('  after expansion: quality', q.score, q.reasons.join(','), 'words', q.words);
    }
    // proofread: grammar, word forms and MSA only. Never adds facts; a rewrite that drifts too far is dropped.
    { const pf = await proofread(a.body, res.errors);
      if (pf) { const nw = pf.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length;
        if (nw >= q.words * 0.7 && nw <= q.words * 1.2) { a.body = cleanBody(cleanBody(sanitize(pf))); q = check(a, cats); log('  after proofread: quality', q.score, q.reasons.join(','), 'words', q.words); }
        else log('  proofread dropped: length drift', q.words, '->', nw); } }
    if (q.words < MIN_WORDS) {
      // Owner rule (9 Dec): the 650-word floor never moves and a short piece is never published.
      // Before dropping the story, ask a different model for it and grow that draft in place too.
      const alt = await generate(c, recentTitles.slice(0, 25), cats, res.errors, new Set([a._provider || '']));
      if (alt && alt.is_duplicate !== true && alt.is_duplicate !== 'true') {
        alt.body = cleanBody(cleanBody(sanitize(String(alt.body || ''))));
        const qa = check(alt, cats);
        log('  retry on another model', alt._provider, ': quality', qa.score, 'words', qa.words);
        if (qa.words > q.words) { a = alt; q = qa; }
      }
      if (q.words < MIN_WORDS && expandedCandidates < EXPAND_MAX_CANDIDATES) {
        expandedCandidates++;
        rounds += await expandInPlace(c, a, res.errors, 'retry draft');
        q = check(a, cats); log('  after retry expansion: quality', q.score, q.reasons.join(','), 'words', q.words);
      }
    }
    if (q.words < MIN_WORDS) { res.errors.push('thin body ' + q.words + 'w < ' + MIN_WORDS); log('  thin body', q.words, '<', MIN_WORDS, 'after', rounds, 'expansion round(s) - trying next candidate'); reject(c, 'thin body ' + q.words + 'w'); continue; }
    log('  final length', q.words, 'words after', rounds, 'expansion round(s)');
    if (q.score < MIN_SCORE) { res.errors.push('quality ' + q.score + ': ' + q.reasons.join(',')); reject(c, 'quality ' + q.score + ' ' + q.reasons.join(',')); continue; }

    const gp = gate(a, c, index);
    if (gp.length) { res.errors.push('gate: ' + gp.join('; ')); log('  gate rejected:', gp.join('; ')); reject(c, 'gate: ' + gp.join('; ')); continue; }
    // numbers the source never states: drop the sentence, never publish a guess
    // never let a checker bug stop publishing: a failure here logs and publishes as-is
    let fc = { cleaned: a.body, dropped: [], numbers: 0, sources: 1 };
    try { fc = bodyFactCheck(a.body, withClockYears(c)); } catch (e) { log('  number check failed, publishing as-is:', e.message); }
    if (fc.dropped.length) {
      log('  numbers not in source, sentence dropped:', fc.dropped.join(' | '));
      a.body = fc.cleaned;
      q = check(a, cats);
      log('  after number check:', q.words, 'words, quality', q.score);
      if (q.words < MIN_WORDS) {
        // 18 Dec 2026: dropping an unverified sentence can take a finished 690w body back under the floor.
        // Grow it again (the floor and the number rule both stay), then re-run the same number check once.
        log('  thin after the number check (' + q.words + 'w) - one more expansion pass');
        rounds += await expandInPlace(c, a, res.errors, 'post-number', { noNumbers: true });
        q = check(a, cats);
        try { const fc2 = bodyFactCheck(a.body, withClockYears(c)); if (fc2.dropped && fc2.dropped.length) { a.body = fc2.cleaned; q = check(a, cats); log('  second number check dropped ' + fc2.dropped.length + ' sentence(s), words ' + q.words); } } catch (e) { log('  second number check failed:', e.message); }
        if (q.words < MIN_WORDS) { res.errors.push('thin after dropping unverified numbers (' + q.words + 'w)'); log('  skipping candidate: unverified numbers left it thin'); reject(c, 'thin after unverified numbers dropped (' + q.words + 'w)'); continue; }
        log('  recovered after the number check: ' + q.words + ' words');
      }
    }
    if (fc.dropped.length) log('  numbers not in two sources:', fc.dropped.join(' | '), '| sources used:', fc.sources);
    // structure quality control: a body that would render blank bullets, an empty heading or a
    // repeated paragraph is dropped here, and only this candidate - the rest of the run continues
    let sp = [];
    // Remove an empty heading before judging structure: the fix costs nothing and the alternative is losing
    // a finished article over one stray <h2>.
    try { const fix = dropOrphanHeadings(a.body); if (fix.removed) { a.body = fix.body; q = check(a, cats); log('  removed ' + fix.removed + ' empty heading(s), words now ' + q.words); } } catch (e) { log('  heading repair failed:', e.message); }
    try { const dd = dedupeParagraphs(a.body); if (dd.removed) { a.body = dd.body; q = check(a, cats); log('  removed ' + dd.removed + ' duplicated paragraph(s), words now ' + q.words); if (q.words < MIN_WORDS) { rounds += await expandInPlace(c, a, res.errors, 'post-dedupe', { noNumbers: true }); q = check(a, cats); log('  after dedupe expansion: ' + q.words + ' words'); } } } catch (e) { log('  dedupe failed:', e.message); }
    try { sp = structureProblems(a.body); } catch (e) { log('  structure check failed, publishing as-is:', e.message); }
    if (sp.length) { res.errors.push('structure: ' + sp.join('; ')); log('  structure rejected:', sp.join('; ')); reject(c, 'structure ' + sp.join('; ')); continue; }
    const img = await pickImage(c, a);
    const dims = img.dims || null;
    // Audit 18 Dec, items 3 and 5: a body that is mostly filler, or a figure written in words, is a draft,
    // not an article. The candidate is skipped and the run continues with the next one.
    { const bp = bodyProblem(a.body, { minWords: MIN_WORDS, maxFiller: 0.3 }); if (bp) { res.errors.push('body rejected: ' + bp); log('  body rejected:', bp); reject(c, 'body ' + bp); continue; } }
    { const sm = summaryProblem(a.excerpt, a.tags); if (sm) { res.errors.push('summary rejected: ' + sm); log('  summary rejected:', sm); reject(c, 'summary ' + sm); continue; } }
    // The editorial layer is the publish gate (owner 18 Dec 2026): one added fact with its source plus the
    // site's view, written for this article. No layer, no article - a missing article beats a templated block.
    let analysis = String((c._layer && c._layer.text) || a.analysis || '').replace(/\s+/g, ' ').trim();
    let analysisFacts = (c._layer && c._layer.facts && c._layer.facts.length) ? c._layer.facts : (Array.isArray(a.analysis_facts) ? a.analysis_facts : []);
    const layerOpts = () => ({ sourceText: [c.fullText, c.title].filter(Boolean).join(' '), articleLink: c.link, others: index.slice(0, 80).map(x => x.analysis).filter(Boolean) });
    { const lp = layerProblem({ text: analysis, facts: analysisFacts }, layerOpts()); if (lp) { res.errors.push('layer rejected: ' + lp); log('  layer rejected:', lp); analysis = ''; analysisFacts = []; } }
    // A/B (18 Dec 2026): with AB_LAYER=1 the same candidate gets both treatments - the separate layer call
    // and the merged finish call - and both answers are recorded, so the merge is only kept if it holds up.
    if (E.AB_LAYER === '1') {
      const need = Math.max(0, MIN_WORDS - q.words);
      const t0 = AI_CALLS.n;
      const sep = await analysisRetry(c, res.errors);
      const t1 = AI_CALLS.n;
      const mer = await finishCall(c, a.body, need, q.words, res.errors);
      const t2 = AI_CALLS.n;
      const judge = (x) => {
        if (!x || !x.text) return { ok: false, reason: 'no answer' };
        const problem = layerProblem({ text: x.text, facts: x.facts }, layerOpts());
        return { ok: !problem, reason: problem || '', words: x.text.split(/\s+/).filter(Boolean).length, hasOpinion: /رأي الموقع|رأينا|موقف الموقع/.test(x.text), digits: (x.text.match(/\d/g) || []).length, text: x.text, facts: x.facts };
      };
      res.layer_ab = { title: String(c.title || '').slice(0, 90), separate: judge(sep), merged: judge(mer), calls: { separate: t1 - t0, merged: t2 - t1 } };
      log('  A/B layer:', JSON.stringify({ separate: res.layer_ab.separate.reason || 'ok', merged: res.layer_ab.merged.reason || 'ok', calls: res.layer_ab.calls }));
    }
    if (!analysis) {
      // finishCall is the merged repair path: it only earns its call when the body still needs words. A layer
      // that came back with the expansion call and failed is repaired by the plain layer call below, never by
      // two attempts in a row.
      const need = Math.max(0, MIN_WORDS - q.words);
      const fin = (LAYER_MODE !== 'separate' && need > 0) ? await finishCall(c, a.body, need, q.words, res.errors) : null;
      if (fin && fin.addition && need > 0) {
        // the merged call also grew the body: append, then re-run the same checks the expansion path runs
        const grown = cleanBody(cleanBody(sanitize(String(a.body) + fin.addition)));
        const qg = check({ ...a, body: grown }, cats);
        if (qg.words > q.words) {
          a.body = grown; q = qg;
          log('  merged call grew the body to', q.words, 'words');
          // the added paragraphs did not go through the earlier guards: run the number and structure checks now
          try { const fc3 = bodyFactCheck(a.body, withClockYears(c)); if (fc3.dropped && fc3.dropped.length) { a.body = fc3.cleaned; q = check(a, cats); log('  merged addition: dropped ' + fc3.dropped.length + ' unverified sentence(s), words ' + q.words); } } catch (e) { log('  merged number check failed:', e.message); }
          try { const sp3 = structureProblems(a.body); if (sp3.length) { res.errors.push('structure after merge: ' + sp3.join('; ')); reject(c, 'structure after merge'); continue; } } catch (e) { log('  merged structure check failed:', e.message); }
        }
      }
      if (fin && fin.text) {
        const rp = layerProblem({ text: fin.text, facts: fin.facts }, layerOpts());
        if (!rp) { analysis = fin.text; analysisFacts = fin.facts; log('  layer from the merged call'); }
        else log('  merged layer rejected:', rp);
      }
      if (!analysis) {
        const retry = await analysisRetry(c, res.errors);
        const rp = retry ? layerProblem({ text: retry.text, facts: retry.facts }, layerOpts()) : 'retry failed';
        if (retry && !rp) { analysis = retry.text; analysisFacts = retry.facts; log('  layer recovered on retry'); }
        else { log('  layer retry rejected:', rp); }
      }
    }
    if (analysis && q.words < MIN_WORDS) { res.errors.push('thin body after the merged call (' + q.words + 'w)'); log('  skipping candidate: thin after merged call'); reject(c, 'thin after merged call (' + q.words + 'w)'); continue; }
    if (analysis) { const bp2 = bodyProblem(a.body, { minWords: MIN_WORDS, maxFiller: 0.3 }); if (bp2) { res.errors.push('body rejected after merge: ' + bp2); reject(c, 'body after merge ' + bp2); continue; } }
    if (!analysis) { res.errors.push('no editorial layer for ' + c.sourceName + ' - not publishing without one'); log('  skipping candidate: no editorial layer'); reject(c, 'no editorial layer'); continue; }
    // headline language guard: no foreign-script word, verb prepositions, definite article.
    // A title it cannot fix with certainty stops the article instead of publishing a broken H1.
    { const lt = lintTitle(a.title); if (lt.title !== lt.original) log('  title fixed:', lt.original, '->', lt.title, '|', lt.problems.join('; '));
      if (!lt.ok) { res.errors.push('title rejected by language guard: ' + lt.problems.join('; ')); reject(c, 'title failed the language guard (' + lt.problems.join('; ') + ')'); continue; }
      a.title = lt.title; }
    { const st = lintTitle(a.seo_title || a.title); if (st.ok && st.title !== st.original) { log('  seo_title fixed:', st.original, '->', st.title); a.seo_title = st.title; } }
    const ctr = rj('data/article-counter.json', null) || { next: Math.max(0, ...index.map(x => x.no || 0)) + 1 };
    const no = ctr.next;
    const id = 'art-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const slug = String(a.seo_slug || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
    {
      const bannedSlug = BANNED_SLUGS.has(slug) || [...BANNED_SLUGS].some((b) => slug.startsWith(b + '-') || b.startsWith(slug + '-'));
      if (bannedSlug) { res.errors.push('slug rejected: on the permanent removal list'); reject(c, 'slug is on the permanent removal list (' + slug + ')'); continue; }
    }
    // any line that goes to a platform must be Arabic (main, 20 Dec 2026)
    {
      const hasAr = (s) => /[\u0600-\u06FF]/.test(String(s || ''));
      const arTitle = () => { const t = String(a.title || '').trim(); return t.length <= 100 ? t : t.slice(0, 97).replace(/\s+\S*$/, '') + '…'; };
      const bodyText = String(a.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const arLine = (min) => { let out = arTitle(); for (const s of bodyText.split(/(?<=[.!؟])\s+/)) { if (out.length >= min) break; out += ' ' + s; } return out.trim(); };
      const fixed = [];
      for (const k of ['social_title', 'telegram_summary']) if (a[k] && !hasAr(a[k])) { a[k] = arTitle(); fixed.push(k); }
      // a caption with no verb reads as a broken sentence on the page (main, 20 Dec 2026)
      if (a.social_title && !/(?<![\u0621-\u064A])(أعلنت|أعلن|يعلن|تعلن|كشفت|كشف|يكشف|تكشف|أطلقت|أطلق|يطلق|تطلق|خفّضت|خفضت|خفض|يخفض|تخفض|رفعت|رفع|يرفع|ترفع|نزّلت|أنزلت|أتاحت|أتاح|يتيح|تتيح|أضافت|أضاف|يضيف|تضيف|بدأت|بدأ|يبدأ|تبدأ|أكدت|أكد|يؤكد|تؤكد|قالت|قال|يقول|تقول|طرحت|طرح|يطرح|تطرح|أصدرت|أصدر|يصدر|تصدر|وقعت|وقع|يوقع|قررت|قرر|يقرر|تقرر|اتفقت|اتفق|يتفق|تتفق|توصلت|توصل|يتوصل|تتوصل|أقرت|أقر|يقر|تقر|سجلت|سجل|يسجل|تسجل|حققت|حقق|يحقق|تحقق|أوقفت|أوقف|يوقف|علقت|علق|يعلق|تعتزم|تنوي|تخطط|أوضحت|أوضح|يوضح|توضح|ذكرت|ذكر|يذكر|تذكر|أشارت|أشار|يشير|تشير|نشرت|نشر|ينشر|تنشر|دشنت|دشن|يدشن|أبرمت|أبرم|يبرم|منحت|منح|يمنح|حصلت|حصل|يحصل|تستعد|يستعد|أصبح|يصبح|تصبح|تسبب|تسببت|سربت|تسرب|ظهرت|ظهر|يظهر|تظهر|ارتفع|ارتفعت|انخفض|انخفضت|انضمت|انضم|تجاوز|بلغ|بلغت|وصل|وصلت|حطم|حطمت|توقفت|ألغى|ألغت|أعاد|أعادت|دعم|دعمت|شارك|شاركت|نفى|نفت|ألمح|ألمحت|حذر|حذرت|دعا|دعت|طالب|طالبت|يعمل|تعمل|يدعم|تدعم|يشمل|تشمل|يأتي|تأتي|يستخدم|تستخدم|يمكن|أجرت|أجرى|يجري|اختبرت|اختبر|يختبر)(?![\u0621-\u064A])/.test(String(a.social_title))) { a.social_title = arTitle(); fixed.push('social_title (no verb)'); }
      if (a.meta_description && !hasAr(a.meta_description)) { a.meta_description = arLine(140).slice(0, 160); fixed.push('meta_description'); }
      if (a.excerpt && !hasAr(a.excerpt)) { a.excerpt = arLine(60); fixed.push('excerpt'); }
      if (fixed.length) log('  social-line guard: replaced non-Arabic ' + fixed.join(', ') + ' with the Arabic title');
    }
    // a permanent price page is published in the answer-first shape: the generated opening paragraph is
    // replaced by the number-first one, the table follows it, and the Q&A closes the page. Every number in
    // those blocks comes from the price rows the candidate was built from.
    let geoFaq = null;
    if (c.evergreen && c.geoBlocks) {
      const gb = c.geoBlocks;
      const firstP = String(a.body || '').match(/<p[^>]*>[\s\S]*?<\/p>/);
      a.body = gb.open + gb.table + (firstP ? String(a.body).replace(firstP[0], '') : String(a.body)) + gb.faqHtml;
      geoFaq = gb.faq;
      log('  answer-first blocks added: table + ' + gb.faq.length + ' Q/A');
    }
    const entry = {
      id, no, title: a.title.trim(), excerpt: a.excerpt.trim(), body: a.body, faq: geoFaq || undefined, analysis, analysis_facts: analysisFacts.map(f => ({ name: String(f.name || ''), url: String(f.url || ''), value: String(f.value || ''), as_of: String(f.as_of || '') })), analysis_added: factKindOf(analysisFacts), category: a.category, tags: (a.tags || []).slice(0, 6), image_fit: String(a.image_fit || 'generic'),
      image: img.url, image_source: img.source, image_query: a.image_query || '', date: now.toISOString(),
      readTime: Math.max(2, Math.round(q.words / 200)) + ' min read', views: 0, hasEgyptImpact: !!a.hasEgyptImpact,
      source: c.sourceName, link: c.link, source_title: c.title, techdose_link: '', status: 'published',
      seo_title: (a.seo_title || a.title).trim(), meta_description: (a.meta_description || a.excerpt).trim(), seo_slug: slug, focus_keyword: a.focus_keyword || '',
      social_title: String(a.social_title || '').trim().slice(0, 110), saves: String(a.saves || '').trim().slice(0, 140),
      secondary_keywords: [], primary_company: a.primary_company || '', secondary_company: '', products: [], devices: [], technologies: [], ai_models: [], os: [], chipsets: [], browsers: [], cloud_platforms: [], languages: [], opensource_projects: [], executives: [], markets: [], countries: [], people: [], stocks: [], investors: [], image_queries: [], internal_links: [],
      trend_score: c.trend || 0, trend_sources: c.trendSources || 1, is_rumor: isRumor(a), image_w: dims?.w || undefined, image_h: dims?.h || undefined,
      quality_score: q.score, ai_provider: a._provider || '', trend_desk: TREND_DESK || undefined, trend_query: c.trendQuery || undefined,
      facts_source: c.link || '', facts_extra_sources: (c.extra || []).map(x => x.title).slice(0, 2), facts_dropped: fc.dropped.length ? fc.dropped : undefined,
    };
    entry.techdose_link = articleUrl(entry); entry.path = entry.techdose_link.replace(BASE, '');
    // our own branded card is the article image when no licensed stock photo fits
    if (img.source === 'card') { entry.image = entry.techdose_link + 'og-v3.jpg'; entry.hero_card = true; }
    res.published = { trend_desk: TREND_DESK, id, title: entry.title, url: entry.techdose_link, telegram_summary: String(a.telegram_summary || entry.excerpt), image: entry.image };
    // logged, never silent: a weak opening is a review item, and the record says which article and why
    if (a.weak_opening) {
      res.weak_opening = a.weak_opening;
      entry.opening_weak = a.weak_opening;
      log('  PUBLISHED WITH A WEAK OPENING: ' + a.weak_opening + ' - queued for review');
      try { const wk = rj('data/health/weak-openings.json', []); wk.unshift({ at: now.toISOString(), id: entry.id, title: entry.title, problem: a.weak_opening, words: q.words }); wj('data/health/weak-openings.json', wk.slice(0, 200)); } catch (e) { log('  weak-opening log failed', e.message); }
    }
    res.provider = a._provider || '';
    res.expansion_rounds = rounds;
    res.final_words = q.words;
    if (DRY_RUN) { log('DRY RUN article:\n', JSON.stringify({ ...entry, body: entry.body.slice(0, 400) + '...' }, null, 2)); return finish('dry_run_ok'); }

    // 3b. last check before writing: another run (trend-desk / keeper / a second dispatch) may have published
    // this exact source link while this one was generating. Re-read the live index, normalized, last 30 days.
    {
      // read the index as it is on origin/main right now: a workflow_dispatch run checks out the SHA from dispatch
      // time, so the local file can be older than what another run has already published.
      let liveIdx = rj(INDEX, []);
      try {
        execFileSync('git', ['fetch', '-q', 'origin', 'main'], { stdio: 'ignore', timeout: 60000 });
        liveIdx = JSON.parse(execFileSync('git', ['show', 'FETCH_HEAD:data/articles/index.json'], { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024 }));
      } catch (e) { log('  dup check used the local index (git read failed:', e.message + ')'); }
      const clash = liveIdx.find(a => a.link && normLink(a.link) === normLink(c.link) && (!a.date || Date.parse(a.date) >= dupCut) && !evApart(a.title, c.title));
      if (clash) {
        log('  skip: source link already published by another run', c.link, '->', clash.id);
        res.errors.push('duplicate source link already published: ' + c.link);
        continue;
      }
    }

    // 4. write data
    wj('data/article-counter.json', { next: no + 1 });
    const idx = [entry, ...index];
    const KEEP = 200;
    if (idx.length > KEEP) { const arch = rj('data/articles/archive.json', []); wj('data/articles/archive.json', [...arch, ...idx.slice(KEEP)]); }
    wj(INDEX, idx.slice(0, KEEP));
    const pl = rj('data/published_links.json', []); pl.push(c.link); wj('data/published_links.json', pl.slice(-3000));
    seenLinks.add(normLink(c.link)); // and never let the same link publish twice in the same run
    const tp = rj('data/published_topics.json', []); tp.unshift({ title: entry.title, source: c.sourceName, timestamp: entry.date, topic_fp: '' }); wj('data/published_topics.json', tp.slice(0, 300));
    wj('.run/new-urls.json', [entry.techdose_link]);
    return finish('published');
  }
  log('NOT PUBLISHED: no candidate passed the quality gate - nothing was written');
  return finish('no_article_passed');
}

main().catch(e => { console.error('FATAL', e); fs.mkdirSync('.run', { recursive: true }); fs.writeFileSync('.run/result.json', JSON.stringify({ status: 'fatal', error: String(e.message) })); process.exit(1); });
