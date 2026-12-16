// Builds the "أدوات" (free browser tools) section: /free-tools/ hub + one SEO page per tool.
// Run: node scripts/build-tools.mjs   (output is committed; build-site.mjs lists these URLs in sitemap-pages.xml)
import fs from 'fs';
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const site = { base_url: 'https://td-arabi.com', telegram_url: 'https://t.me/TDArabi_News', ...rj('data/site.json', {}) };
const BASE = site.base_url;
const SOCIAL_OK = site.social_verified === true; // set true in data/site.json once real channel/page URLs are confirmed
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NAV = `<a href="/">الرئيسية</a><a href="/news/">كل الأخبار</a><a href="/free-tools/">أدوات</a><a href="/about.html">من نحن</a><a href="/contact.html">تواصل معنا</a>`;
const HEADER = `<header class="sb-header"><div class="sb-container">
<button class="sb-menu-btn" aria-label="القائمة" aria-expanded="false" onclick="var n=document.querySelector('.sb-nav');var o=n.classList.toggle('open');this.setAttribute('aria-expanded',o)">☰</button>
<div class="sb-logo-wrap" style="margin:0;font-size:inherit;font-weight:inherit"><a href="/" class="sb-logo">TD <span>بالعربي</span></a></div>
<nav class="sb-nav" aria-label="القائمة الرئيسية">${NAV}${SOCIAL_OK ? `<a href="${esc(site.telegram_url)}" class="sb-telegram-btn" target="_blank" rel="noopener">تيليجرام</a>` : ''}</nav>
</div></header>`;
const FOOTER = `<footer class="sb-footer"><div class="sb-container">
<div class="sb-footer-grid"><div class="sb-footer-col"><div class="sb-footer-logo">TD <span>بالعربي</span></div>
<p>منصة عربية متخصصة في تغطية أخبار التقنية والذكاء الاصطناعي، مع أدوات مجانية تعمل داخل متصفحك.</p></div></div>
<div class="sb-footer-bottom"><p class="sb-social" style="margin:0 0 10px;font-size:.95rem">تابعنا: <a href="https://t.me/TDArabi_News" target="_blank" rel="noopener">تيليجرام</a> · <a href="https://www.facebook.com/tdarabi" target="_blank" rel="noopener">فيسبوك</a> · <a href="https://www.instagram.com/td_arabi/" target="_blank" rel="noopener">إنستجرام</a> · <a href="https://x.com/td_arabi" target="_blank" rel="noopener" aria-label="TD بالعربي على إكس" style="display:inline-flex;align-items:center;gap:5px;vertical-align:middle"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>إكس</a></p><p>© ${new Date().getUTCFullYear()} TD بالعربي — جميع الحقوق محفوظة.</p>
<p style="margin-top:8px;font-size:.8rem">${SOCIAL_OK ? `<a href="${esc(site.telegram_url)}" target="_blank" rel="noopener">تيليجرام</a> · ${site.facebook_url ? `<a href="${esc(site.facebook_url)}" target="_blank" rel="noopener">فيسبوك</a> · ` : ''}` : ''}<a href="/free-tools/">أدوات مجانية</a> · <a href="/about.html">من نحن</a> · <a href="/contact.html">اتصل بنا</a> · <a href="/privacy.html">سياسة الخصوصية</a> · <a href="/terms.html">شروط الاستخدام</a> · <a href="/disclaimer.html">إخلاء مسؤولية</a> · <a href="/editorial-policy.html">السياسة التحريرية</a></p></div>
</div></footer>`;
const HEAD_COMMON = `<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<script>const theme=localStorage.getItem('td-theme');if(theme==='dark'||(!theme&&window.matchMedia('(prefers-color-scheme:dark)').matches))document.documentElement.setAttribute('data-theme','dark')</script>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png?v=2">
<link rel="icon" type="image/png" href="/favicon.png?v=2">
<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png?v=2">
<link rel="manifest" href="/manifest.webmanifest?v=2">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<script src="/js/analytics.js?v=2" async></script>
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4027440045681924" crossorigin="anonymous"></script>
<script src="/js/push.js?v=5" defer></script>
<script src="/js/announce.js?v=3" defer></script>`;
const adSlot = (size, cls = '') => {
  const key = site.ads && site.ads[size];
  if (!key || (site.ads_disabled || []).includes(size)) return '';
  const [w, h] = size.split('x');
  return `<div class="td-ad ${cls}" style="min-height:${+h + 24}px"><div class="td-ad-label">إعلان</div><div class="td-ad-box"><script>atOptions={'key':'${key}','format':'iframe','height':${h},'width':${w},'params':{}};</script><script src="https://www.highperformanceformat.com/${key}/invoke.js"></script></div></div>`;
};
const CSS = `<style>
.ft-bar{position:sticky;top:0;z-index:50;background:var(--surface);border-bottom:1px solid var(--border);box-shadow:0 2px 8px rgba(0,0,0,.06)}
.ft-bar-in{max-width:1100px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:14px}
.ft-bar-title{font-weight:800;font-size:1.05rem;white-space:nowrap;padding:6px 4px;color:var(--text)}.ft-bar-title.on{color:var(--accent)}
.ft-bar-list{display:flex;gap:10px;overflow-x:auto;scrollbar-width:none;flex:1;padding:2px}.ft-bar-list::-webkit-scrollbar{display:none}
.ft-sq{flex:0 0 auto;width:84px;height:84px;border-radius:16px;border:2px solid var(--border);background:var(--surface-2);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;transition:transform .15s,border-color .15s;color:var(--text)}
.ft-sq i{display:flex;color:var(--accent)}.ft-sq i svg{display:block}.ft-sq span{font-size:.72rem;font-weight:700;line-height:1.3;padding:0 4px}
.ft-sq:hover{transform:translateY(-2px);border-color:var(--accent)}.ft-sq.on{border-color:var(--accent);background:var(--accent-glass);color:var(--accent)}
@media(max-width:640px){.ft-bar-in{padding:8px 10px;gap:8px}.ft-bar-title{font-size:.9rem}.ft-sq{width:72px;height:72px;border-radius:14px}.ft-sq i svg{width:26px;height:26px}}
.ft-wrap{max-width:900px;margin:0 auto;padding:24px 16px}
.ft-card{background:var(--surface);border:1px solid var(--border-light,#e5e7eb);border-radius:14px;padding:28px}
.ft-wrap h1{font-size:1.9rem;line-height:1.5;margin:6px 0 10px;font-weight:800}
.ft-wrap h2{font-size:1.3rem;margin:28px 0 10px;font-weight:800}
.ft-wrap p,.ft-wrap li{font-size:1.05rem;line-height:2}
.ft-crumb{font-size:.85rem;color:var(--muted)}.ft-crumb a{color:var(--accent)}
.ft-lead{color:var(--text-2)}
.ft-drop{border:2px dashed var(--accent);border-radius:14px;padding:38px 16px;text-align:center;cursor:pointer;background:var(--accent-glass);transition:background .2s;margin:18px 0}
.ft-drop.over,.ft-drop:hover,.ft-drop:focus-visible{background:var(--accent-light)}
.ft-drop b{display:block;font-size:1.2rem;margin-bottom:6px}.ft-drop span{color:var(--muted);font-size:.95rem}
.ft-btn{display:inline-block;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:11px 24px;font-family:inherit;font-weight:700;font-size:1rem;cursor:pointer;text-decoration:none}
.ft-btn.sec{background:var(--surface-2);color:var(--text);border:1px solid var(--border)}
.ft-status{min-height:1.6em;font-size:.98rem;color:var(--text-2);margin:6px 0}.ft-status.err{color:#dc2626;font-weight:700}
.ft-grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:14px 0}
.ft-grid2 figure{margin:0;text-align:center}.ft-grid2 figcaption{font-size:.85rem;color:var(--muted);margin-top:4px}
.ft-grid2 canvas{max-width:100%;height:auto;border-radius:10px;border:1px solid var(--border)}
.ft-grid2 canvas.checker{background:repeating-conic-gradient(#e5e7eb 0 25%,#fff 0 50%) 0 0/20px 20px}
.ft-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0}
.ft-row select,.ft-row input[type=range]{font-family:inherit;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text)}
.ft-tools{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px;margin:18px 0}
.ft-tool{display:block;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px;transition:transform .15s,box-shadow .15s}
.ft-tool:hover{transform:translateY(-2px);box-shadow:var(--shadow-md)}.ft-tool b{display:block;font-size:1.1rem;margin-bottom:6px}.ft-tool span{color:var(--text-2);font-size:.92rem;line-height:1.8}
.ft-faq details{border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin:8px 0;background:var(--surface-2)}.ft-faq summary{cursor:pointer;font-weight:700}
.ft-follow{background:var(--accent-glass);border:1px solid var(--accent);border-radius:14px;padding:16px 18px;margin:22px 0;text-align:center}.ft-follow p{margin:4px 0 12px}.ft-follow .ft-btn{margin:4px}\n.ft-note{background:var(--surface-2);border-right:4px solid var(--accent);border-radius:8px;padding:10px 14px;font-size:.95rem;margin:14px 0}
.td-ad{margin:22px auto;text-align:center;max-width:100%;overflow:hidden}.td-ad-label{font-size:.65rem;color:var(--muted);margin-bottom:4px}.td-ad-box{display:flex;justify-content:center;overflow:hidden}
@media(max-width:960px){.td-ad-d{display:none}}@media(min-width:961px){.td-ad-m{display:none}}
@media(max-width:640px){.ft-card{padding:16px}.ft-wrap h1{font-size:1.45rem}.ft-grid2{grid-template-columns:1fr}}
</style>`;

const FOLLOW = !SOCIAL_OK ? '' : `<div class="ft-follow"><b>تابعنا ليصلك كل جديد</b><p>أخبار التقنية والذكاء الاصطناعي وأدوات جديدة أولا بأول.</p><a class="ft-btn" href="${esc((site.telegram_links && site.telegram_links.tools) || site.telegram_url)}" target="_blank" rel="noopener">قناتنا على تيليجرام</a> ${site.facebook_url ? `<a class="ft-btn sec" href="${esc(site.facebook_url)}" target="_blank" rel="noopener">صفحتنا على فيسبوك</a>` : ''}${site.youtube_url ? ` <a class="ft-btn sec" href="${esc(site.youtube_url)}" target="_blank" rel="noopener">يوتيوب</a>` : ''}${site.x_url ? ` <a class="ft-btn sec" href="${esc(site.x_url)}" target="_blank" rel="noopener">إكس</a>` : ''}${site.tiktok_url ? ` <a class="ft-btn sec" href="${esc(site.tiktok_url)}" target="_blank" rel="noopener">تيك توك</a>` : ''}</div>`;
const TOOLS = rj('free-tools/tools.json', []);
const BOTS = rj('free-tools/bots.json', {});
const SHOWN = TOOLS.filter(t => !t.hidden);
const botBox = slug => BOTS[slug] ? `<div class="ft-follow"><b>🤖 ${esc(BOTS[slug].name)} على تيليجرام</b><p>تفضّل تستخدم الأداة من تيليجرام مباشرة؟ ابعت الملف للبوت واستلم النتيجة في المحادثة. (البوت بيعالج الملف على خادم، عكس الأداة هنا اللي بتشتغل على جهازك.)</p><a class="ft-btn" href="https://t.me/${BOTS[slug].user}" target="_blank" rel="noopener">افتح @${BOTS[slug].user}</a></div>` : '';
const BOTLIST = (() => { const m = new Map(); for (const b of Object.values(BOTS)) { const e = m.get(b.user) || { user: b.user, names: [] }; e.names.push(b.name.replace(/^بوت /, '')); m.set(b.user, e); } return [...m.values()]; })();
const botHub = BOTLIST.length ? `<h2>أدوات مجانية على تيليجرام</h2><p>نفس الأدوات متاحة كبوتات على تيليجرام: ابعت الملف للبوت واستلم النتيجة داخل المحادثة. الاشتراك في القناة شرط واحد للاستخدام، والباقي مجاني.</p><div class="ft-tools">${BOTLIST.map(b => `<a class="ft-tool" href="https://t.me/${b.user}" target="_blank" rel="noopener"><b>@${b.user}</b><span>${b.names.map(esc).join(' · ')}</span></a>`).join('')}<a class="ft-tool" href="${esc(site.telegram_url)}" target="_blank" rel="noopener"><b>قناة TD بالعربي</b><span>أخبار التقنية وأدوات جديدة كل يوم</span></a></div>` : '';
const toolbar = active => `<div class="ft-bar" role="navigation" aria-label="الأدوات"><div class="ft-bar-in"><a class="ft-bar-title${active === '' ? ' on' : ''}" href="/free-tools/">الأدوات</a><div class="ft-bar-list">${SHOWN.map(t => `<a class="ft-sq${active === t.slug ? ' on' : ''}" href="/free-tools/${t.slug}/"${active === t.slug ? ' aria-current="page"' : ''}><i><svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.svg || ''}</svg></i><span>${esc(t.short || t.name)}</span></a>`).join('')}</div></div></div><script>addEventListener('load',function(){var a=document.querySelector('.ft-sq.on'),l=document.querySelector('.ft-bar-list');if(!a||!l)return;var d=a.getBoundingClientRect(),b=l.getBoundingClientRect();l.scrollBy({left:(d.left+d.width/2)-(b.left+b.width/2),behavior:'instant'})})</script>`;
const jsonLd = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const write = (rel, c) => { fs.mkdirSync(rel.split('/').slice(0, -1).join('/') || '.', { recursive: true }); fs.writeFileSync(rel, c, 'utf8'); };
const ads = (second) => adSlot('728x90', 'td-ad-d') + adSlot(second ? '300x250' : '320x50', 'td-ad-m');

function page({ active, path, title, desc, h1, body, ld, robots }) {
  const url = BASE + path;
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="${robots || 'index,follow,max-image-preview:large'}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="ar" href="${url}">
<meta property="og:locale" content="ar_AR"><meta property="og:type" content="website"><meta property="og:site_name" content="TD بالعربي">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${BASE}/img/og-image.png">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}">
${ld.map(jsonLd).join('\n')}
${CSS}
</head>
<body>
${HEADER}
${toolbar(active)}
<main class="ft-wrap"><div class="ft-card">
<div class="ft-crumb"><a href="/">الرئيسية</a> › <a href="/free-tools/">أدوات</a>${path === '/free-tools/' ? '' : ' › ' + esc(h1)}</div>
<h1>${esc(h1)}</h1>
${body}
</div></main>
${FOOTER}
</body></html>
`;
}

// hub
const hubBody = `<p class="ft-lead">أدوات TD بالعربي مجانًا: بوتات على تيليجرام للصور وملفات PDF والنص العربي، وأدوات تعمل مباشرة داخل متصفحك بدون تسجيل وبدون رفع ملفاتك إلى أي خادم.</p>
${botHub}
<h2>أدوات تعمل داخل المتصفح</h2>
<div class="ft-tools">${SHOWN.map(t => `<a class="ft-tool" href="/free-tools/${t.slug}/"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></a>`).join('')}</div>
${ads()}
<h2>لماذا أدوات TD بالعربي؟</h2>
<ul><li><b>خصوصية كاملة:</b> المعالجة تتم على جهازك، ولا تُرفع صورك أو ملفاتك.</li><li><b>مجانية بالكامل:</b> بدون علامة مائية وبدون حد يومي.</li><li><b>سريعة:</b> تعمل على الهاتف والكمبيوتر دون تثبيت أي برنامج.</li></ul>
${FOLLOW}
<div class="ft-note">تحتاج أداة غير موجودة؟ <a href="/contact.html">اقترحها علينا</a> وسنضيفها.</div>`;
write('free-tools/index.html', page({
  active: '', path: '/free-tools/', title: 'أدوات مجانية على تيليجرام: صور إلى PDF ودمج الملفات واستخراج النص | TD بالعربي',
  desc: 'بوتات تيليجرام مجانية من TD بالعربي: تحويل الصور إلى PDF، دمج وتقسيم ملفات PDF، مولد QR، واستخراج النص العربي من الصور، وأدوات تعمل في المتصفح بدون تسجيل.',
  h1: 'أدوات مجانية من TD بالعربي', body: hubBody,
  ld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'أدوات مجانية أونلاين', url: BASE + '/free-tools/', inLanguage: 'ar', hasPart: SHOWN.map(t => ({ '@type': 'WebPage', name: t.h1, url: `${BASE}/free-tools/${t.slug}/` })) }],
}));

// tool pages
for (const t of TOOLS) {
  const widget = fs.readFileSync(`free-tools/widgets/${t.slug}.html`, 'utf8');
  const others = SHOWN.filter(x => x.slug !== t.slug);
  const body = `<p class="ft-lead">${t.intro}</p>
${widget}
${ads(false)}
<h2>كيف تستخدم الأداة في ${t.steps.length} خطوات</h2>
<ol>${t.steps.map(s => `<li>${s}</li>`).join('')}</ol>
<h2>${t.featuresTitle}</h2>
<ul>${t.features.map(s => `<li>${s}</li>`).join('')}</ul>
${t.extra || ''}
<div class="ft-note">🔒 <b>خصوصيتك محفوظة:</b> تتم معالجة الملفات بالكامل داخل متصفحك. لا نرفع ولا نحفظ أي صورة أو ملف.</div>
${botBox(t.slug)}
${FOLLOW}
<h2>أسئلة شائعة</h2>
<div class="ft-faq">${t.faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
${ads(true)}
${others.length ? `<h2>أدوات أخرى قد تهمك</h2><div class="ft-tools">${others.map(o => `<a class="ft-tool" href="/free-tools/${o.slug}/"><b>${esc(o.name)}</b><span>${esc(o.blurb)}</span></a>`).join('')}</div>` : ''}
<script src="${t.script}" defer></script>`;
  write(`free-tools/${t.slug}/index.html`, page({
    active: t.slug, path: `/free-tools/${t.slug}/`, title: t.title, desc: t.desc, h1: t.h1, body, robots: t.hidden ? 'noindex,follow' : 'index,follow,max-image-preview:large',
    ld: [
      { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: t.h1, applicationCategory: 'MultimediaApplication', operatingSystem: 'Any (web browser)', inLanguage: 'ar', url: `${BASE}/free-tools/${t.slug}/`, description: t.desc, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } },
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: t.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'الرئيسية', item: BASE + '/' }, { '@type': 'ListItem', position: 2, name: 'أدوات', item: BASE + '/free-tools/' }, { '@type': 'ListItem', position: 3, name: t.h1, item: `${BASE}/free-tools/${t.slug}/` }],
      },
    ],
  }));
}
console.log('tools pages:', TOOLS.length + 1);
