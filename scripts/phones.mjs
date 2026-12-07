// Phone pages: price ranges (Egypt/Saudi/UAE) from retailer data + official specs. Usage: node scripts/phones.mjs --prices | --build
// Prices: light requests (1 s pause), identified bot UA, robots-allowed URLs only (product pages / public product JSON / sitemaps). Retailer names stay in data/phones/prices.json (internal), never on pages.
import fs from 'fs';
const UA = 'Mozilla/5.0 (compatible; TDArabi Bot/2.0; +https://td-arabi.com)';
const BASE = 'https://td-arabi.com';
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
// Sanity: drop repeated-digit sentinel prices (e.g. 111111) and outliers far from the median of the same product's variants.
const sane = arr => { let v = arr.filter(x => !/^(\d)\1{3,}$/.test(String(Math.round(x)))); if (v.length >= 3) { const s = [...v].sort((a, b) => a - b), med = s[Math.floor(s.length / 2)]; v = v.filter(x => x <= med * 2.2 && x >= med / 2.2); } return v; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
const site = rj('data/site.json', {});
const models = rj('data/phones/models.json', []);
const today = new Date(Date.now() + 2 * 36e5).toISOString().slice(0, 10); // Cairo date (approx, UTC+2)

async function priceOne(spec) {
  if (spec.type === 'dream2000') {
    const j = JSON.parse(await get(`https://dream2000.com/products/${spec.handle}.js`));
    const v = sane((j.variants || []).filter(x => x.available).map(x => x.price / 100).filter(x => x > 1000));
    if (!v.length) return null;
    return { currency: 'EGP', min: Math.min(...v), max: Math.max(...v), n: v.length, source: 'dream2000.com' };
  }
  if (spec.type === 'dubaiphone') {
    const h = await get(`https://dubaiphone.ae/phones/${spec.path}`);
    for (const m of h.matchAll(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
      let d; try { d = JSON.parse(m[1]); } catch { continue; }
      for (const g of (d['@graph'] || [d])) if (g['@type'] === 'Product' && g.offers && /InStock/.test(g.offers.availability || '')) {
        const o = g.offers, lo = +(o.lowPrice ?? o.price), hi = +(o.highPrice ?? o.price);
        if (lo > 0 && hi >= lo) return { currency: 'AED', min: lo, max: hi, n: o.offerCount || 1, source: 'dubaiphone.ae' };
      }
    }
    return null;
  }
  if (spec.type === 'extra') {
    const v = [];
    for (const u of spec.urls) {
      try {
        const h = await get(u);
        for (const m of h.matchAll(/application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
          let d; try { d = JSON.parse(m[1]); } catch { continue; }
          const o = d.offers; if (d['@type'] === 'Product' && o && /InStock/.test(o.availability || '') && +o.price > 0) { v.push(+o.price); break; }
        }
      } catch {}
      await sleep(1000);
    }
    if (!v.length) return null;
    v.splice(0, v.length, ...sane(v)); if (!v.length) return null;
    return { currency: 'SAR', min: Math.min(...v), max: Math.max(...v), n: v.length, source: 'extra.com' };
  }
  return null;
}

async function prices() {
  const out = rj('data/phones/prices.json', { as_of: today, models: {} });
  out.as_of = today;
  for (const m of models) {
    out.models[m.slug] = out.models[m.slug] || {};
    for (const [cc, spec] of Object.entries(m.prices || {})) {
      let r = null;
      try { r = await priceOne(spec); } catch (e) { console.error('price fail', m.slug, cc, e.message); r = undefined; }
      if (r === undefined) continue; // fetch error: keep previous record (its own date shows its age)
      if (r) out.models[m.slug][cc] = { ...r, date: today }; else delete out.models[m.slug][cc]; // no in-stock data: country skipped
      await sleep(1000);
    }
  }
  fs.writeFileSync('data/phones/prices.json', JSON.stringify(out, null, 1) + '\n');
  console.log(JSON.stringify(out.models));
}

// ---------- pages ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const AR = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const fmt = n => new Intl.NumberFormat('en-US').format(n);
const CT = { EG: ['مصر', 'جنيه مصري'], SA: ['السعودية', 'ريال سعودي'], AE: ['الإمارات', 'درهم إماراتي'] };
const shell = fs.readFileSync('category/gaming/index.html', 'utf8');
const headPart = shell.slice(0, shell.indexOf('<main'));
const footPart = shell.slice(shell.indexOf('<footer'));
function page({ title, desc, path, body }) {
  let h = headPart
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${BASE}${path}">`)
    .replace(/<meta property="og:title"[^>]*><meta property="og:url"[^>]*>/, `<meta property="og:title" content="${esc(title)}"><meta property="og:url" content="${BASE}${path}">`);
  // PWA + dark-mode bootstrap, kept here so a shell change can never drop it from phone pages
  if (!/js\/pwa\.js/.test(h)) h = h.replace('</head>', '<script src="/js/pwa.js" defer></script>\n</head>');
  if (!/rel="manifest"/.test(h)) h = h.replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#ffffff">\n<meta name="color-scheme" content="light dark">\n</head>');
  return h + `<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:900px;margin:0 auto">${body}<div style="margin:26px 0;padding:18px;border-radius:12px;background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;text-align:center"><b style="font-size:1.1rem">📲 تابع أسعار الهواتف وأخبارها على تيليجرام</b><br><span style="font-size:.92rem;opacity:.92">أسعار محدثة وأحدث الإطلاقات في قناة واحدة.</span><br><a href="${(site.telegram_links && site.telegram_links.phones) || 'https://t.me/TDArabi_News'}" target="_blank" rel="noopener" style="display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:10px 26px;border-radius:8px;margin-top:8px">انضم للقناة مجانًا</a></div></div></div></main>\n` + footPart;
}
const CSS = `<style>.pt{width:100%;border-collapse:collapse;margin:14px 0;font-size:1rem}.pt th,.pt td{border:1px solid #cbd5e1;padding:10px;text-align:right;vertical-align:top}.pt th{background:#0b1530;color:#fff}.pt td:first-child{font-weight:700;background:rgba(14,165,233,.08);width:26%}.pn{font-size:.85rem;color:#64748b;margin:6px 0 18px}.pw{overflow-x:auto}</style>`;
const SPEC_ROWS = [['screen', 'الشاشة'], ['chip', 'المعالج'], ['ram', 'الرام'], ['storage', 'السعات'], ['camera', 'الكاميرا الخلفية'], ['front', 'الكاميرا الأمامية'], ['battery', 'البطارية'], ['charging', 'الشحن'], ['weight', 'الوزن'], ['thickness', 'السماكة'], ['water', 'مقاومة الماء'], ['os', 'النظام']];
const priceCell = (p, cc) => !p ? '<span style="color:#64748b">لا توجد بيانات موثوقة حاليًا</span>' : (p.min === p.max ? `${AR(fmt(p.min))} ${CT[cc][1]}` : `يتراوح من ${AR(fmt(p.min))} إلى ${AR(fmt(p.max))} ${CT[cc][1]}`);
const ARD = d => { const [y, m, dd] = d.split('-').map(Number); return AR(dd) + ' ' + ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'][m - 1] + ' ' + AR(y); };
const NOTE = d => `<p class="pn">الأسعار من متجر رئيسي في كل بلد، بتاريخ ${ARD(d)}، وهي تتغير حسب السعة واللون والعروض. تحقق من سعر الشراء النهائي قبل الدفع. المواصفات من الصفحة الرسمية للشركة المصنعة وقد تختلف بين الأسواق.</p>`;
const priceTable = (pr) => `<div class="pw"><table class="pt"><thead><tr><th>البلد</th><th>السعر</th></tr></thead><tbody>${['EG', 'SA', 'AE'].map(cc => `<tr><td>${CT[cc][0]}</td><td>${priceCell(pr?.[cc], cc)}</td></tr>`).join('')}</tbody></table></div>`;

function phonePage(m, prices, related) {
  const pr = prices.models[m.slug] || {};
  const n = m.name_ar;
  const ranges = ['EG', 'SA', 'AE'].filter(c => pr[c]).map(c => `${CT[c][0]}: ${priceCell(pr[c], c).replace(/<[^>]+>/g, '')}`).join('، ');
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › ${esc(n)}</nav>
<h1>سعر ومواصفات ${esc(n)} في مصر والسعودية والإمارات</h1>
<p>${esc(n)} (${esc(m.name_en)}) من ${esc(m.brand)}، أُطلق في ${esc(m.launch)}. ${ranges ? `أسعاره الحالية: ${esc(ranges)}.` : ''}</p>
<h2>السعر في مصر والسعودية والإمارات</h2>${priceTable(pr)}${NOTE(prices.as_of)}
<h2>المواصفات</h2><div class="pw"><table class="pt"><tbody>${SPEC_ROWS.map(([k, l]) => `<tr><td>${l}</td><td>${esc(m.specs[k] || '—')}</td></tr>`).join('')}</tbody></table></div>
<p class="pn">المصدر: <a href="${esc(m.specs_source)}" rel="nofollow noopener" target="_blank">${esc(m.specs_source_name)}</a>، تمت المراجعة ${ARD(m.specs_checked)}.</p>
${related.cmp.length ? `<h2>مقارنات</h2><ul>${related.cmp.map(c => `<li><a href="${c.path}">${esc(c.title)}</a></li>`).join('')}</ul>` : ''}
${related.news.length ? `<h2>آخر الأخبار</h2><ul>${related.news.map(a => `<li><a href="${esc(a.url)}">${esc(a.title)}</a></li>`).join('')}</ul>` : ''}`;
  return page({ title: `سعر ومواصفات ${n} في مصر والسعودية والإمارات | TD بالعربي`, desc: `سعر ${n} في مصر والسعودية والإمارات بتاريخ ${ARD(prices.as_of)} مع المواصفات الكاملة من الشركة المصنعة.`, path: `/phones/${m.slug}/`, body });
}

function verdict(a, b) {
  const num = (s, re) => { const x = String(s || '').match(re); return x ? +x[1] : null; };
  const out = [];
  const wa = num(a.specs.weight, /(\d+)/), wb = num(b.specs.weight, /(\d+)/);
  if (wa && wb && wa !== wb) out.push(`الأخف وزنًا: ${(wa < wb ? a : b).name_ar} (${wa < wb ? wa : wb} جرام مقابل ${wa < wb ? wb : wa} جرام).`);
  const ta = num(a.specs.thickness, /([\d.]+)/), tb = num(b.specs.thickness, /([\d.]+)/);
  if (ta && tb && ta !== tb) out.push(`الأنحف: ${(ta < tb ? a : b).name_ar} (${ta < tb ? ta : tb} مم مقابل ${ta < tb ? tb : ta} مم).`);
  return out;
}
function comparePage(a, b, prices) {
  const pa = prices.models[a.slug] || {}, pb = prices.models[b.slug] || {};
  const v = verdict(a, b);
  const path = `/compare/${a.slug}-vs-${b.slug}/`;
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › <a href="/compare/">مقارنات</a> › مقارنة</nav>
<h1>مقارنة ${esc(a.name_ar)} مع ${esc(b.name_ar)}: المواصفات والسعر</h1>
<p>مقارنة بين <a href="/phones/${a.slug}/">${esc(a.name_ar)}</a> و<a href="/phones/${b.slug}/">${esc(b.name_ar)}</a> من حيث الشاشة والمعالج والكاميرا والبطارية والسعر في مصر والسعودية والإمارات. المواصفات من الصفحات الرسمية للشركتين.</p>
<h2>جدول المقارنة</h2><div class="pw"><table class="pt"><thead><tr><th></th><th>${esc(a.name_ar)}</th><th>${esc(b.name_ar)}</th></tr></thead><tbody>${SPEC_ROWS.map(([k, l]) => `<tr><td>${l}</td><td>${esc(a.specs[k] || '—')}</td><td>${esc(b.specs[k] || '—')}</td></tr>`).join('')}${['EG', 'SA', 'AE'].map(cc => `<tr><td>السعر في ${CT[cc][0]}</td><td>${priceCell(pa[cc], cc)}</td><td>${priceCell(pb[cc], cc)}</td></tr>`).join('')}</tbody></table></div>${NOTE(prices.as_of)}
${v.length ? `<h2>أبرز الفروق</h2><ul>${v.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<p class="pn">المصادر: <a href="${esc(a.specs_source)}" rel="nofollow noopener" target="_blank">${esc(a.specs_source_name)}</a> · <a href="${esc(b.specs_source)}" rel="nofollow noopener" target="_blank">${esc(b.specs_source_name)}</a></p>`;
  return { path, title: `مقارنة ${a.name_ar} مع ${b.name_ar}: المواصفات والسعر`, html: page({ title: `مقارنة ${a.name_ar} مع ${b.name_ar}: المواصفات والسعر | TD بالعربي`, desc: `مقارنة ${a.name_en} و${b.name_en}: الشاشة والمعالج والكاميرا والبطارية والسعر في مصر والسعودية والإمارات.`, path, body }) };
}

const priceSummary = (pr) => ['EG', 'SA', 'AE'].filter(c => pr && pr[c])
  .map(c => `${CT[c][0]}: ${pr[c].min === pr[c].max ? AR(fmt(pr[c].min)) : 'من ' + AR(fmt(pr[c].min)) + ' إلى ' + AR(fmt(pr[c].max))} ${CT[c][1]}`).join(' · ');

function hubPhonesPage(prices, cmps) {
  const rows = models.map(m => {
    const pr = prices.models[m.slug] || {};
    const sum = priceSummary(pr);
    return `<tr><td><a href="/phones/${m.slug}/"><strong>${esc(m.name_ar)}</strong></a><div class="pn" style="margin:2px 0 0">${esc(m.name_en)} · ${esc(m.launch)}</div></td><td>${sum ? esc(sum) : '<span style="color:#64748b">لا توجد بيانات موثوقة حاليًا</span>'}</td></tr>`;
  }).join('');
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/category/phones/">هواتف ذكية</a> › دليل الهواتف</nav>
<h1>دليل الهواتف الذكية: الأسعار والمواصفات في مصر والسعودية والإمارات</h1>
<p>صفحات مخصصة لكل هاتف: المواصفات الكاملة من الصفحة الرسمية للشركة المصنعة، ونطاق السعر الحالي في مصر والسعودية والإمارات، ومقارنات مباشرة بين الهواتف المتقاربة في الفئة.</p>
<p style="margin:14px 0;padding:14px 16px;border-radius:12px;background:#f1f5f9;border-right:4px solid #c62828"><b>أسعار الموبايلات في مصر:</b> جدول يومي بأسعار كل موديل وسعته في المتاجر الرسمية — <a href="/prices/">افتح جدول الأسعار</a></p>
<h2>الهواتف في الدليل</h2><div class="pw"><table class="pt"><thead><tr><th>الهاتف</th><th>نطاق السعر</th></tr></thead><tbody>${rows}</tbody></table></div>${NOTE(prices.as_of)}
${cmps.length ? `<h2>مقارنات مباشرة</h2><ul>${cmps.map(c => `<li><a href="${c.path}">${esc(c.title)}</a></li>`).join('')}</ul>` : ''}`;
  return page({ title: 'أسعار ومواصفات الهواتف في مصر والسعودية والإمارات | TD بالعربي', desc: `دليل هواتف TD بالعربي: مواصفات كاملة وأسعار في مصر والسعودية والإمارات بتاريخ ${ARD(prices.as_of)}، ومقارنات بين الهواتف.`, path: '/phones/', body });
}

function hubComparePage(cmps) {
  const body = `${CSS}<nav aria-label="مسار التصفح" style="font-size:.9rem;margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/phones/">هواتف ذكية</a> › مقارنات</nav>
<h1>مقارنات الهواتف: المواصفات والسعر</h1>
<p>مقارنات مباشرة بين هاتفين في الشاشة والمعالج والكاميرا والبطارية والسعر، بمواصفات من الصفحات الرسمية للشركات المصنعة.</p>
<ul>${cmps.map(c => `<li><a href="${c.path}">${esc(c.title)}</a></li>`).join('')}</ul>`;
  return page({ title: 'مقارنات الهواتف: المواصفات والسعر | TD بالعربي', desc: 'مقارنات بين الهواتف الذكية في المواصفات والسعر في مصر والسعودية والإمارات.', path: '/compare/', body });
}

function build() {
  const prices = rj('data/phones/prices.json', { as_of: today, models: {} });
  const bySlug = Object.fromEntries(models.map(m => [m.slug, m]));
  const pairs = rj('data/phones/compare.json', []);
  const list = rj('data/articles/list.json', []); const arts = Array.isArray(list) ? list : (list.articles || []);
  const cmps = pairs.filter(([x, y]) => bySlug[x] && bySlug[y]).map(([x, y]) => comparePage(bySlug[x], bySlug[y], prices));
  const urls = [];
  for (const m of models) {
    const cm = cmps.filter(c => c.path.includes(m.slug)).map(c => ({ path: c.path, title: c.title }));
    const news = arts.filter(a => m.keywords.some(k => (a.title || '').toLowerCase().includes(k.toLowerCase()))).slice(0, 5).map(a => ({ title: a.title, url: a.path }));
    fs.mkdirSync(`phones/${m.slug}`, { recursive: true });
    fs.writeFileSync(`phones/${m.slug}/index.html`, phonePage(m, prices, { cmp: cm, news }));
    urls.push(`/phones/${m.slug}/`);
  }
  for (const c of cmps) { fs.mkdirSync(c.path.slice(1), { recursive: true }); fs.writeFileSync(c.path.slice(1) + 'index.html', c.html); urls.push(c.path); }
  fs.mkdirSync('phones', { recursive: true });
  fs.writeFileSync('phones/index.html', hubPhonesPage(prices, cmps)); urls.unshift('/phones/');
  fs.mkdirSync('compare', { recursive: true });
  fs.writeFileSync('compare/index.html', hubComparePage(cmps)); urls.push('/compare/');
  fs.writeFileSync('data/phones/pages.json', JSON.stringify(urls, null, 1) + '\n');
  console.log('built', urls.join(' '));
}
if (process.argv.includes('--prices')) await prices();
if (process.argv.includes('--build')) build();
