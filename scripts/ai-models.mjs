// قسم نماذج الذكاء الاصطناعي: بيانات النماذج (سياق، سعر، إمكانيات، بنشمارك) وبناء الصفحات.
// المصدر: OpenRouter Models API — نفس الأسعار والسياق اللي المزوّد بيعلنها، ومعاها مؤشرات
// Artificial Analysis اللي بتتنشر مع بيانات كل نموذج. كل رقم في الصفحات جاي من الملف ده،
// ومفيش رقم مكتوب بالإيد ولا تقدير من عندنا (التحويل لكلمات موسوم إنه تقديري).
// Usage:
//   node scripts/ai-models.mjs --fetch --build   (اليومي: سحب + بناء)
//   node scripts/ai-models.mjs --build           (بناء من الملف المحفوظ)
//   node scripts/ai-models.mjs --check           (فحص سريع بدون كتابة)
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://td-arabi.com';
const API = 'https://openrouter.ai/api/v1/models';
const DATA_DIR = 'data/ai';
const DATA = path.join(DATA_DIR, 'models.json');
const UA = 'TDArabiBot/1.0 (+https://td-arabi.com)';
const AS_OF = new Date().toISOString().slice(0, 10);
const MAX_AGE_DAYS = 240;
const MIN_MODELS = 30;

const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const ARD = d => { const [y, m, dd] = String(d).split('-').map(Number); return y ? `${AR(dd)} ${MONTHS[m - 1]} ${AR(y)}` : ''; };
const round6 = x => Math.round(x * 1e6) / 1e6;
const dp = x => { const a = Math.abs(x); return a >= 1 ? 2 : a >= 0.01 ? 3 : 4; };
const usd = x => { const s = x.toFixed(dp(x)).replace(/0+$/, '').replace(/\.$/, '').replace('.', '٫'); return `${AR(s)} $`; };
const arNum = n => AR(Number(n).toLocaleString('en-US'));
const arTokens = n => n >= 1e6 ? `${AR((n / 1e6).toFixed(n % 1e6 ? 2 : 0))} مليون توكن` : n >= 1000 ? `${AR(Math.round(n / 1000))} ألف توكن` : `${AR(n)} توكن`;
const pct = (a, b) => !b ? 0 : Math.round(((a - b) / b) * 100);

// أسماء المزوّدين بالعربي + مواقعهم (اتأكدت منها بطلب HTTP قبل إضافتها).
const PROVIDERS = {
  openai: { ar: 'أوبن إيه آي', url: 'https://openai.com' },
  anthropic: { ar: 'أنثروبيك', url: 'https://www.anthropic.com' },
  google: { ar: 'جوجل', url: 'https://ai.google.dev' },
  'x-ai': { ar: 'إكس إيه آي', url: 'https://x.ai' },
  deepseek: { ar: 'ديب سيك', url: 'https://www.deepseek.com' },
  qwen: { ar: 'علي بابا (كوين)', url: 'https://qwen.ai' },
  meta: { ar: 'ميتا', url: 'https://ai.meta.com' },
  'meta-llama': { ar: 'ميتا', url: 'https://ai.meta.com' },
  mistralai: { ar: 'ميسترال', url: 'https://mistral.ai' },
  moonshotai: { ar: 'مونشوت (كيمي)', url: 'https://www.moonshot.ai' },
  'z-ai': { ar: 'زد إيه آي', url: 'https://z.ai' },
  amazon: { ar: 'أمازون', url: 'https://aws.amazon.com/bedrock/' },
  cohere: { ar: 'كوهير', url: 'https://cohere.com' },
  minimax: { ar: 'مينيماكس', url: 'https://www.minimax.io' },
  tencent: { ar: 'تينسنت', url: 'https://www.tencent.com' },
  xiaomi: { ar: 'شاومي', url: 'https://www.mi.com' },
  nvidia: { ar: 'إنفيديا', url: 'https://build.nvidia.com' },
  perplexity: { ar: 'بيربليكسيتي', url: 'https://www.perplexity.ai' },
  'bytedance-seed': { ar: 'بايت دانس', url: 'https://seed.bytedance.com' },
  inclusionai: { ar: 'إنكلوجن إيه آي', url: 'https://inclusionai.com' },
  thinkingmachines: { ar: 'ثينكينج ماشينز', url: 'https://thinkingmachines.ai' },
  'prime-intellect': { ar: 'برايم إنتلكت', url: 'https://primeintellect.ai' },
  'nex-agi': { ar: 'نيكس إيه جي آي', url: 'https://nexagi.com' },
  juice: { ar: 'جوس', url: 'https://juice.ai' },
  stepfun: { ar: 'ستب-فن', url: 'https://www.stepfun.com' },
  upstage: { ar: 'أبستيج', url: 'https://www.upstage.ai' },
  radixark: { ar: 'راديكس آرك', url: 'https://radixark.com' },
  baidu: { ar: 'بايدو', url: 'https://yiyan.baidu.com' },
  liquid: { ar: 'ليكويد إيه آي', url: 'https://www.liquid.ai' },
  kt: { ar: 'كيه تي', url: 'https://www.kt.com' },
  ricursiveai: { ar: 'ريكيرسيف', url: 'https://ricursive.ai' },
  'motif-technologies': { ar: 'موتيف تكنولوجيز', url: 'https://motiftechnologies.com' },
  'particle-ai': { ar: 'بارتكل إيه آي', url: 'https://particle.news' },
  elorian: { ar: 'إلوريان', url: 'https://elorian.com' },
  reflection: { ar: 'ريفلكشن', url: 'https://reflection.ai' },
  'prism-ml': { ar: 'بريزم', url: 'https://prismml.com' },
  perceptron: { ar: 'بيرسيترون', url: 'https://www.perceptron.inc' },
  fireworks: { ar: 'فايرووركس', url: 'https://fireworks.ai' },
  'aion-labs': { ar: 'آيون لابس', url: 'https://aionlabs.ai' },
  'inference-net': { ar: 'إنفيرنس نت', url: 'https://inference.net' },
  sakana: { ar: 'ساكانا إيه آي', url: 'https://sakana.ai' },
  'ibm-granite': { ar: 'آي بي إم', url: 'https://www.ibm.com/granite' },
};
const ALLOW = new Set(Object.keys(PROVIDERS));

const AA_LABELS = {
  intelligence_index: 'مؤشر الذكاء العام',
  coding_index: 'البرمجة',
  agentic_index: 'المهام الوكيلة',
  multilingual_index: 'تعدد اللغات',
  engineering_index: 'الهندسة',
  finance_and_accounting_index: 'المال والمحاسبة',
  strategy_and_ops_index: 'الاستراتيجية والعمليات',
  legal_index: 'القانون',
  healthcare_and_medical_index: 'الطب والصحة',
  economics_index: 'الاقتصاد',
  cyber_index: 'الأمن السيبراني',
  decision_index: 'اتخاذ القرار',
  openness_index: 'الانفتاح',
};
const MOD_AR = { text: 'نصوص', image: 'صور', file: 'ملفات', audio: 'صوت', video: 'فيديو' };
const EFFORT_AR = { minimal: 'أدنى', none: 'بدون', low: 'منخفض', medium: 'متوسط', high: 'عالي', xhigh: 'عالي جدًا', max: 'أقصى' };

const famKey = id => {
  let s = id.split('/').slice(1).join('/');
  s = s.replace(/-(20\d{6}|\d{4})$/, '');
  s = s.replace(/-(preview|exp|experimental|latest|beta|alpha)$/, '');
  s = s.replace(/-(contributor)$/, '');
  return s;
};
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const aaOf = m => {
  const a = (m.benchmarks && m.benchmarks.artificial_analysis) || {};
  const out = {};
  for (const k of Object.keys(AA_LABELS)) if (typeof a[k] === 'number') out[k.replace('_index', '')] = a[k];
  return out;
};

async function fetchModels() {
  let lastErr;
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await fetch(API, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (!j || !Array.isArray(j.data)) throw new Error('bad payload');
      return j.data;
    } catch (e) { lastErr = e; await new Promise(s => setTimeout(s, 4000 * i)); }
  }
  throw lastErr;
}

function normalize(raw) {
  const byFam = new Map();
  for (const m of raw) {
    const prov = m.id.split('/')[0];
    if (!ALLOW.has(prov)) continue;
    if (m.id.includes(':')) continue;
    const pin = Number(m.pricing && m.pricing.prompt) * 1e6;
    const pout = Number(m.pricing && m.pricing.completion) * 1e6;
    if (!(pin > 0) || !(pout > 0)) continue;
    const key = prov + '|' + famKey(m.id);
    const cur = byFam.get(key);
    if (!cur || m.created > cur.created) byFam.set(key, m);
  }
  const newest = new Map();
  for (const m of byFam.values()) {
    const prov = m.id.split('/')[0];
    if (!newest.has(prov) || m.created > newest.get(prov).created) newest.set(prov, m);
  }
  const picked = [];
  for (const m of byFam.values()) {
    const ageDays = (Date.now() / 1000 - m.created) / 86400;
    if (ageDays > MAX_AGE_DAYS) continue;
    const prov = m.id.split('/')[0];
    const isFlag = newest.get(prov).id === m.id;
    const aa = aaOf(m);
    if (aa.intelligence == null && !isFlag) continue;
    if (aa.intelligence != null && aa.intelligence < 20 && !isFlag) continue;
    const arch = m.architecture || {};
    const overrides = (m.pricing && m.pricing.overrides) || [];
    const rec = {
      slug: slugify(famKey(m.id)),
      id: m.id,
      name: String(m.name || m.id).replace(/^[^:]+:\s*/, ''),
      provider: prov,
      provider_ar: PROVIDERS[prov].ar,
      provider_url: PROVIDERS[prov].url,
      created: new Date(m.created * 1000).toISOString().slice(0, 10),
      context: Number(m.context_length) || 0,
      max_out: Number((m.top_provider && m.top_provider.max_completion_tokens) || 0),
      price_in: round6(Number(m.pricing.prompt) * 1e6),
      price_out: round6(Number(m.pricing.completion) * 1e6),
      price_cache: m.pricing.input_cache_read ? round6(Number(m.pricing.input_cache_read) * 1e6) : null,
      tiered_from: overrides.length ? Number(overrides[0].min_prompt_tokens) || null : null,
      tiered_in: overrides.length ? round6(Number(overrides[0].prompt) * 1e6) : null,
      tiered_out: overrides.length ? round6(Number(overrides[0].completion) * 1e6) : null,
      in_mod: Array.isArray(arch.input_modalities) ? arch.input_modalities : ['text'],
      out_mod: Array.isArray(arch.output_modalities) ? arch.output_modalities : ['text'],
      open_weight: !!m.is_open_weight,
      tools: (m.supported_parameters || []).includes('tools'),
      structured: (m.supported_parameters || []).includes('structured_outputs'),
      web_search: (m.supported_parameters || []).includes('web_search_options'),
      efforts: (m.reasoning && Array.isArray(m.reasoning.supported_efforts)) ? m.reasoning.supported_efforts : [],
      reasoning_mandatory: !!(m.reasoning && m.reasoning.mandatory),
      knowledge_cutoff: m.knowledge_cutoff || null,
      aa: aaOf(m),
      arena: Array.isArray(m.benchmarks && m.benchmarks.design_arena) ? m.benchmarks.design_arena : [],
      or_url: `https://openrouter.ai/${m.id}`,
    };
    picked.push(rec);
  }
  picked.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
  const seen = new Set();
  for (const r of picked) {
    let s = r.slug || slugify(r.name);
    if (seen.has(s)) s = `${slugify(r.provider)}-${s}`;
    seen.add(s);
    r.slug = s;
  }
  return picked;
}

// ---------- HTML ----------
const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
const headPart = shell.slice(0, shell.indexOf('<main'));
const footPart = shell.slice(shell.indexOf('<footer'));
const CSS = `<style>
.ai-lead{font-size:1.05rem;line-height:1.9;color:#1e293b}
.ai-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:18px 0}
.ai-grid>div{border:1px solid #e5e7eb;border-radius:12px;padding:12px;background:#fff;text-align:center}
.ai-grid b{display:block;font-size:1.15rem;color:#0f172a}
.ai-grid span{font-size:.8rem;color:#64748b}
.ai-t{width:100%;border-collapse:collapse;margin:14px 0;font-size:.95rem;background:#fff}
.ai-t th,.ai-t td{border:1px solid #cbd5e1;padding:9px 11px;text-align:right;vertical-align:top}
.ai-t th{background:#0b1530;color:#fff;font-weight:700}
.ai-t tbody tr:nth-child(even){background:#f8fafc}
.ai-t td:first-child{font-weight:700;background:rgba(14,165,233,.07);width:34%}
.ai-w{overflow-x:auto}
.ai-bar{position:relative;height:22px;border-radius:6px;background:#eef2f7;min-width:120px}
.ai-bar i{position:absolute;inset-inline-start:0;top:0;bottom:0;border-radius:6px;background:linear-gradient(90deg,#0ea5e9,#2563eb)}
.ai-bar b{position:relative;z-index:1;display:block;padding:0 8px;font-size:.82rem;line-height:22px;color:#0f172a}
.ai-list{margin:12px 0;padding-inline-start:20px;line-height:1.95}
.ai-list li{margin:4px 0}
.ai-cards{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:16px 0}
.ai-cards a{display:block;border:1px solid #e5e7eb;border-radius:12px;padding:14px;text-decoration:none;color:#0f172a;background:#fff}
.ai-cards a:hover{border-color:#0ea5e9}
.ai-cards small{display:block;color:#64748b;font-size:.82rem;margin-top:4px}
.ai-src{margin-top:26px;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e5e7eb;font-size:.86rem;color:#475569;line-height:1.8}
.ai-tools{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
.ai-tools input,.ai-tools select{padding:11px 13px;border:1px solid #e5e7eb;border-radius:12px;font:inherit;background:#fff}
.ai-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin:0 0 14px}
.ai-chip{white-space:nowrap;padding:7px 13px;border-radius:999px;border:1px solid #e5e7eb;background:#fff;font:inherit;font-weight:700;cursor:pointer;font-size:.88rem}
.ai-chip[aria-pressed=true]{background:#0f172a;color:#fff;border-color:#0f172a}
.ai-rowhide{display:none}
.ai-note{font-size:.85rem;color:#64748b;margin:8px 0 18px;line-height:1.8}
.ai-pill{display:inline-block;padding:2px 9px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:.78rem;font-weight:700;margin:0 0 0 4px}
.ai-tag{display:inline-block;padding:2px 8px;border-radius:6px;background:#f1f5f9;color:#334155;font-size:.78rem;margin:2px}
@media(max-width:700px){.ai-grid{grid-template-columns:repeat(2,1fr)}.ai-cards{grid-template-columns:1fr}.ai-t td:first-child{width:40%}.ai-hub th:nth-child(4),.ai-hub td:nth-child(4),.ai-idx th:nth-child(3),.ai-idx td:nth-child(3){display:none}}
</style>`;

function page({ title, desc, canonical, body, jsonld }) {
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${canonical}">`);
  if (!/href="\/ai\/"/.test(h)) h = h.replace('<a href="/guides/">أدلة</a>', '<a href="/ai/">ذكاء اصطناعي</a><a href="/guides/">أدلة</a>');
  if (!/js\/pwa\.js/.test(h)) h = h.replace('</head>', '<script src="/js/pwa.js" defer></script>\n</head>');
  if (!/rel="manifest"/.test(h)) h = h.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#ffffff">\n<meta name="color-scheme" content="light dark">\n</head>');
  const ld = jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : '';
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:960px;margin:0 auto">${CSS}${body}\n${ld}</div></div></main>\n` + footPart;
}
const crumb = items => `<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px">${items.map((x, i) => i ? ` › ${x[1] ? `<a href="${x[1]}">${esc(x[0])}</a>` : esc(x[0])}` : `<a href="${x[1]}">${esc(x[0])}</a>`).join('')}</nav>`;
const TG = `<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.05rem">تابع أخبار الذكاء الاصطناعي على تيليجرام</b><br><span style="font-size:.9rem;opacity:.92">كل جديد في النماذج والشركات في قناة واحدة.</span><br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:9px 24px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div>`;
const SOURCE_NOTE = (extra = '') => `<div class="ai-src"><b>المصدر ومنهجية الأرقام:</b> بيانات النماذج (السياق، الأسعار، الوسائط، الإمكانيات) من فهرس نماذج OpenRouter الذي يعرض أسعار المزوّد المعلنة، ومؤشرات الأداء من Artificial Analysis كما تنشرها نفس البيانات. الأسعار بالدولار لكل مليون توكن، وآخر تحديث ${ARD(AS_OF)}. الأسعار والأسماء بتتغير من المزوّد، والصفحة بتتحدّث تلقائيًا كل يوم.${extra ? ' ' + extra : ''}</div>`;

// ---------- model page ----------
const MOD_ORDER = ['text', 'image', 'file', 'audio', 'video'];
const modList = arr => { const a = MOD_ORDER.filter(x => arr.includes(x)).concat(arr.filter(x => !MOD_ORDER.includes(x))).map(x => MOD_AR[x] || x); return a.length > 1 ? a.slice(0, -1).join('، ') + ' و' + a[a.length - 1] : a[0] || ''; };
const median = arr => { const a = arr.filter(x => x > 0).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

function capabilities(m) {
  const out = [];
  const ins = m.in_mod.filter(x => x !== 'text');
  out.push({ t: 'المدخلات', d: ins.length ? `بيقرا ${modList(m.in_mod)} في نفس الطلب.` : 'نصوص بس.' });
  const outs = m.out_mod.filter(x => x !== 'text');
  out.push({ t: 'المخرجات', d: outs.length ? `بيرجّع نص و${modList(outs)}.` : 'بيرجّع نص.' });
  if (m.context) out.push({ t: 'حجم الطلب', d: `${arTokens(m.context)} في الطلب الواحد، يعني تقديريًا ${arNum(Math.round(m.context * 0.75 / 1000) * 1000)} كلمة (بحساب ٠٫٧٥ كلمة لكل توكن).` });
  if (m.max_out) out.push({ t: 'أقصى رد', d: `${arTokens(m.max_out)} في الرد الواحد.` });
  if (m.tools) out.push({ t: 'استدعاء الأدوات', d: 'بيدعم Function calling: تقدر توصّله بـ APIs ووظايف تنفّذها بنفسه.' });
  if (m.structured) out.push({ t: 'مخرجات منظمة', d: 'بيرجّع JSON بشكل مضمون (Structured outputs)، مناسب للربط بالأنظمة.' });
  if (m.efforts.length) out.push({ t: 'التفكير', d: `مستويات تفكير متاحة: ${m.efforts.map(e => EFFORT_AR[e] || e).join('، ')}${m.reasoning_mandatory ? ' (التفكير إجباري في النموذج ده).' : '.'}` });
  if (m.open_weight) out.push({ t: 'أوزان مفتوحة', d: 'النموذج مفتوح الأوزان: تقدر تشغّله على سيرفرك بدل ما تدفع للـAPI.' });
  if (m.web_search) out.push({ t: 'بحث على الويب', d: 'بيدعم البحث على الويب جوه الطلب نفسه.' });
  if (m.price_cache) out.push({ t: 'الكاش', d: `قراءة الجزء المتكرر من الطلب بتتكلّف ${usd(m.price_cache)} لكل مليون توكن بدل ${usd(m.price_in)}.` });
  if (m.tiered_from) out.push({ t: 'أسعار متدرجة', d: `لو الطلب عدّى ${arTokens(m.tiered_from)}، سعر الدخل يبقى ${usd(m.tiered_in)} والخروج ${usd(m.tiered_out)} لكل مليون توكن.` });
  if (m.knowledge_cutoff) out.push({ t: 'حد المعلومات', d: `بيانات تدريبه لحد ${ARD(String(m.knowledge_cutoff).slice(0, 10))}.` });
  return out;
}

function benchRows(m, all) {
  const keys = Object.keys(m.aa);
  if (!keys.length) return '';
  const maxAll = Math.max(...all.flatMap(x => Object.values(x.aa)), 1);
  const rows = keys.map(k => {
    const v = m.aa[k];
    const w = Math.max(4, Math.round((v / maxAll) * 100));
    return `<tr><td>${esc(AA_LABELS[k + '_index'] || k)}</td><td><div class="ai-bar"><i style="width:${w}%"></i><b>${AR(v)}</b></div></td></tr>`;
  }).join('');
  return `<div class="ai-w"><table class="ai-t"><thead><tr><th>المقياس</th><th>الدرجة</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function costRows(m) {
  const c = (tin, tout) => (tin / 1e6) * m.price_in + (tout / 1e6) * m.price_out;
  const rows = [
    ['محادثة قصيرة (٢٠٠٠ توكن دخل + ٥٠٠ خروج)', c(2000, 500)],
    ['١٠ آلاف محادثة زي دي في الشهر', c(2000, 500) * 10000],
    ['تلخيص ملف كبير (٢٠٠ ألف توكن دخل + ٢ ألف خروج)', c(200000, 2000)],
    ['مليون توكن دخل + مليون توكن خروج', c(1e6, 1e6)],
  ];
  return `<div class="ai-w"><table class="ai-t"><thead><tr><th>الاستخدام</th><th>التكلفة التقديرية</th></tr></thead><tbody>${rows.map(([t, v]) => `<tr><td>${t}</td><td>${usd(v)}</td></tr>`).join('')}</tbody></table></div>`;
}

function fitLines(m, all) {
  const out = [];
  const byAa = all.filter(x => x.aa.intelligence != null).sort((a, b) => b.aa.intelligence - a.aa.intelligence);
  const rank = byAa.findIndex(x => x.slug === m.slug) + 1;
  if (rank) out.push(`مؤشر ذكائه العام ${AR(m.aa.intelligence)}، والمركز ${AR(rank)} من ${AR(byAa.length)} نموذج في القسم عندهم قياس.`);
  const medIn = median(all.map(x => x.price_in));
  if (m.price_in <= medIn * 0.6) out.push(`سعره في الدخل ${usd(m.price_in)} لكل مليون توكن، أقل من وسيط القسم (${usd(medIn)}) — مناسب للاستخدام الكثيف.`);
  else if (m.price_in >= medIn * 1.6) out.push(`سعره في الدخل ${usd(m.price_in)} لكل مليون توكن، أعلى من وسيط القسم (${usd(medIn)}) — بيستحق لما المهمة تحتاج أعلى جودة.`);
  const eng = all.filter(x => x.aa.engineering != null).sort((a, b) => b.aa.engineering - a.aa.engineering);
  if (m.aa.engineering != null && eng.length > 4) {
    const eRank = eng.findIndex(x => x.slug === m.slug) + 1;
    if (eRank && eRank <= 5) out.push(`من أقوى النماذج في مؤشر الهندسة (المركز ${AR(eRank)} بدرجة ${AR(m.aa.engineering)}).`);
  }
  if (m.aa.legal != null && m.aa.legal >= 60) out.push(`درجته في مؤشر القانون ${AR(m.aa.legal)}، وده بيبان في مراجعة العقود والمستندات القانونية.`);
  if (m.context >= 1e6) out.push('سياقه فوق المليون توكن، يعني تقدر تحطّ كتب أو مستندات كاملة في طلب واحد.');
  if (m.open_weight) out.push('أوزانه مفتوحة، فتقدر تشغّله محليًا أو على سيرفرك لو عندك العتاد.');
  if (!out.length) out.push('النموذج جديد ومفيش له قياسات كفاية لحد دلوقتي، فالمقارنة هنا على المواصفات والسعر.');
  return out;
}

function nearest(m, all, n = 4) {
  const d = x => Math.abs(Math.log((x.price_in + 0.01) / (m.price_in + 0.01))) + 0.5 * Math.abs(Math.log((x.context + 1) / (m.context + 1)));
  return all.filter(x => x.slug !== m.slug).sort((a, b) => d(a) - d(b)).slice(0, n);
}

function modelPage(m, all) {
  const path_ = `/ai/models/${m.slug}/`;
  const title = `${m.name} من ${m.provider_ar}: الإمكانيات والسعر والسياق | TD بالعربي`;
  const desc = `${m.name} (${m.provider_ar}): سياق ${arTokens(m.context)}، سعر ${usd(m.price_in)} دخل و${usd(m.price_out)} خروج لكل مليون توكن${m.aa.intelligence != null ? `، ومؤشر ذكاء ${AR(m.aa.intelligence)}` : ''}. المواصفات والبنشمارك والتكلفة.`;
  const facts = `<div class="ai-grid">
<div><b>${arTokens(m.context)}</b><span>حجم السياق</span></div>
<div><b>${usd(m.price_in)}</b><span>الدخل / مليون توكن</span></div>
<div><b>${usd(m.price_out)}</b><span>الخروج / مليون توكن</span></div>
<div><b>${m.aa.intelligence != null ? AR(m.aa.intelligence) : '—'}</b><span>مؤشر الذكاء العام</span></div></div>`;
  const spec = [
    ['الشركة', `<a href="${esc(m.provider_url)}" target="_blank" rel="noopener nofollow">${esc(m.provider_ar)}</a>`],
    ['تاريخ الإصدار', ARD(m.created)],
    ['المدخلات', modList(m.in_mod)],
    ['المخرجات', modList(m.out_mod)],
    ['السياق', arTokens(m.context)],
    ['أقصى رد', m.max_out ? arTokens(m.max_out) : '—'],
    ['سعر الدخل', `${usd(m.price_in)} لكل مليون توكن`],
    ['سعر الخروج', `${usd(m.price_out)} لكل مليون توكن`],
    ['أدوات وربط', [m.tools ? 'Function calling' : '', m.structured ? 'JSON منظم' : ''].filter(Boolean).join(' + ') || 'مش مدعوم'],
    ['أوزان مفتوحة', m.open_weight ? 'أيوه' : 'لأ'],
    ['مستويات التفكير', m.efforts.length ? m.efforts.map(e => EFFORT_AR[e] || e).join('، ') : '—'],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  const caps = capabilities(m).map(c => `<li><b>${c.t}:</b> ${c.d}</li>`).join('');
  const bench = benchRows(m, all);
  const arena = m.arena.length ? `<p class="ai-note">وفي تقييم التصميم: ${m.arena.map(a => `${esc(a.category)} — المركز ${AR(a.rank)} بـ${AR(a.elo)} نقطة`).join('؛ ')}.</p>` : '';
  const near = nearest(m, all).map(x => `<a href="/ai/models/${x.slug}/"><b>${esc(x.name)}</b><small>${esc(x.provider_ar)} · ${usd(x.price_in)} دخل · ${arTokens(x.context)}</small></a>`).join('');
  const cmpLinks = (globalThis.AI_PAIRS || []).filter(p => p.includes(m.slug)).slice(0, 3)
    .map(p => { const o = all.find(x => x.slug === (p[0] === m.slug ? p[1] : p[0])); return o ? `<li><a href="/ai/compare/${p[0]}-vs-${p[1]}/">${esc(m.name)} ضد ${esc(o.name)}</a></li>` : ''; }).join('');
  const body = `${crumb([['الرئيسية', '/'], ['ذكاء اصطناعي', '/ai/'], ['النماذج', '/ai/models/'], [m.name, null]])}
<h1>${esc(m.name)} من ${esc(m.provider_ar)}: الإمكانيات والسعر والسياق</h1>
<p style="margin:0 0 10px"><span class="ai-pill">آخر تحديث: ${ARD(AS_OF)}</span><span class="ai-pill">البيانات تلقائية يوميًا</span></p>
<p class="ai-lead">${esc(m.name)} نموذج من ${esc(m.provider_ar)} صدر في ${ARD(m.created)}. سياقه ${arTokens(m.context)}، وسعره ${usd(m.price_in)} لكل مليون توكن دخل و${usd(m.price_out)} لكل مليون توكن خروج${m.aa.intelligence != null ? `، ومؤشر ذكائه العام ${AR(m.aa.intelligence)} عند Artificial Analysis` : ''}.${m.open_weight ? ' أوزانه مفتوحة ومتاح تشغيله على سيرفرك.' : ''}</p>
${facts}
<h2>المواصفات بسرعة</h2>
<div class="ai-w"><table class="ai-t"><tbody>${spec}</tbody></table></div>
<h2>بيقدر يعمل إيه؟</h2>
<ul class="ai-list">${caps}</ul>
${bench ? `<h2>البنشمارك</h2>${bench}${arena}<p class="ai-note">الأرقام من مؤشرات Artificial Analysis المنشورة مع بيانات النموذج، وبتتقاس بنفس الطريقة لكل النماذج عشان المقارنة تبقى عادلة. مؤشر الذكاء العام بيجمّع مجموعة اختبارات في درجة واحدة، والباقي كل مهارة بتتقاس لوحدها.</p>` : ''}
<h2>التكلفة على أرض الواقع</h2>
${costRows(m)}
<p class="ai-note">الحساب على سعر الدخل والخروج المعلن لكل مليون توكن، من غير خصومات أو كاش. لو الاستخدام فيه جزء متكرر كبير، سعر قراءة الكاش بيقلّل الفاتورة.</p>
<h2>يناسبك إمتى؟</h2>
<ul class="ai-list">${fitLines(m, all).map(l => `<li>${l}</li>`).join('')}</ul>
<h2>نماذج قريبة منه</h2>
<div class="ai-cards">${near}</div>
<h2>قارنه بنفسك</h2>
<p>تقدر تحط أي نموذجين جنب بعض في <a href="/ai/compare/">أداة المقارنة</a>، أو تشوف المقارنات الجاهزة:</p>
${cmpLinks ? `<ul class="ai-list">${cmpLinks}<li><a href="/ai/models/">كل النماذج في جدول واحد</a></li></ul>` : `<ul class="ai-list"><li><a href="/ai/models/">كل النماذج في جدول واحد</a></li></ul>`}
${TG}
${SOURCE_NOTE(`<br>صفحة النموذج عند المصدر: <a href="${esc(m.or_url)}" target="_blank" rel="noopener nofollow">${esc(m.id)}</a>.`)}`;
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'BreadcrumbList', itemListElement: [['الرئيسية', '/'], ['ذكاء اصطناعي', '/ai/'], ['النماذج', '/ai/models/'], [m.name, path_]].map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x[0], item: BASE + x[1] })) },
      { '@type': 'SoftwareApplication', name: m.name, applicationCategory: 'DeveloperApplication', operatingSystem: 'Web', offers: { '@type': 'Offer', price: m.price_in.toFixed(4), priceCurrency: 'USD' }, author: { '@type': 'Organization', name: m.provider_ar } },
    ],
  };
  return { html: page({ title, desc, canonical: BASE + path_, body, jsonld }), path: path_ };
}

// ---------- hub ----------
function bestBy(all, fn, filter = () => true) {
  const scored = all.map(x => ({ x, v: filter(x) ? fn(x) : null })).filter(o => Number.isFinite(o.v));
  scored.sort((a, b) => b.v - a.v);
  return scored.length ? scored[0].x : null;
}
function hubPage(all) {
  const byAa = all.filter(m => m.aa.intelligence != null).sort((a, b) => b.aa.intelligence - a.aa.intelligence);
  const top = byAa.slice(0, 10);
  const provs = new Set(all.map(m => m.provider));
  const cheapest = all.slice().sort((a, b) => a.price_in - b.price_in)[0];
  const newest = all[0];
  const rows = top.map(m => `<tr><td><a href="/ai/models/${m.slug}/"><b>${esc(m.name)}</b></a></td><td>${esc(m.provider_ar)}</td><td>${AR(m.aa.intelligence)}</td><td>${m.aa.engineering != null ? AR(m.aa.engineering) : '—'}</td><td>${arTokens(m.context)}</td><td>${usd(m.price_in)}</td></tr>`).join('');
  const bestSmart = bestBy(all, m => m.aa.intelligence);
  const bestEng = bestBy(all, m => m.aa.engineering);
  const bestLegal = bestBy(all, m => m.aa.legal);
  const bestValue = bestBy(all, m => m.aa.intelligence != null ? m.aa.intelligence / Math.max(m.price_out, 0.01) : null);
  const bigCtx = all.slice().sort((a, b) => b.context - a.context)[0];
  const card = (label, m, why) => m ? `<a href="/ai/models/${m.slug}/"><b>${esc(label)}</b><small>${esc(m.name)} · ${esc(m.provider_ar)}${why ? ' · ' + why : ''}</small></a>` : '';
  const latest = all.slice(0, 6).map(m => `<a href="/ai/models/${m.slug}/"><b>${esc(m.name)}</b><small>${esc(m.provider_ar)} · ${ARD(m.created)}</small></a>`).join('');
  const body = `${crumb([['الرئيسية', '/'], ['ذكاء اصطناعي', null]])}
<h1>الذكاء الاصطناعي: نماذج وأسعار وبنشمارك</h1>
<p style="margin:0 0 10px"><span class="ai-pill">آخر تحديث: ${ARD(AS_OF)}</span><span class="ai-pill">${arNum(all.length)} نموذج</span></p>
<p class="ai-lead">قسم الذكاء الاصطناعي في TD بالعربي بيجمع نماذج الذكاء الاصطناعي المهمة في مكان واحد: كل نموذج بإمكانياته وحجم السياق وسعره لكل مليون توكن ودرجاته في اختبارات الأداء، وكل رقم في الصفحة جاي من مصدر معلن وبيتحدّث تلقائيًا كل يوم. الفكرة إنك تقدر تقارن وتختار النموذج اللي يناسب شغلك من غير ما تلف على مواقع الشركات.</p>
<div class="ai-grid">
<div><b>${arNum(all.length)}</b><span>نموذج في القسم</span></div>
<div><b>${arNum(provs.size)}</b><span>شركة</span></div>
<div><b>${usd(cheapest.price_in)}</b><span>أرخص سعر دخل</span></div>
<div><b>${ARD(newest.created)}</b><span>أحدث إصدار</span></div>
</div>
<h2>أقوى ١٠ نماذج حسب مؤشر الذكاء العام</h2>
<div class="ai-w"><table class="ai-t ai-hub"><thead><tr><th>النموذج</th><th>الشركة</th><th>الذكاء العام</th><th>الهندسة</th><th>السياق</th><th>سعر الدخل</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="ai-note">مؤشر الذكاء العام من Artificial Analysis بيجمّع مجموعة اختبارات في درجة واحدة، والترتيب هنا على الدرجة دي بس. السعر لكل مليون توكن دخل بالدولار.</p>
<h2>أفضل نموذج لكل مهمة</h2>
<div class="ai-cards">
${card('أعلى ذكاء عام', bestSmart, bestSmart ? AR(bestSmart.aa.intelligence) + ' نقطة' : '')}
${card('أفضل قيمة مقابل السعر', bestValue, bestValue ? AR(bestValue.aa.intelligence) + ' ذكاء بسعر ' + usd(bestValue.price_out) + ' خروج' : '')}
${card('الأقوى في الهندسة', bestEng, bestEng ? AR(bestEng.aa.engineering) + ' في مؤشر الهندسة' : '')}
${card('الأقوى في القانون', bestLegal, bestLegal ? AR(bestLegal.aa.legal) + ' في مؤشر القانون' : '')}
${card('أكبر سياق', bigCtx, bigCtx ? arTokens(bigCtx.context) : '')}
${card('أرخص سعر دخل', cheapest, usd(cheapest.price_in) + ' لكل مليون توكن')}
</div>
<h2>أحدث النماذج</h2>
<div class="ai-cards">${latest}</div>
<h2>ابدأ من هنا</h2>
<ul class="ai-list">
<li><a href="/ai/models/">جدول كل النماذج</a> — تبحث وتفلتر بالشركة والسعر والذكاء.</li>
<li><a href="/ai/compare/">أداة المقارنة</a> — تحط أي نموذجين جنب بعض وتشوف الفرق في السعر والبنشمارك.</li>
<li><a href="/ai/companies/">أكبر شركات الذكاء الاصطناعي بالقيمة السوقية</a> — مين بيكسب في السوق دلوقتي، والأرقام من البورصة.</li>
<li><a href="/compare/">مقارنات الموبايلات</a> — لو اللي بتدور عليه جهاز مش نموذج.</li>
</ul>
${TG}
${SOURCE_NOTE()}`;
  const jsonld = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'الذكاء الاصطناعي — نماذج وأسعار وبنشمارك',
    url: BASE + '/ai/', isPartOf: { '@type': 'WebSite', name: 'TD بالعربي', url: BASE },
    mainEntity: { '@type': 'ItemList', numberOfItems: top.length, itemListElement: top.map((m, i) => ({ '@type': 'ListItem', position: i + 1, name: m.name, url: `${BASE}/ai/models/${m.slug}/` })) },
  };
  return page({ title: `نماذج الذكاء الاصطناعي: الأسعار والسياق والبنشمارك — محدّث ${ARD(AS_OF)} | TD بالعربي`, desc: `${arNum(all.length)} نموذج ذكاء اصطناعي من ${arNum(provs.size)} شركة: السياق والسعر لكل مليون توكن ومؤشرات الأداء، محدّثة يوميًا.`, canonical: BASE + '/ai/', body, jsonld });
}

// ---------- models index ----------
function modelsIndex(all) {
  const provs = [...new Set(all.map(m => m.provider))].sort((a, b) => all.filter(x => x.provider === b).length - all.filter(x => x.provider === a).length);
  const chips = `<button class="ai-chip" aria-pressed="true" data-p="">الكل (${AR(all.length)})</button>` + provs.map(p => `<button class="ai-chip" aria-pressed="false" data-p="${esc(p)}">${esc(PROVIDERS[p].ar)} (${AR(all.filter(x => x.provider === p).length)})</button>`).join('');
  const rows = all.map(m => `<tr class="ai-row" data-p="${esc(m.provider)}" data-q="${esc((m.name + ' ' + m.provider_ar + ' ' + m.id).toLowerCase())}" data-created="${m.created}" data-in="${m.price_in}" data-out="${m.price_out}" data-ctx="${m.context}" data-aa="${m.aa.intelligence != null ? m.aa.intelligence : -1}">
<td data-label="النموذج"><a href="/ai/models/${m.slug}/"><b>${esc(m.name)}</b></a></td>
<td data-label="الشركة">${esc(m.provider_ar)}</td>
<td data-label="الإصدار">${ARD(m.created)}</td>
<td data-label="السياق">${arTokens(m.context)}</td>
<td data-label="الدخل">${usd(m.price_in)}</td>
<td data-label="الخروج">${usd(m.price_out)}</td>
<td data-label="الذكاء">${m.aa.intelligence != null ? AR(m.aa.intelligence) : '—'}</td></tr>`).join('');
  const body = `${crumb([['الرئيسية', '/'], ['ذكاء اصطناعي', '/ai/'], ['النماذج', null]])}
<h1>كل نماذج الذكاء الاصطناعي المهمة في جدول واحد</h1>
<p style="margin:0 0 10px"><span class="ai-pill">آخر تحديث: ${ARD(AS_OF)}</span></p>
<p class="ai-lead">${arNum(all.length)} نموذج من ${arNum(provs.length)} شركة، مرتبين من الأحدث. ابحث بالاسم أو فلتر بالشركة، ورتّب بالجدول حسب السعر أو السياق أو مؤشر الذكاء. دوس على أي نموذج تشوف إمكانياته وتكلفته ومقارنته بغيره.</p>
<div class="ai-tools">
<input id="aiQ" type="search" placeholder="دوّر على نموذج…" aria-label="بحث في النماذج">
<select id="aiSort" aria-label="ترتيب">
<option value="created">الأحدث أولًا</option>
<option value="aa">أعلى مؤشر ذكاء</option>
<option value="in">أرخص سعر دخل</option>
<option value="out">أرخص سعر خروج</option>
<option value="ctx">أكبر سياق</option>
</select></div>
<div class="ai-chips" id="aiChips">${chips}</div>
<p id="aiCount" style="font-weight:700;color:#475569">${AR(all.length)} نموذج</p>
<div class="ai-w"><table class="ai-t ai-idx" id="aiTable"><thead><tr><th>النموذج</th><th>الشركة</th><th>الإصدار</th><th>السياق</th><th>الدخل</th><th>الخروج</th><th>الذكاء</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="ai-note" id="aiEmpty" style="display:none">مفيش نتائج مطابقة. جرّب اسم تاني.</p>
<script>
(function(){
var rows=[].slice.call(document.querySelectorAll('.ai-row')),q=document.getElementById('aiQ'),sort=document.getElementById('aiSort'),cnt=document.getElementById('aiCount'),empty=document.getElementById('aiEmpty'),prov='',tb=document.querySelector('#aiTable tbody');
function apply(){
 var term=(q.value||'').trim().toLowerCase(),shown=0;
 rows.forEach(function(r){var on=(!prov||r.getAttribute('data-p')===prov)&&(!term||r.getAttribute('data-q').indexOf(term)>-1);r.classList.toggle('ai-rowhide',!on);if(on)shown++;});
 cnt.textContent=shown+' نموذج';empty.style.display=shown?'none':'block';
}
function doSort(){
 var k=sort.value,f=function(r){return parseFloat(r.getAttribute('data-'+k))||0};
 var sorted=rows.slice().sort(function(a,b){return k==='created'?f(b)-f(a):(k==='ctx'||k==='aa')?f(b)-f(a):f(a)-f(b)});
 sorted.forEach(function(r){tb.appendChild(r)});
}
document.querySelectorAll('.ai-chip').forEach(function(c){c.addEventListener('click',function(){prov=c.getAttribute('data-p')||'';document.querySelectorAll('.ai-chip').forEach(function(x){x.setAttribute('aria-pressed',x===c?'true':'false')});apply();});});
q.addEventListener('input',apply);sort.addEventListener('change',doSort);apply();
})();
</script>
${TG}
${SOURCE_NOTE()}`;
  return page({ title: `جدول نماذج الذكاء الاصطناعي: السعر والسياق — ${arNum(all.length)} نموذج | TD بالعربي`, desc: `جدول بكل نماذج الذكاء الاصطناعي المهمة: الشركة، تاريخ الإصدار، حجم السياق، سعر الدخل والخروج لكل مليون توكن، ومؤشر الذكاء. محدّث ${ARD(AS_OF)}.`, canonical: BASE + '/ai/models/', body });
}

// ---------- compare ----------
function comparePair(a, b, all) {
  const row = (label, va, vb, better) => `<tr><td>${label}</td><td${better === 'a' ? ' style="background:#ecfdf5;font-weight:700"' : ''}>${va}</td><td${better === 'b' ? ' style="background:#ecfdf5;font-weight:700"' : ''}>${vb}</td></tr>`;
  const cheaper = a.price_out <= b.price_out ? 'a' : 'b';
  const bigger = a.context >= b.context ? 'a' : 'b';
  const smarter = (a.aa.intelligence || 0) >= (b.aa.intelligence || 0) ? 'a' : 'b';
  const newer = a.created >= b.created ? 'a' : 'b';
  const benchKeys = [...new Set([...Object.keys(a.aa), ...Object.keys(b.aa)])];
  const bench = benchKeys.map(k => {
    const va = a.aa[k], vb = b.aa[k];
    const best = (va != null && vb != null) ? (va >= vb ? 'a' : 'b') : '';
    return row(AA_LABELS[k + '_index'] || k, va != null ? AR(va) : '—', vb != null ? AR(vb) : '—', best);
  }).join('');
  const cap = m => `${modList(m.in_mod)} ← ${modList(m.out_mod)}`;
  const specs = [
    row('الشركة', esc(a.provider_ar), esc(b.provider_ar)),
    row('تاريخ الإصدار', ARD(a.created), ARD(b.created), newer),
    row('السياق', arTokens(a.context), arTokens(b.context), bigger),
    row('أقصى رد', a.max_out ? arTokens(a.max_out) : '—', b.max_out ? arTokens(b.max_out) : '—'),
    row('سعر الدخل / مليون', usd(a.price_in), usd(b.price_in), a.price_in <= b.price_in ? 'a' : 'b'),
    row('سعر الخروج / مليون', usd(a.price_out), usd(b.price_out), cheaper),
    row('المدخلات ← المخرجات', cap(a), cap(b)),
    row('أدوات وJSON', [a.tools ? 'أدوات' : '', a.structured ? 'JSON' : ''].filter(Boolean).join(' + ') || 'لأ', [b.tools ? 'أدوات' : '', b.structured ? 'JSON' : ''].filter(Boolean).join(' + ') || 'لأ'),
    row('أوزان مفتوحة', a.open_weight ? 'أيوه' : 'لأ', b.open_weight ? 'أيوه' : 'لأ'),
  ].join('');
  const cost = (m, tin, tout) => (tin / 1e6) * m.price_in + (tout / 1e6) * m.price_out;
  const costs = [
    row('محادثة قصيرة (٢٠٠٠ دخل + ٥٠٠ خروج)', usd(cost(a, 2000, 500)), usd(cost(b, 2000, 500)), cost(a, 2000, 500) <= cost(b, 2000, 500) ? 'a' : 'b'),
    row('تلخيص ٢٠٠ ألف توكن', usd(cost(a, 200000, 2000)), usd(cost(b, 200000, 2000)), cost(a, 200000, 2000) <= cost(b, 200000, 2000) ? 'a' : 'b'),
    row('١٠ آلاف محادثة شهريًا', usd(cost(a, 2000, 500) * 10000), usd(cost(b, 2000, 500) * 10000), cost(a, 2000, 500) <= cost(b, 2000, 500) ? 'a' : 'b'),
  ].join('');
  const winner = (x, y) => x === 'a' ? a : b;
  const diff = pct(Math.max(a.price_out, b.price_out), Math.min(a.price_out, b.price_out));
  const lines = [];
  if (a.price_out === b.price_out) lines.push(`سعر الخروج متساوي عند الاتنين: ${usd(a.price_out)} لكل مليون توكن، وكذلك سعر الدخل ${usd(a.price_in)}.`);
  else lines.push(`${esc(winner(cheaper, 0).name)} أرخص في الخروج بـ${AR(Math.abs(diff))}% (${usd(Math.min(a.price_out, b.price_out))} مقابل ${usd(Math.max(a.price_out, b.price_out))} لكل مليون توكن).`);
  if (a.aa.intelligence != null && b.aa.intelligence != null) {
    const hi = a.aa.intelligence >= b.aa.intelligence ? a : b, lo = hi === a ? b : a;
    lines.push(`في مؤشر الذكاء العام ${esc(hi.name)} أعلى ب${AR(Math.abs(hi.aa.intelligence - lo.aa.intelligence))} نقطة (${AR(hi.aa.intelligence)} مقابل ${AR(lo.aa.intelligence)}).`);
  }
  lines.push(a.context === b.context ? `السياق متساوي عند الاتنين: ${arTokens(a.context)}.` : `${esc(bigger === 'a' ? a.name : b.name)} عنده سياق أكبر (${arTokens(Math.max(a.context, b.context))} مقابل ${arTokens(Math.min(a.context, b.context))}).`);
  if (newer === 'a' ? a.created !== b.created : a.created !== b.created) lines.push(`${esc(winner(newer, 0).name)} أحدث إصدار (${ARD(winner(newer, 0).created)}).`);
  const body = `${crumb([['الرئيسية', '/'], ['ذكاء اصطناعي', '/ai/'], ['مقارنات', '/ai/compare/'], [`${a.name} ضد ${b.name}`, null]])}
<h1>مقارنة ${esc(a.name)} و${esc(b.name)}: السعر والسياق والبنشمارك</h1>
<p style="margin:0 0 10px"><span class="ai-pill">آخر تحديث: ${ARD(AS_OF)}</span></p>
<p class="ai-lead">${esc(a.name)} من ${esc(a.provider_ar)} ضد ${esc(b.name)} من ${esc(b.provider_ar)}. الاتنين في نفس ساحة المنافسة، والمقارنة هنا على أرقام معلنة بس: السعر لكل مليون توكن، حجم السياق، الإمكانيات، ومؤشرات الأداء. ${lines[0]}</p>
<h2>المواصفات جنب بعض</h2>
<div class="ai-w"><table class="ai-t"><thead><tr><th></th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead><tbody>${specs}</tbody></table></div>
${bench ? `<h2>البنشمارك</h2><div class="ai-w"><table class="ai-t"><thead><tr><th>المقياس</th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead><tbody>${bench}</tbody></table></div>` : ''}
<h2>التكلفة على أرض الواقع</h2>
<div class="ai-w"><table class="ai-t"><thead><tr><th>الاستخدام</th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead><tbody>${costs}</tbody></table></div>
<h2>الخلاصة</h2>
<ul class="ai-list">${lines.map(l => `<li>${l}</li>`).join('')}</ul>
<p>التفاصيل الكاملة لكل نموذج لوحده: <a href="/ai/models/${a.slug}/">${esc(a.name)}</a> و<a href="/ai/models/${b.slug}/">${esc(b.name)}</a>. وتقدر تقارن أي نموذجين تانيين من <a href="/ai/compare/">أداة المقارنة</a>.</p>
${TG}
${SOURCE_NOTE()}`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'WebPage', name: `مقارنة ${a.name} و${b.name}`, url: `${BASE}/ai/compare/${a.slug}-vs-${b.slug}/` };
  return { html: page({ title: `${a.name} ضد ${b.name}: السعر والسياق والبنشمارك | TD بالعربي`, desc: `مقارنة بين ${a.name} و${b.name}: ${usd(a.price_in)} و${usd(b.price_in)} لكل مليون توكن دخل، سياق ${arTokens(a.context)} و${arTokens(b.context)}، ومؤشرات الأداء.`, canonical: `${BASE}/ai/compare/${a.slug}-vs-${b.slug}/`, body, jsonld }), path: `/ai/compare/${a.slug}-vs-${b.slug}/` };
}

function compareHub(all, pairs) {
  const data = all.map(m => ({ s: m.slug, n: m.name, p: m.provider_ar, c: m.created, ctx: m.context, mo: m.max_out, i: m.price_in, o: m.price_out, aa: m.aa, t: m.tools, j: m.structured, ow: m.open_weight, in: m.in_mod, out: m.out_mod }));
  const opts = all.map(m => `<option value="${esc(m.slug)}">${esc(m.name)} — ${esc(m.provider_ar)}</option>`).join('');
  const list = pairs.map(([x, y]) => { const A = all.find(m => m.slug === x), B = all.find(m => m.slug === y); return A && B ? `<li><a href="/ai/compare/${x}-vs-${y}/">${esc(A.name)} ضد ${esc(B.name)}</a></li>` : ''; }).join('');
  const body = `${crumb([['الرئيسية', '/'], ['ذكاء اصطناعي', '/ai/'], ['مقارنات', null]])}
<h1>قارن بين أي نموذجين من نماذج الذكاء الاصطناعي</h1>
<p class="ai-lead">اختار نموذجين من القايمتين وتشوف المقارنة كاملة: السعر لكل مليون توكن، السياق، الإمكانيات، مؤشرات الأداء، وتكلفة استخدام حقيقي بالأرقام. كل الأرقام من بيانات المزوّدين ومؤشرات Artificial Analysis، ومفيش درجة من عندنا.</p>
<div class="ai-tools">
<select id="aiA" aria-label="النموذج الأول">${opts}</select>
<select id="aiB" aria-label="النموذج التاني">${opts}</select>
</div>
<div id="aiOut"></div>
<h2>مقارنات جاهزة</h2>
<ul class="ai-list">${list}<li><a href="/ai/models/">كل النماذج في جدول واحد</a></li></ul>
<script>
var AI=${JSON.stringify(data)};
(function(){
var A=document.getElementById('aiA'),B=document.getElementById('aiB'),O=document.getElementById('aiOut');
var AR=function(n){return String(n).replace(/[0-9]/g,function(d){return '٠١٢٣٤٥٦٧٨٩'[d]})};
var U=function(x){var a=Math.abs(x),dp=a>=1?2:a>=0.01?3:4,s=x.toFixed(dp).replace(/0+$/,'').replace(/\\.$/,'').replace('.','٫');return AR(s)+' $'};
var T=function(n){return n>=1e6?AR((n/1e6).toFixed(n%1e6?2:0))+' مليون توكن':n>=1000?AR(Math.round(n/1000))+' ألف توكن':AR(n)+' توكن'};
var L={'intelligence':'مؤشر الذكاء العام','coding':'البرمجة','agentic':'المهام الوكيلة','multilingual':'تعدد اللغات','engineering':'الهندسة','finance_and_accounting':'المال والمحاسبة','strategy_and_ops':'الاستراتيجية والعمليات','legal':'القانون','healthcare_and_medical':'الطب والصحة','economics':'الاقتصاد','cyber':'الأمن السيبراني','decision':'اتخاذ القرار','openness':'الانفتاح'};
var MOD={text:'نصوص',image:'صور',file:'ملفات',audio:'صوت',video:'فيديو'};
function find(s){for(var i=0;i<AI.length;i++)if(AI[i].s===s)return AI[i];return null}
function mods(a){return a.map(function(x){return MOD[x]||x}).join('، ')}
function render(){
 var a=find(A.value),b=find(B.value);if(!a||!b)return;
 var c=function(m,i,o){return (i/1e6)*m.i+(o/1e6)*m.o};
 var rows=[['الشركة',a.p,b.p],['تاريخ الإصدار',AR(a.c),AR(b.c)],['السياق',T(a.ctx),T(b.ctx)],['أقصى رد',a.mo?T(a.mo):'—',b.mo?T(b.mo):'—'],['سعر الدخل / مليون',U(a.i),U(b.i)],['سعر الخروج / مليون',U(a.o),U(b.o)],['المدخلات',mods(a.in),mods(b.in)],['المخرجات',mods(a.out),mods(b.out)],['أدوات',a.t?'أيوه':'لأ',b.t?'أيوه':'لأ'],['JSON منظم',a.j?'أيوه':'لأ',b.j?'أيوه':'لأ'],['أوزان مفتوحة',a.ow?'أيوه':'لأ',b.ow?'أيوه':'لأ'],['محادثة قصيرة (٢٠٠٠+٥٠٠)',U(c(a,2000,500)),U(c(b,2000,500))],['١٠ آلاف محادثة شهريًا',U(c(a,2000,500)*10000),U(c(b,2000,500)*10000)],['تلخيص ٢٠٠ ألف توكن',U(c(a,200000,2000)),U(c(b,200000,2000))]];
 Object.keys(L).forEach(function(k){var va=a.aa[k],vb=b.aa[k];if(va!=null||vb!=null)rows.push([L[k],va!=null?AR(va):'—',vb!=null?AR(vb):'—']);});
 var h='<div class="ai-w"><table class="ai-t"><thead><tr><th></th><th>'+a.n+'</th><th>'+b.n+'</th></tr></thead><tbody>';
 rows.forEach(function(r){h+='<tr><td>'+r[0]+'</td><td>'+r[1]+'</td><td>'+r[2]+'</td></tr>'});
 h+='</tbody></table></div><p class="ai-note">الأرقام من بيانات المزوّدين ومن مؤشرات Artificial Analysis، والسعر بالدولار لكل مليون توكن. صفحة كل نموذج: <a href="/ai/models/'+a.s+'/">'+a.n+'</a> — <a href="/ai/models/'+b.s+'/">'+b.n+'</a>.</p>';
 O.innerHTML=h;
 var u=new URL(location.href);u.searchParams.set('a',a.s);u.searchParams.set('b',b.s);history.replaceState(null,'',u);
}
A.addEventListener('change',render);B.addEventListener('change',render);
var q=new URL(location.href).searchParams;
if(q.get('a'))A.value=q.get('a');if(q.get('b'))B.value=q.get('b');
if(A.value===B.value&&AI.length>1)B.value=AI[1].s;
render();
})();
</script>
${SOURCE_NOTE()}`;
  return page({ title: 'مقارنة نماذج الذكاء الاصطناعي: السعر والبنشمارك | TD بالعربي', desc: 'أداة مقارنة بين أي نموذجين ذكاء اصطناعي: السعر لكل مليون توكن، السياق، الإمكانيات، ومؤشرات الأداء من مصادر معلنة.', canonical: BASE + '/ai/compare/', body });
}

// ---------- main ----------
const args = process.argv.slice(2);
let all;
if (args.includes('--fetch')) {
  const raw = await fetchModels();
  const fresh = normalize(raw);
  const prev = rj(DATA, { models: [] });
  if (fresh.length < MIN_MODELS) { console.error(`[ai] only ${fresh.length} models selected (< ${MIN_MODELS}) - refusing to overwrite`); process.exit(1); }
  if (prev.models && prev.models.length && fresh.length < prev.models.length * 0.6) { console.error(`[ai] model count dropped ${prev.models.length} -> ${fresh.length} - source looks broken, keeping last good data`); process.exit(1); }
  all = fresh;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA, JSON.stringify({ as_of: AS_OF, fetched_at: new Date().toISOString(), source: { models: API, benchmarks: 'Artificial Analysis (as published in the model data)' }, models: all }, null, 1) + '\n');
  console.log(`[ai] fetched ${raw.length} models, kept ${all.length}`);
} else {
  all = rj(DATA, { models: [] }).models || [];
}
if (!all.length) { console.error('[ai] no model data'); process.exit(1); }

if (args.includes('--check')) {
  const aa = all.filter(m => m.aa.intelligence != null).length;
  console.log(JSON.stringify({ ok: all.length >= MIN_MODELS, models: all.length, with_benchmarks: aa, providers: new Set(all.map(m => m.provider)).size, newest: all[0] && all[0].id, cheapest_in: Math.min(...all.map(m => m.price_in)) }));
  process.exit(0);
}

if (args.includes('--build')) {
  const top = all.filter(m => m.aa.intelligence != null).sort((a, b) => b.aa.intelligence - a.aa.intelligence).slice(0, 10);
  const pairs = [];
  for (let i = 0; i < top.length - 1; i++) pairs.push([top[i].slug, top[i + 1].slug]); // الجيران في الترتيب
  for (let i = 2; i < 6; i++) pairs.push([top[0].slug, top[i].slug]);                   // الأول ضد أقرب منافسيه
  globalThis.AI_PAIRS = pairs;
  const urls = ['/ai/', '/ai/models/', '/ai/compare/'];
  // نبدأ من نضيف: صفحة نموذج أو مقارنة اتشالت من القايمة مينفعش تفضل حية في الفولدر
  fs.rmSync('ai/models', { recursive: true, force: true });
  fs.rmSync('ai/compare', { recursive: true, force: true });
  fs.mkdirSync('ai/models', { recursive: true });
  fs.mkdirSync('ai/compare', { recursive: true });
  fs.writeFileSync('ai/index.html', hubPage(all));
  fs.writeFileSync('ai/models/index.html', modelsIndex(all));
  for (const m of all) {
    const { html, path: p } = modelPage(m, all);
    fs.mkdirSync('.' + p, { recursive: true });
    fs.writeFileSync('.' + p + 'index.html', html);
    urls.push(p);
  }
  fs.writeFileSync('ai/compare/index.html', compareHub(all, pairs));
  for (const [x, y] of pairs) {
    const A = all.find(m => m.slug === x), B = all.find(m => m.slug === y);
    if (!A || !B) continue;
    const { html, path: p } = comparePair(A, B, all);
    fs.mkdirSync('.' + p, { recursive: true });
    fs.writeFileSync('.' + p + 'index.html', html);
    urls.push(p);
  }
  // صفحات /ai/companies/ بتتبني بسكربت تاني: بنحتفظ بيها بدل ما نمسحها من السايت ماب كل يوم.
  const pagesFile = path.join(DATA_DIR, 'pages.json');
  const other = rj(pagesFile, []).filter(p => typeof p === 'string' && p.startsWith('/ai/companies'));
  fs.writeFileSync(pagesFile, JSON.stringify([...urls, ...other], null, 1) + '\n');
  console.log(`[ai] built /ai/ hub, ${all.length} model pages, ${pairs.length} comparisons`);
}
