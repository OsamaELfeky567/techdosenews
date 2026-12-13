const BASE = '/techdosenews/data';

/* ── Dark Mode ── */
function syncThemeBtn() {
  const btn = document.getElementById('sbThemeToggle');
  if (!btn) return;
  const k = document.documentElement.getAttribute('data-theme') === 'dark';
  const label = k ? 'الوضع النهاري' : 'الوضع الليلي';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.setAttribute('aria-checked', k ? 'true' : 'false');
}
function toggleTheme() {
  const html = document.documentElement;
  const isDark = html.getAttribute('data-theme') === 'dark';
  if (isDark) {
    html.removeAttribute('data-theme');
    localStorage.setItem('td-theme', 'light');
  } else {
    html.setAttribute('data-theme', 'dark');
    localStorage.setItem('td-theme', 'dark');
  }
  syncThemeBtn();
}
function initTheme() { syncThemeBtn(); }
document.addEventListener('DOMContentLoaded', initTheme);

/* ── Telegram Config ── */
let TELEGRAM_CONFIG = null;
function getTelegramUrl() {
  const mode = TELEGRAM_CONFIG?.telegram_mode || 'redirect';
  if (mode === 'direct') return TELEGRAM_CONFIG?.telegram_channel || 'https://t.me/TDArabi_News';
  if (TELEGRAM_CONFIG?.telegram_redirect) return TELEGRAM_CONFIG.telegram_redirect;
  if (TELEGRAM_CONFIG?.telegram_channel) return TELEGRAM_CONFIG.telegram_channel;
  return 'https://t.me/TDArabi_News';
}
async function loadTelegramConfig() {
  try {
    const url = 'https://raw.githubusercontent.com/osamaelfeky567/techdosenews/main/admin_config.json?t=' + Date.now();
    const res = await fetch(url);
    // NOTE: If the GitHub owner/repo changes, update the URL above.
    // For a fully dynamic approach, this URL could be injected at build time.
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const cfg = await res.json();
    TELEGRAM_CONFIG = {
      telegram_channel: cfg.telegram_channel || 'https://t.me/TDArabi_News',
      telegram_redirect: cfg.telegram_redirect || cfg.telegram || '',
      telegram_mode: cfg.telegram_mode || 'redirect'
    };
  } catch (e) {
    TELEGRAM_CONFIG = {
      telegram_channel: 'https://t.me/TDArabi_News',
      telegram_redirect: 'https://td-arabi-redirect.blogspot.com/',
      telegram_mode: 'redirect'
    };
  }
  const url = getTelegramUrl();
  document.querySelectorAll('.sb-telegram-btn').forEach(el => { el.href = url; });
  document.addEventListener('click', function(e) {
    if (e.target.closest('.sb-telegram-btn') && typeof gtag === 'function') gtag('event', 'telegram_click');
  });
}
document.addEventListener('DOMContentLoaded', loadTelegramConfig);

/* ── Adsterra Ad Helper ── */
function createAdsterra(key, format, height, width) {
  const div = document.createElement('div');
  div.className = 'ad-container ad-rectangle';
  div.style.cssText = 'text-align:center;margin:20px auto;max-width:' + width + 'px';
  const label = document.createElement('div');
  label.className = 'sb-ad-label';
  label.textContent = 'إعلان';
  div.appendChild(label);
  const s1 = document.createElement('script');
  s1.text = 'atOptions = { "key" : "' + key + '", "format" : "' + format + '", "height" : ' + height + ', "width" : ' + width + ', "params" : {} };';
  div.appendChild(s1);
  const s2 = document.createElement('script');
  s2.src = 'https://www.highperformanceformat.com/' + key + '/invoke.js';
  s2.async = true;
  div.appendChild(s2);
  return div;
}

let allArticles = [];
let filteredArticles = [];
let activeTag = null;
const PAGE_SIZE = 9;
let gridRenderedCount = 0;

const ENTITY_IMAGES = {
  openai:'https://images.unsplash.com/photo-1620712943543-bcc4688e7485?w=800&q=80',
  google:'https://images.unsplash.com/photo-1573804633927-bfcbcd909acd?w=800&q=80',
  apple:'https://images.unsplash.com/photo-1611186871348-b1ce696e52c9?w=800&q=80',
  microsoft:'https://images.unsplash.com/photo-1642132652075-7f2f0ab8f1b0?w=800&q=80',
  nvidia:'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=800&q=80',
  samsung:'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?w=800&q=80',
  tesla:'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=800&q=80',
  meta:'https://images.unsplash.com/photo-1611926653458-09294b3142bf?w=800&q=80',
  amazon:'https://images.unsplash.com/photo-1523474253046-8cd2748b5fd2?w=800&q=80',
  deepmind:'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&q=80',
  anthropic:'https://images.unsplash.com/photo-1677442136019-21780ecad995?w=800&q=80',
  twitter:'https://images.unsplash.com/photo-1611605698335-8b1569810432?w=800&q=80',
  cybersecurity:'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?w=800&q=80',
  ai:'https://images.unsplash.com/photo-1677442136019-21780ecad995?w=800&q=80',
  mobile:'https://images.unsplash.com/photo-1512941937669-90a1b58e7e9c?w=800&q=80',
  ev:'https://images.unsplash.com/photo-1593941707882-a5bba14938c7?w=800&q=80',
  companies:'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=800&q=80',
  default:'https://images.unsplash.com/photo-1519389950473-47ba0277781c?w=800&q=80'
};
const ENTITY_KEYWORDS = [
  [['openai','chatgpt','gpt-4','gpt4','o1','o3','sora','sam altman'],'openai'],
  [['google','gemini','deepmind','gmail','android','pixel','youtube','chrome','waymo'],'google'],
  [['apple','iphone','ipad','macbook','tim cook','siri','ios','vision pro','app store'],'apple'],
  [['microsoft','windows','azure','copilot','satya','office 365','linkedin','github','xbox'],'microsoft'],
  [['nvidia','jensen','geforce','rtx','cuda','titan'],'nvidia'],
  [['samsung','galaxy','bixby','one ui'],'samsung'],
  [['tesla','cybertruck','model 3','model y','elon musk','full self-driving','fsd','autopilot'],'tesla'],
  [['meta','facebook','instagram','whatsapp','threads','zuckerberg','oculus','quest'],'meta'],
  [['amazon','aws','alexa','prime','kindle','jeff bezos','ring'],'amazon'],
  [['anthropic','claude','dario'],'anthropic'],
  [['twitter','x.com','x corp','tweet','xai','grok'],'twitter'],
  [['أمن سيبراني','cybersecurity','hacking','ransomware','اختراق','فيروس','breach','vulnerability','zero-day'],'cybersecurity']
];
function resolveImage(a) {
  if (!a) return ENTITY_IMAGES.default;
  if (a.image && a.image.trim() && /^https?:/.test(a.image.trim()) && !a.image.includes('photo-1518770660439-4636190af475')) return a.image;
  if (a.image_url && a.image_url.trim() && /^https?:/.test(a.image_url.trim())) return a.image_url;
  const tagsStr = Array.isArray(a.tags) ? a.tags.join(' ') : (typeof a.tags === 'string' ? a.tags.replace(/,/g,' ') : '');
  const text = ((a.title||'')+' '+(a.source||'')+' '+(a.source_name||'')+' '+tagsStr).toLowerCase();
  for (const [keywords,entity] of ENTITY_KEYWORDS) {
    for (const kw of keywords) {
      if (text.includes(kw)) return ENTITY_IMAGES[entity];
    }
  }
  return ENTITY_IMAGES.default;
}

const ARABIC_DAYS = ['الأحد','الإثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const ARABIC_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];

/* ── Skeleton Loading ── */
function showSkeleton() {
  // The hero is server-rendered now. Showing its skeleton on top of it made the whole main block jump
  // twice (appear, then disappear) - that was the ~1.0 CLS on the home page.
  var heroSsr = document.getElementById('sbHero') && document.getElementById('sbHero').getAttribute('data-ssr') === '1';
  ['sbHeroSkeleton','sbLatestSkeleton','sbTrendingSkeleton','sbMostReadSkeleton','sbGridSkeleton'].forEach(function(id) {
    if (heroSsr && id === 'sbHeroSkeleton') return;
    var el = document.getElementById(id);
    if (el) el.style.display = '';
  });
}
function hideSkeleton() {
  ['sbHeroSkeleton','sbLatestSkeleton','sbTrendingSkeleton','sbMostReadSkeleton','sbGridSkeleton'].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

/* ── IntersectionObserver for Images ── */
function observeImages(container) {
  if (!container || !window.IntersectionObserver) return;
  var imgs = container.querySelectorAll('img[data-src]');
  if (!imgs.length) return;
  var obs = new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (entry.isIntersecting) {
        var img = entry.target;
        if (img.dataset.src) { img.src = img.dataset.src; img.removeAttribute('data-src'); }
        obs.unobserve(img);
      }
    });
  }, { rootMargin: '200px' });
  imgs.forEach(function(img) { obs.observe(img); });
}

/* ── Data Fetching ── */
async function fetchIndex(light) {
  const spinner = document.getElementById('loading-spinner');
  if (spinner) spinner.style.display = 'block';
  showSkeleton();
  const qs = '?t=' + Date.now();
  const sources = light ? [
    '/data/articles/list.json' + qs,
    '/data/articles/index.json' + qs,
    'https://raw.githubusercontent.com/osamaelfeky567/techdosenews/main/data/articles/index.json' + qs
  ] : [
    '/data/articles/index.json' + qs,
    'https://raw.githubusercontent.com/osamaelfeky567/techdosenews/main/data/articles/index.json' + qs
  ];
  let lastErr = null;
  for (let i = 0; i < sources.length; i++) {
    try {
      const res = await fetch(sources[i], { cache: 'no-store' });
      if (res.ok) return await res.json();
      lastErr = new Error('HTTP ' + res.status);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('fetch failed');
}

async function loadIndex() {
  try {
    const data = await fetchIndex(true);
    allArticles = Array.isArray(data) ? data : (data.articles || []);
    allArticles = allArticles.filter(a => a.status === 'published');
    allArticles.forEach(function(a){ if (Array.isArray(a.tags)) a.tags = a.tags.filter(function(t){ return t && !/^\s*تاغ/.test(t); }); });
    if (allArticles.length === 0) throw new Error('No articles');
    allArticles.sort(function(a, b) { return new Date(getPubDate(b) || 0) - new Date(getPubDate(a) || 0); });
    applyTagFilter();
    renderAll();
    hideSkeleton();
  } catch(e) {
    hideSkeleton();
    document.querySelectorAll('.sb-loading, #sbGrid, #sbHero, #sbTrendingList, #sbLatestList').forEach(el => {
      if (el) el.innerHTML = '<div style="text-align:center;padding:60px 20px"><div style="font-size:48px;margin-bottom:15px;">⚠️</div><h2 style="margin-bottom:10px;">تعذر تحميل الأخبار</h2><p>يرجى التحقق من اتصالك بالإنترنت والمحاولة مرة أخرى</p><button onclick="location.reload()" style="margin-top:20px;background:var(--accent,#2563eb);color:#fff;border:none;padding:10px 25px;border-radius:6px;cursor:pointer;font-size:14px">إعادة المحاولة</button></div>';
    });
  } finally {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) spinner.style.display = 'none';
  }
}

function applyTagFilter() {
  if (activeTag) {
    filteredArticles = allArticles.filter(a =>
      Array.isArray(a.tags) && a.tags.some(t => t.toLowerCase() === activeTag.toLowerCase())
    );
  } else {
    filteredArticles = [...allArticles];
  }
}

/* === STAGE 1B: category rails per approved mock === */
var TD_RAILS = [
  {title:'هواتف', cat:'phones', href:'/category/phones/'},
  {title:'ذكاء اصطناعي', cat:'ai', href:'/category/ai/'},
  {title:'ألعاب', cat:'gaming', href:'/category/gaming/'},
  {title:'أمن سيبراني', cat:'cybersecurity', href:'/category/cybersecurity/'},
  {title:'المراجعات والتجارب', re:/مراجع|تجرب|أفضل/, href:'/reviews/'}
];
function renderRails() {
  var wrap = document.getElementById('tdRails');
  if (!wrap) return;
  var rest = document.getElementById('tdRailsRest');
  var html = TD_RAILS.map(function(r) {
    var items;
    if (r.re) {
      items = allArticles.filter(function(a) {
        if (r.re.test(a.title || '')) return true;
        return Array.isArray(a.tags) && a.tags.some(function(t) { return r.re.test(t); });
      });
    } else {
      items = allArticles.filter(function(a) { return (a.category || '') === r.cat; });
    }
    items = items.slice(0, 6);
    if (items.length < 2) return '';
    var cards = items.map(function(a) {
      var cat = (Array.isArray(a.tags) && a.tags[0]) ? esc(a.tags[0]) + ' · ' : '';
      return '<a class="td-rail-card" href="' + escAttr(a.path || ('article.html?id=' + escId(a.id))) + '">' +
        '<img src="' + resolveImage(a) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" onerror="this.onerror=null;this.src=\'' + ENTITY_IMAGES.default + '\'">' +
        '<h3>' + esc(a.title) + '</h3><span class="meta">' + cat + getRelativeTimeHtml(getPubDate(a)) + '</span></a>';
    }).join('');
    return '<section class="td-rail-sec"><div class="sb-section-header"><h2>' + r.title + '</h2>' +
      '<a class="sb-view-all" href="' + r.href + '">الكل ←</a></div><div class="td-rail">' + cards + '</div></section>';
  });
  // First two rails stay in #tdRails; the rest go to #tdRailsRest so the mobile layout can put
  // الأكثر قراءة between them (the mock's order) without moving anything on desktop.
  wrap.innerHTML = html.slice(0, 2).join('');
  if (rest) rest.innerHTML = html.slice(2).join('');
}

/* Mobile order per the approved mock: الأكثر قراءة sits after the first two rails on phones,
   and stays in the sidebar on desktop. Done by moving the node, so nothing is duplicated. */
function applyMobileOrder() {
  var t = document.getElementById('sbTrending');
  var rails = document.getElementById('tdRails');
  var main = document.querySelector('.td-col-main');
  var side = document.querySelector('.td-col-side');
  if (!t || !rails || !main || !side) return;
  var mobile = window.matchMedia('(max-width:900px)').matches;
  if (mobile) {
    if (t.parentElement !== main) main.insertBefore(t, rails.nextSibling);
  } else if (t.parentElement !== side) {
    side.insertBefore(t, side.firstChild);
  }
}
window.addEventListener('resize', function() { applyMobileOrder(); });

function renderAll() {
  renderHero();
  renderHeroSecondary();
  renderTicker();
  renderLatest();
  renderRails();
  applyMobileOrder();
  renderTrending();
  renderTagCloud();
  renderGrid();
  renderMostRead();
  renderFooterTags();
  updateLastUpdate();
  renderRelativeTimes();
}

function countTags() {
  const counts = {};
  for (const a of allArticles) {
    if (Array.isArray(a.tags)) {
      for (const t of a.tags) {
        counts[t] = (counts[t] || 0) + 1;
      }
    }
  }
  return counts;
}

function renderTagCloud() {
  const container = document.getElementById('sbTagCloud');
  if (!container) return;
  const counts = countTags();
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const top10 = sorted.slice(0, 10);
  if (top10.length === 0) { container.style.display = 'none'; return; }
  const maxCount = top10[0][1];
  container.innerHTML = top10.map(([tag, count]) => {
    const weight = 0.7 + (count / maxCount) * 0.5;
    const cls = activeTag === tag ? 'sb-tag-pill sb-tag-active' : 'sb-tag-pill';
    return '<span class="' + cls + '" style="font-size:' + weight + 'rem" onclick="filterByTag(\'' + escAttr(tag) + '\')" role="button" tabindex="0" onkeydown="if(event.key===\'Enter\')this.click()">' + esc(tag) + '</span>';
  }).join('');
}

function renderHero() {
  const hero = document.getElementById('sbHero');
  if (!hero || allArticles.length === 0) return;
  if (hero.getAttribute('data-ssr') === '1' && hero.children.length) return; // server-rendered: no re-render, no shift
  const a = allArticles[0];
  const pubDate = getPubDate(a);
  const tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
    ? a.tags.slice(0, 2).map(t => '<span class="sb-tag-pill sb-tag-pill-sm" onclick="event.stopPropagation();filterByTag(\'' + escAttr(t) + '\')" role="button">' + esc(t) + '</span>').join('')
    : '';
  hero.innerHTML = '<div tabindex="0" role="button" onclick="goto(\'' + escId(a.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\'Space\'){event.preventDefault();this.click()}">' +
    '<img src="' + (a.hero_image || resolveImage(a)) + '"' + (a.hero_image && a.hero_image_small ? ' srcset="' + a.hero_image_small + ' 720w, ' + a.hero_image + ' 1200w" sizes="(max-width: 768px) 100vw, 800px"' : '') + ' alt="' + esc(a.title) + '" loading="eager" fetchpriority="high" decoding="async" width="1200" height="675" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
    '<div class="sb-hero-overlay">' +
    getFreshnessBadge(pubDate) +
    '<h2>' + esc(a.title) + '</h2>' +
    (a.excerpt ? '<p>' + esc(a.excerpt) + '</p>' : '') +
    '<div class="sb-hero-meta"><span>' + esc(a.source_name || a.source || 'TD بالعربي') + '</span><span>' + getRelativeTimeHtml(pubDate) + '</span></div>' +
    (tagsHtml ? '<div class="sb-hero-tags">' + tagsHtml + '</div>' : '') +
    '</div></div>';
}

function renderHeroSecondary() {
  const container = document.getElementById('sbHeroSecondary');
  if (!container || allArticles.length < 2) return;
  container.innerHTML = allArticles.slice(1, 4).map(a => {
    const pubDate = getPubDate(a);
    const cat = Array.isArray(a.tags) && a.tags[0] ? '<span class="td-fr-cat">' + esc(a.tags[0]) + '</span>' : '';
    return '<a class="td-feed-row" href="' + escAttr(a.path || ('article.html?id=' + escId(a.id))) + '">' +
      '<img src="' + (a.hero_image_small || resolveImage(a)) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="92" height="68" onerror="this.onerror=null;this.src=\'' + ENTITY_IMAGES.default + '\'">' +
      '<div class="td-fr-txt">' + cat + '<h3>' + esc(a.title) + '</h3>' +
      '<span class="td-fr-time">' + getRelativeTimeHtml(pubDate) + '</span></div></a>';
  }).join('');
}

function renderTicker() {
  const t = document.getElementById('tdTicker');
  if (!t || allArticles.length === 0) return;
  const a = allArticles[0];
  t.innerHTML = '<b>آخر ساعة</b><a href="' + escAttr(a.path || ('article.html?id=' + escId(a.id))) + '">' + esc(a.title) + '</a>' +
    '<small>' + getRelativeTimeHtml(getPubDate(a)) + '</small>';
}

function renderTrending() {
  const list = document.getElementById('sbTrendingList');
  if (!list) return;
  const items = allArticles.slice(0, 5);
  list.innerHTML = items.map((a, i) => {
    const num = String(i + 1).padStart(2, '0');
    const tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
      ? '<span class="sb-trending-cat">' + esc(a.tags[0]) + '</span>'
      : '';
    return '<div class="sb-trending-item" tabindex="0" role="button" onclick="goto(\'' + escId(a.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\'Space\'){event.preventDefault();this.click()}">' +
      '<span class="sb-trending-num">' + num + '</span>' +
      '<div class="sb-trending-info">' + tagsHtml +
      '<h4>' + esc(a.title) + '</h4>' +
      '<span class="sb-trending-time">' + getRelativeTimeHtml(getPubDate(a)) + '</span></div></div>';
  }).join('');
}

function renderLatest() {
  const list = document.getElementById('sbLatestList');
  if (!list) return;
  // the build pre-renders these cards as real links; replacing them with a shorter list made the
  // column shrink under the reader (0.35 CLS). Leave the server-rendered list alone.
  if (list.querySelector('.sb-latest-item')) return;
  const items = allArticles.slice(4, 10);
  list.innerHTML = items.map(a => {
    const tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
      ? '<span class="sb-latest-cat">' + esc(a.tags[0]) + '</span>'
      : '';
    return '<a class="sb-latest-item" href="' + escAttr(a.path || ('article.html?id=' + escId(a.id))) + '">' +
      '<img src="' + resolveImage(a) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="100" height="70" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
      '<div class="sb-latest-info">' + tagsHtml +
      '<h4>' + esc(a.title) + '</h4>' +
      '<span class="sb-latest-date">' + getRelativeTimeHtml(getPubDate(a)) + '</span></div></a>';
  }).join('');
}

function renderGrid() {
  const wrap = document.getElementById('tdSearchResults');
  if (wrap) {
    const q = (document.getElementById('sbSearchInput') || {}).value || '';
    wrap.style.display = (q.trim() || activeTag) ? '' : 'none';
  }
  const grid = document.getElementById('sbGrid');
  const loadMoreContainer = document.getElementById('sbLoadMoreContainer');
  if (!grid) return;
  const items = filteredArticles;
  if (items.length === 0) {
    grid.innerHTML = '<div class="sb-empty-state">لا توجد مقالات متطابقة</div>';
    if (loadMoreContainer) loadMoreContainer.innerHTML = '';
    return;
  }
  gridRenderedCount = 0;
  grid.innerHTML = '';
  if (loadMoreContainer) loadMoreContainer.innerHTML = '';
  appendGridItems();
}

function appendGridItems() {
  const grid = document.getElementById('sbGrid');
  const loadMoreContainer = document.getElementById('sbLoadMoreContainer');
  if (!grid) return;
  const items = filteredArticles;
  if (items.length === 0) return;
  const frag = document.createDocumentFragment();
  const start = gridRenderedCount;
  const end = Math.min(start + PAGE_SIZE, items.length);
  for (let i = start; i < end; i++) {
    const a = items[i];
    const card = document.createElement('div');
    card.className = 'sb-card';
    card.style.animation = 'sbFadeIn 0.35s ease';
    card.tabIndex = 0;
    card.role = 'button';
    card.onclick = function() { goto(a.id); };
    card.onkeydown = function(e) { if (e.key === 'Enter' || e.key === 'Space') { e.preventDefault(); this.click(); } };
    const tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
      ? a.tags.slice(0, 2).map(t => '<span class="sb-card-tag" onclick="event.stopPropagation();filterByTag(\'' + escAttr(t) + '\')" role="button">' + esc(t) + '</span>').join('')
      : '';
    card.innerHTML = '<img src="' + resolveImage(a) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="400" height="210" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
      '<div class="sb-card-body">' +
      (tagsHtml ? '<div class="sb-card-tags">' + tagsHtml + '</div>' : '') +
      '<h3><a class="sb-card-link" href="' + escAttr(a.path || ('article.html?id=' + escId(a.id))) + '">' + esc(a.title) + '</a></h3>' +
      (a.excerpt ? '<p>' + esc(a.excerpt) + '</p>' : '') +
      '<div class="sb-card-meta"><span>' + esc(a.source_name || a.source || 'TD بالعربي') + '</span><span>' + getRelativeTimeHtml(getPubDate(a)) + '</span></div></div>';
    frag.appendChild(card);
  }
  grid.appendChild(frag);
  gridRenderedCount = end;
  if (loadMoreContainer) {
    if (end < items.length) {
      loadMoreContainer.innerHTML = '<button class="sb-load-more-btn" onclick="loadMore()"><span>المزيد من الأخبار</span></button>';
    } else {
      loadMoreContainer.innerHTML = '';
    }
  }
}

function loadMore() {
  const btn = document.querySelector('.sb-load-more-btn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span>جارٍ التحميل...</span>'; }
  appendGridItems();
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '<span>المزيد من الأخبار</span>';
    setTimeout(function() {
      const container = document.getElementById('sbLoadMoreContainer');
      if (container) container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 100);
  }
}

function renderMostRead() {
  const list = document.getElementById('sbMostReadList');
  if (!list) return;
  const items = allArticles.slice(0, 5);
  list.innerHTML = items.map((a, i) => {
    const tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
      ? '<span class="sb-most-read-cat">' + esc(a.tags[0]) + '</span>'
      : '';
    return '<div class="sb-most-read-item" tabindex="0" role="button" onclick="goto(\'' + escId(a.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\'Space\'){event.preventDefault();this.click()}">' +
      '<span class="sb-most-read-num">' + (i + 1) + '</span>' +
      '<div class="sb-most-read-info">' + tagsHtml +
      '<h4>' + esc(a.title) + '</h4></div></div>';
  }).join('');
}

function renderFooterTags() {
  const list = document.getElementById('sbFooterTags');
  if (!list) return;
  const counts = countTags();
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const top8 = sorted.slice(0, 8);
  list.innerHTML = top8.map(([tag]) =>
    '<li><a href="javascript:void(0)" onclick="filterByTag(\'' + escAttr(tag) + '\');window.scrollTo({top:0,behavior:\'smooth\'})">' + esc(tag) + '</a></li>'
  ).join('');
}

function renderRelativeTimes() {
  document.querySelectorAll('.sb-relative-time').forEach(function(el) {
    var pub = el.getAttribute('data-pub');
    if (pub) el.textContent = formatRelativeTime(pub);
  });
}

function getHijriDate(date) {
  try {
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic', {day:'numeric',month:'long',year:'numeric'}).format(date);
  } catch(e) { return ''; }
}

function updateLastUpdate() {
  const now = new Date();
  const month = ARABIC_MONTHS[now.getMonth()];
  const el = document.getElementById('sbLastUpdate');
  if (el) el.textContent = now.getDate() + ' ' + month + ' ' + now.getFullYear() + ' | ' + getHijriDate(now);
  const timeEl = document.getElementById('sbHeaderTime');
  if (timeEl) {
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    timeEl.textContent = h + ':' + m;
  }
}

function filterByTag(tag) {
  activeTag = (activeTag === tag) ? null : tag;
  applyTagFilter();
  renderTagCloud();
  renderGrid();
  closeMenu();
  if (activeTag) { window.location.hash = 'tag=' + encodeURIComponent(activeTag); }
  else { window.location.hash = ''; }
  const grid = document.getElementById('sbGrid');
  if (grid) window.scrollTo({top: grid.offsetTop - 80, behavior: 'smooth'});
}

function clearTagFilter() {
  activeTag = null;
  applyTagFilter();
  renderTagCloud();
  renderGrid();
  window.location.hash = '';
}

/* ── Smart search: Arabic/English normalization, aliases, partial and typo-tolerant matching, ranked ── */
const SB_ALIASES = [
  ['gta','جي تي ايه','جي تي اي','جتا','جي تي اى'],['ps5','بلايستيشن 5','بلاي ستيشن 5','بي اس 5'],['ps4','بلايستيشن 4'],['playstation','بلايستيشن','بلاي ستيشن'],
  ['iphone','ايفون'],['ipad','ايباد'],['apple','ابل'],['samsung','سامسونج','سامسونغ'],['google','جوجل','غوغل'],['openai','اوبن ايه اي','اوبن اي اي'],
  ['chatgpt','شات جي بي تي','شات جبت'],['nvidia','انفيديا','نفيديا'],['xbox','اكس بوكس','اكسبوكس'],['android','اندرويد'],['rockstar','روكستار'],
  ['microsoft','مايكروسوفت','ميكروسوفت'],['whatsapp','واتساب','واتس اب'],['tesla','تسلا'],['huawei','هواوي'],['xiaomi','شاومي'],['nintendo','نينتندو'],
  ['steam','ستيم'],['meta','ميتا'],['windows','ويندوز'],['intel','انتل'],['amazon','امازون'],['sony','سوني'],['youtube','يوتيوب'],['facebook','فيسبوك','فيس بوك'],
  ['instagram','انستجرام','انستغرام'],['telegram','تيليجرام','تلجرام','تليجرام'],['tiktok','تيك توك'],['ai','ذكاء اصطناعي','الذكاء الاصطناعي'],['elon musk','ايلون ماسك'],
  ['bitcoin','بيتكوين'],['anthropic','انثروبيك'],['claude','كلود'],['gemini','جيميني'],['deepseek','ديب سيك'],['switch','سويتش'],['oppo','اوبو'],['vivo','فيفو'],['honor','هونر']
];
function sbNorm(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0)
    .replace(/[^a-z0-9\u0621-\u064A\s]/g, ' ').replace(/(\d)([a-z\u0621-\u064A])/g, '$1 $2').replace(/([a-z\u0621-\u064A])(\d)/g, '$1 $2').replace(/\s+/g, ' ').trim();
}
const SB_ALIAS_N = SB_ALIASES.map(g => g.map(sbNorm));
function sbForms(nq) {
  const forms = new Set([nq]);
  const wrap = ' ' + nq + ' ';
  SB_ALIAS_N.forEach(g => g.forEach(v => {
    if (wrap.indexOf(' ' + v + ' ') >= 0) g.forEach(o => { if (o !== v) forms.add(wrap.replace(' ' + v + ' ', ' ' + o + ' ').trim()); });
  }));
  return Array.from(forms);
}
function sbLev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let min = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < min) min = cur[j];
    }
    if (min > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
function sbIndex(a) {
  if (a._s) return a._s;
  const t = sbNorm(a.title), ex = sbNorm(a.excerpt + ' ' + (a.meta_description || '')), bd = sbNorm(a.body),
    tg = (Array.isArray(a.tags) ? a.tags : []).map(sbNorm), kw = sbNorm((a.focus_keyword || '') + ' ' + (a.secondary_keywords || []).join(' '));
  const words = new Set((t + ' ' + tg.join(' ') + ' ' + kw).split(' ').filter(w => w.length > 2));
  return (a._s = { t, tc: t.replace(/ /g, ''), ex, exc: ex.replace(/ /g, ''), bd, bdc: bd.replace(/ /g, ''), tg, tgc: tg.map(x => x.replace(/ /g, '')), kw, kwc: kw.replace(/ /g, ''), words: Array.from(words) });
}
function sbHas(h, hc, f, fc) {
  if (!f) return false;
  if (/^[a-z0-9 ]+$/.test(f) && fc.length <= 4 && !/\d/.test(f)) return (' ' + h + ' ').indexOf(' ' + f + ' ') >= 0 || (fc.length === 4 && h.indexOf(f) >= 0);
  if (h.indexOf(f) >= 0) return true;
  return (f.indexOf(' ') >= 0 || /\d/.test(f)) && hc.indexOf(fc) >= 0;
}
function sbScoreForm(s, f, loose) {
  const fc = f.replace(/ /g, ''); if (!fc) return 0;
  let sc = 0;
  if (sbHas(s.t, s.tc, f, fc)) sc = Math.max(sc, 100 + (s.t.indexOf(f) === 0 ? 20 : 0));
  s.tg.forEach((x, i) => { if (x === f) sc = Math.max(sc, 95); else if (sbHas(x, s.tgc[i], f, fc)) sc = Math.max(sc, 70); });
  if (sbHas(s.kw, s.kwc, f, fc)) sc = Math.max(sc, 60);
  if (sbHas(s.ex, s.exc, f, fc)) sc = Math.max(sc, 40);
  if (sbHas(s.bd, s.bdc, f, fc)) sc = Math.max(sc, 20);
  if (!sc && loose) { // all words present somewhere (any order)
    const toks = f.split(' ');
    if (toks.length > 1 && toks.every(w => s.t.indexOf(w) >= 0 || s.ex.indexOf(w) >= 0 || s.bd.indexOf(w) >= 0 || s.tg.some(x => x.indexOf(w) >= 0))) sc = 15 + toks.filter(w => s.t.indexOf(w) >= 0).length * 5;
  }
  return sc;
}
function sbFuzzy(s, nq) {
  const all = nq.split(' '), toks = all.filter(w => w.length >= 4); if (!toks.length) return 0;
  let total = 0;
  for (const w of all.filter(w => w.length < 4)) { if (!(' ' + s.t + ' ' + s.tg.join(' ') + ' ').includes(w)) return 0; }
  for (const w of toks) {
    const max = w.length >= 8 ? 2 : 1; let ok = false;
    for (const x of s.words) { if (sbLev(w, x, max) <= max || (x.length > w.length && sbLev(w, x.slice(0, w.length), 1) <= 1 && w.length >= 5)) { ok = true; break; } }
    if (!ok) return 0; total += 1;
  }
  return 10 + total;
}
function sbSearch(list, query) {
  const nq = sbNorm(query); if (!nq) return list.slice();
  const forms = sbForms(nq), res = [];
  list.forEach((a, i) => { const s = sbIndex(a); let sc = 0; forms.forEach(f => { sc = Math.max(sc, sbScoreForm(s, f, f === nq)); }); if (sc) res.push([a, sc, i]); });
  if (!res.length) list.forEach((a, i) => { const sc = sbFuzzy(sbIndex(a), nq); if (sc) res.push([a, sc, i]); });
  res.sort((x, y) => y[1] - x[1] || x[2] - y[2]); // ties keep newest-first order of the list
  return res.map(r => r[0]);
}

let searchTimer;
function filterSearch(query) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(function() {
    if (!query.trim()) {
      if (activeTag) { applyTagFilter(); }
      else { filteredArticles = [...allArticles]; }
    } else {
      const q = query.trim().toLowerCase();
      filteredArticles = sbSearch(allArticles, q);
      if (typeof gtag === 'function') gtag('event', 'search_used', { search_term: q });
    }
    renderGrid();
    const countEl = document.getElementById('sbSearchCount');
    if (countEl) { countEl.textContent = filteredArticles.length === allArticles.length ? '' : 'نتائج البحث: ' + filteredArticles.length + ' مقال'; }
    const grid = document.getElementById('sbGrid');
    if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, 250);
}

/* ── Navigation ── */
function toggleMenu() {
  const nav = document.getElementById('sbNav');
  const overlay = document.getElementById('sbOverlay');
  const btn = document.querySelector('.sb-menu-btn');
  const isOpen = nav.classList.toggle('open');
  overlay.classList.toggle('show');
  document.body.style.overflow = isOpen ? 'hidden' : '';
  if (btn) btn.setAttribute('aria-expanded', isOpen);
}
function closeMenu() {
  const nav = document.getElementById('sbNav');
  const overlay = document.getElementById('sbOverlay');
  nav.classList.remove('open');
  overlay.classList.remove('show');
  document.body.style.overflow = '';
  const btn = document.querySelector('.sb-menu-btn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}
function toggleSearch() {
  const bar = document.getElementById('sbSearchBar');
  bar.classList.toggle('show');
  if (bar.classList.contains('show')) {
    setTimeout(function() { document.getElementById('sbSearchInput').focus(); }, 100);
  }
}
function closeSearch() {
  document.getElementById('sbSearchBar').classList.remove('show');
  document.getElementById('sbSearchInput').value = '';
  filterSearch('');
}

function handleKeydown(e) {
  if (e.key === 'Escape') {
    const nav = document.getElementById('sbNav');
    if (nav && nav.classList.contains('open')) closeMenu();
    const bar = document.getElementById('sbSearchBar');
    if (bar && bar.classList.contains('show')) closeSearch();
  }
}
document.addEventListener('keydown', handleKeydown);

/* ── Utility ── */
function esc(s) { if (!s) return ''; var d = document.createElement('div'); d.appendChild(document.createTextNode(s)); return d.innerHTML; }
function escAttr(s) { return (s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
function escId(id) { return encodeURIComponent(id || ''); }

function formatDate(d) {
  if (!d) return '';
  try {
    const dt = new Date(d);
    return ARABIC_DAYS[dt.getDay()] + '، ' + dt.getDate() + ' ' + ARABIC_MONTHS[dt.getMonth()] + ' ' + dt.getFullYear();
  } catch(e) { return d; }
}
function formatDateShort(d) {
  if (!d) return '';
  try {
    const dt = new Date(d);
    return dt.getDate() + ' ' + ARABIC_MONTHS[dt.getMonth()];
  } catch(e) { return d; }
}
function getPubDate(a) { return a.published_at || a.date || a.created_at || ''; }

function formatRelativeTime(dateStr) {
  if (!dateStr) return '';
  const now = Date.now();
  const pub = new Date(dateStr).getTime();
  if (isNaN(pub)) return '';
  const diffMs = now - pub;
  if (diffMs < 0) return 'الآن';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'الآن';
  if (mins < 60) {
    if (mins === 1) return 'منذ دقيقة';
    if (mins === 2) return 'منذ دقيقتين';
    if (mins <= 10) return 'منذ ' + mins + ' دقائق';
    return 'منذ ' + mins + ' دقيقة';
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    if (hours === 1) return 'منذ ساعة';
    if (hours === 2) return 'منذ ساعتين';
    if (hours <= 10) return 'منذ ' + hours + ' ساعات';
    return 'منذ ' + hours + ' ساعة';
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    if (days === 1) return 'منذ يوم';
    if (days === 2) return 'منذ يومين';
    if (days <= 10) return 'منذ ' + days + ' أيام';
    return 'منذ ' + days + ' يومًا';
  }
  const weeks = Math.floor(days / 7);
  if (weeks < 5) {
    if (weeks === 1) return 'منذ أسبوع';
    if (weeks === 2) return 'منذ أسبوعين';
    if (weeks <= 10) return 'منذ ' + weeks + ' أسابيع';
    return 'منذ ' + weeks + ' أسبوعًا';
  }
  const months = Math.floor(days / 30);
  if (months < 12) {
    if (months === 1) return 'منذ شهر';
    if (months === 2) return 'منذ شهرين';
    if (months <= 10) return 'منذ ' + months + ' أشهر';
    return 'منذ ' + months + ' شهرًا';
  }
  const years = Math.floor(months / 12);
  if (years === 1) return 'منذ سنة';
  if (years === 2) return 'منذ سنتين';
  if (years <= 10) return 'منذ ' + years + ' سنوات';
  return 'منذ ' + years + ' سنة';
}

function formatExactDateTime(dateStr) {
  if (!dateStr) return '';
  try {
    const dt = new Date(dateStr);
    if (isNaN(dt.getTime())) return dateStr;
    const h = String(dt.getHours()).padStart(2, '0');
    const m = String(dt.getMinutes()).padStart(2, '0');
    return dt.getDate() + ' ' + ARABIC_MONTHS[dt.getMonth()] + ' ' + dt.getFullYear() + ' • ' + h + ':' + m;
  } catch(e) { return dateStr; }
}

function getRelativeTimeHtml(dateStr) {
  if (!dateStr) return '';
  return '<span class="sb-relative-time" data-pub="' + dateStr + '">' + formatRelativeTime(dateStr) + '</span>';
}

function getFreshnessBadge(dateStr) {
  if (!dateStr) return '';
  const now = Date.now();
  const pub = new Date(dateStr).getTime();
  if (isNaN(pub)) return '';
  const diffMs = now - pub;
  const hours = Math.floor(diffMs / 3600000);
  if (hours < 1) return '<span class="sb-freshness-badge">جديد</span>';
  if (hours < 24) return '<span class="sb-freshness-badge sb-freshness-recent">' + formatRelativeTime(dateStr) + '</span>';
  return '';
}

function goto(id) { var p = window.__urlMap && window.__urlMap[id]; window.location.href = p ? p : 'article.html?id=' + escId(id); }
fetch('/data/articles/url-map.json').then(function(r){return r.json()}).then(function(m){window.__urlMap=m}).catch(function(){});

/* ── Related Articles (Semantic) ── */
function getRelatedArticles(article, count) {
  count = count || 4;
  const articleEntities = [];
  if (article.primary_company) articleEntities.push(article.primary_company.toLowerCase());
  if (article.secondary_company) articleEntities.push(article.secondary_company.toLowerCase());
  if (Array.isArray(article.products)) articleEntities.push(...article.products.map(s => (s || '').toLowerCase()).filter(Boolean));
  if (Array.isArray(article.technologies)) articleEntities.push(...article.technologies.map(s => (s || '').toLowerCase()).filter(Boolean));
  if (Array.isArray(article.ai_models)) articleEntities.push(...article.ai_models.map(s => (s || '').toLowerCase()).filter(Boolean));
  if (Array.isArray(article.people)) articleEntities.push(...article.people.map(s => (s || '').toLowerCase()).filter(Boolean));
  if (Array.isArray(article.countries)) articleEntities.push(...article.countries.map(s => (s || '').toLowerCase()).filter(Boolean));
  const articleTags = Array.isArray(article.tags) ? article.tags : [];
  const scored = [];
  for (const a of allArticles) {
    if (a.id === article.id) continue;
    if (a.status !== 'published') continue;
    let entityScore = 0;
    const aEntities = [];
    if (a.primary_company) aEntities.push(a.primary_company.toLowerCase());
    if (a.secondary_company) aEntities.push(a.secondary_company.toLowerCase());
    if (Array.isArray(a.products)) aEntities.push(...a.products.map(s => (s || '').toLowerCase()).filter(Boolean));
    if (Array.isArray(a.technologies)) aEntities.push(...a.technologies.map(s => (s || '').toLowerCase()).filter(Boolean));
    if (Array.isArray(a.ai_models)) aEntities.push(...a.ai_models.map(s => (s || '').toLowerCase()).filter(Boolean));
    if (Array.isArray(a.people)) aEntities.push(...a.people.map(s => (s || '').toLowerCase()).filter(Boolean));
    if (Array.isArray(a.countries)) aEntities.push(...a.countries.map(s => (s || '').toLowerCase()).filter(Boolean));
    for (const ent of articleEntities) {
      if (aEntities.some(e => e === ent)) entityScore += 5;
      if (aEntities.some(e => e.includes(ent) || ent.includes(e))) entityScore += 2;
    }
    let tagScore = 0;
    const aTags = Array.isArray(a.tags) ? a.tags : [];
    for (const tag of articleTags) {
      if (aTags.some(t => t.toLowerCase() === tag.toLowerCase())) tagScore += 2;
      if (aTags.some(t => t.toLowerCase().includes(tag.toLowerCase()) || tag.toLowerCase().includes(t.toLowerCase()))) tagScore += 1;
    }
    const totalScore = entityScore + tagScore;
    if (totalScore > 0) scored.push({ article: a, score: totalScore, entityScore: entityScore });
  }
  let related = scored.sort((x, y) => y.score - x.score || y.entityScore - x.entityScore).slice(0, count).map(x => x.article);
  if (related.length < count) {
    const more = allArticles.filter(a => a.id !== article.id && a.status === 'published' && !related.some(r => r.id === a.id));
    more.sort(() => Math.random() - 0.5);
    related = related.concat(more.slice(0, count - related.length));
  }
  return related;
}

function renderRelatedArticles(article) {
  const container = document.getElementById('sbRelatedArticles');
  if (!container) return;
  const aiLinks = Array.isArray(article.internal_links) ? article.internal_links : [];
  const semantic = getRelatedArticles(article, 6);
  const usedIds = new Set();
  const seen = [];
  for (const link of aiLinks) {
    if (usedIds.has(link.id)) continue;
    usedIds.add(link.id);
    const match = allArticles.find(a => a.id === link.id && a.status === 'published');
    if (match) {
      seen.push(match);
    } else {
      seen.push({ id: link.id, title: link.title, techdose_link: link.techdose_link, tags: [] });
    }
  }
  for (const a of semantic) {
    if (usedIds.has(a.id)) continue;
    usedIds.add(a.id);
    if (seen.length >= 4) break;
    seen.push(a);
  }
  if (seen.length === 0) { container.innerHTML = ''; return; }
  const html = seen.map(a => {
    const hasInternalLink = aiLinks.some(l => l.id === a.id);
    const badgeHtml = hasInternalLink ? '<span class="sb-related-badge">مختار</span>' : '';
    return '<div class="sb-related-item" tabindex="0" role="button" onclick="goto(\'' + escId(a.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\'Space\'){event.preventDefault();this.click()}">' +
    '<img src="' + resolveImage(a) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="90" height="65" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
    '<div class="sb-related-info">' + badgeHtml + '<span class="sb-related-tag">' + esc(Array.isArray(a.tags) && a.tags.length > 0 ? a.tags[0] : 'تقنية') + '</span>' +
    '<h4>' + esc(a.title) + '</h4></div></div>';
  }).join('');
  container.innerHTML = '<section class="sb-related-section"><h2>مقالات ذات صلة</h2><div class="sb-related-grid">' + html + '</div></section>';
}

function injectAdsIntoBody(bodyHtml) {
  if (!bodyHtml) return '';
  const pRegex = /<p[^>]*>[\s\S]*?<\/p>/gi;
  const paragraphs = bodyHtml.match(pRegex);
  if (!paragraphs || paragraphs.length < 3) return bodyHtml;
  let result = '';
  for (let i = 0; i < paragraphs.length; i++) {
    result += paragraphs[i];
    if (i === 2) { result += '<div class="ad-inline-placeholder" data-ad-pos="after-intro"></div>'; }
    else if (i === Math.floor(paragraphs.length / 2)) { result += '<div class="ad-inline-placeholder" data-ad-pos="middle"></div>'; }
    else if (i === paragraphs.length - 2) { result += '<div class="ad-inline-placeholder" data-ad-pos="before-end"></div>'; }
  }
  return result;
}

/* ── Toast ── */
function showToast(msg) {
  var t = document.getElementById('sb-toast');
  if (!t) return;
  t.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>' + msg;
  t.classList.add('show');
  clearTimeout(t._hide);
  t._hide = setTimeout(function() { t.classList.remove('show'); }, 2500);
}
function copyArticleLink() {
  var url = window.location.href;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(function() { showToast('تم نسخ رابط المقال'); }).catch(function() { fallbackCopy(url); });
  } else {
    fallbackCopy(url);
  }
}
function fallbackCopy(url) {
  var ta = document.createElement('textarea');
  ta.value = url;
  ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); showToast('تم نسخ رابط المقال'); } catch(e) {}
  document.body.removeChild(ta);
}

/* ── Article Page ── */
async function loadArticle() {
  const main = document.getElementById('sbArticleMain');
  if (!main) return;
  const spinner = document.getElementById('loading-spinner');
  if (spinner) spinner.style.display = 'block';
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  if (!id) { if (spinner) spinner.style.display = 'none'; main.innerHTML = '<div class="sb-container"><div class="sb-loading">⚠ معرف المقال غير موجود</div></div>'; return; }
  try {
    let a = null;
    for (let attempt = 0; attempt < 4 && !a; attempt++) {
      if (attempt > 0 || allArticles.length === 0) {
        if (attempt > 0) await new Promise(function(r) { setTimeout(r, 5000); });
        const data = await fetchIndex();
        allArticles = (Array.isArray(data) ? data : (data.articles || [])).filter(function(x) { return x.status === 'published'; });
      }
      a = allArticles.find(function(art) { return art.id === id; });
    }
    if (!a) throw new Error('لم يتم العثور على المقال');
    const title = a.title_ar || a.title || '';
    const cleanTitle = esc(title);
    const desc = (a.excerpt || '').substring(0, 160);
    const descFull = (a.excerpt || '').substring(0, 200);
    const img = resolveImage(a);
    const url = 'https://td-arabi.com/article.html?id=' + encodeURIComponent(a.id);
    const tagsArr = Array.isArray(a.tags) ? a.tags : [];
    const tagsStr = tagsArr.join(', ');
    const pubDateIso = getPubDate(a) || '';
    const formattedDate = formatExactDateTime(pubDateIso);
    const relativeDate = getRelativeTimeHtml(pubDateIso);
    const wordCount = (a.body || a.content || '').split(/\s+/).filter(Boolean).length;
    const readingTime = Math.max(1, Math.ceil(wordCount / 200));
    const readingTimeStr = readingTime + ' دقائق';

    document.title = title + ' | TD بالعربي';
    const setMeta = function(selector, prop, val) {
      var el = document.querySelector(selector);
      if (el) { if (prop) el[prop] = val; else el.content = val; }
    };
    setMeta('meta[name="description"]', 'content', desc);
    setMeta('meta[name="author"]', 'content', 'TD بالعربي');
    setMeta('meta[name="news_keywords"]', 'content', tagsStr);
    setMeta('[property="og:title"]', 'content', title + ' | TD بالعربي');
    setMeta('[property="og:description"]', 'content', desc);
    setMeta('[property="og:image"]', 'content', img);
    setMeta('[property="og:url"]', 'content', url);
    setMeta('[name="twitter:title"]', 'content', title + ' | TD بالعربي');
    setMeta('[name="twitter:description"]', 'content', desc);
    setMeta('[name="twitter:image"]', 'content', img);
    setMeta('link[rel="canonical"]', 'href', url);

    const tagsHtml = tagsArr.map(t => '<a href="category.html?tag=' + encodeURIComponent(t) + '" class="sb-article-tag">' + esc(t) + '</a>').join('');
    const bodyWithAds = a.body ? injectAdsIntoBody(a.body) : '';
    const breadcrumbHtml = '<nav class="sb-breadcrumb" aria-label="مسار المقال"><a href="index.html">الرئيسية</a> / <span>' + cleanTitle + '</span></nav>';
    injectBreadcrumbSchema(url, cleanTitle);
    const shareUrl = encodeURIComponent(url);
    const shareTitle = encodeURIComponent(title + ' | TD بالعربي');
    const shareSvgCopy = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
    const shareSvgX = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';
    const shareSvgTg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>';
    const shareSvgWa = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>';
    const shareSvgFb = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>';
    const shareHtml = '<div class="sb-share-buttons">' +
      '<button class="sb-share sb-share-copy" id="sb-copy-link-btn" aria-label="نسخ الرابط">' + shareSvgCopy + '</button>' +
      '<a href="https://wa.me/?text=' + shareTitle + '%20' + shareUrl + '" target="_blank" rel="noopener" class="sb-share sb-share-whatsapp" aria-label="مشاركة على واتساب">' + shareSvgWa + '</a>' +
      '<a href="https://t.me/share/url?url=' + shareUrl + '&text=' + shareTitle + '" target="_blank" rel="noopener" class="sb-share sb-share-telegram" aria-label="مشاركة على تيليجرام">' + shareSvgTg + '</a>' +
      '<a href="https://www.facebook.com/sharer/sharer.php?u=' + shareUrl + '" target="_blank" rel="noopener" class="sb-share sb-share-facebook" aria-label="مشاركة على فيسبوك">' + shareSvgFb + '</a>' +
      '<a href="https://twitter.com/intent/tweet?text=' + shareTitle + '&url=' + shareUrl + '" target="_blank" rel="noopener" class="sb-share sb-share-twitter" aria-label="مشاركة على X">' + shareSvgX + '</a>' +
      '</div>';

    if (!document.querySelector('.sb-progress-bar')) {
      var pb = document.createElement('div');
      pb.className = 'sb-progress-bar';
      pb.innerHTML = '<div class="sb-progress-fill" id="sbProgressFill"></div>';
      document.body.appendChild(pb);
      window.addEventListener('scroll', function() {
        var scrollTop = window.scrollY;
        var docHeight = document.documentElement.scrollHeight - window.innerHeight;
        var pct = docHeight > 0 ? Math.min(scrollTop / docHeight * 100, 100) : 0;
        var fill = document.getElementById('sbProgressFill');
        if (fill) fill.style.width = pct + '%';
      }, { passive: true });
    }

    var articleSkeleton = document.getElementById('sbArticleSkeleton');
    if (articleSkeleton) articleSkeleton.style.display = 'none';

    main.innerHTML = '<div class="sb-container"><article class="sb-article">' +
      breadcrumbHtml +
      shareHtml +
      '<img src="' + img + '" alt="' + cleanTitle + '" loading="lazy" decoding="async" width="740" height="420" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
      (tagsHtml ? '<div class="sb-article-tags">' + tagsHtml + '</div>' : '') +
      '<h1>' + cleanTitle + '</h1>' +
      '<div class="sb-article-meta"><div class="sb-article-author"><svg width="28" height="28" viewBox="0 0 28 28" fill="none" style="border-radius:50%;background:var(--accent,#2563eb);padding:4px"><path d="M14 14c3.314 0 6-2.686 6-6s-2.686-6-6-6-6 2.686-6 6 2.686 6 6 6zm0 2c-5.333 0-10 2.686-10 6v2h20v-2c0-3.314-4.667-6-10-6z" fill="#fff"/></svg>فريق TD بالعربي</div><span>' + esc(a.source_name || a.source || 'TD بالعربي') + '</span><span>' + readingTimeStr + '</span></div>' +
      '<div class="sb-article-datetime">' + formattedDate + ' <span class="sb-article-relative">' + relativeDate + '</span></div>' +
      (a.excerpt ? '<div class="sb-article-body"><p><strong>' + esc(a.excerpt) + '</strong></p></div>' : '') +
      (bodyWithAds ? '<div class="sb-article-body">' + bodyWithAds + '</div>' : '') +
      (tagsHtml ? '<div class="sb-article-tags">' + tagsHtml + '</div>' : '') +
      '<div id="ad-before-related"></div>' +
      '<div id="sbRelatedArticles"></div>' +
      '</article><aside class="sb-article-sidebar">' +
      '<div class="sb-ad-sticky"><div id="ad-sidebar-skyscraper"></div></div></aside></div>';

    const adBeforeRelated = document.getElementById('ad-before-related');
    if (adBeforeRelated) adBeforeRelated.replaceWith(createAdsterra('8650abbaa1fd85a5ced9afc2f1f57777', 'iframe', 250, 300));
    const adSkyscraper = document.getElementById('ad-sidebar-skyscraper');
    if (adSkyscraper) {
      const wrap = createAdsterra('c229277af38c3a4d4544dfc44e87757f', 'iframe', 600, 160);
      wrap.className = 'ad-container';
      wrap.style.cssText = 'text-align:center;margin:0;position:sticky;top:80px';
      adSkyscraper.replaceWith(wrap);
    }
    document.querySelectorAll('.ad-inline-placeholder').forEach(function(el) {
      const pos = el.getAttribute('data-ad-pos');
      if (pos === 'after-intro') { el.replaceWith(createAdsterra('8650abbaa1fd85a5ced9afc2f1f57777', 'iframe', 250, 300)); }
      else if (pos === 'middle') { el.replaceWith(createAdsterra('dc29c63238688f937f7bb9cfb4bf3962', 'iframe', 90, 728)); }
      else if (pos === 'before-end') { el.replaceWith(createAdsterra('8650abbaa1fd85a5ced9afc2f1f57777', 'iframe', 250, 300)); }
    });
    var copyBtn = document.getElementById('sb-copy-link-btn');
    if (copyBtn) copyBtn.addEventListener('click', copyArticleLink);
    renderRelatedArticles(a);
    injectNewsArticleSchema(a);
    if (typeof gtag === 'function') gtag('event', 'article_open', { article_id: a.id, article_title: a.title });
  } catch(e) {
    main.innerHTML = '<div class="sb-container" style="text-align:center;padding:80px 20px"><div style="font-size:48px;margin-bottom:15px;">⚠️</div><h2 style="margin-bottom:10px;">تعذر تحميل المقال</h2><p>يرجى التحقق من اتصالك بالإنترنت والمحاولة مرة أخرى</p><button onclick="location.reload()" style="margin-top:20px;background:var(--accent,#2563eb);color:#fff;border:none;padding:10px 25px;border-radius:6px;cursor:pointer;font-size:14px">إعادة المحاولة</button></div>';
  } finally {
    if (spinner) spinner.style.display = 'none';
  }
}

function injectNewsArticleSchema(a) {
  var existing = document.getElementById('newsarticle-schema');
  if (existing) existing.remove();
  const pubDate = getPubDate(a) || new Date().toISOString();
  const url = 'https://td-arabi.com/article.html?id=' + encodeURIComponent(a.id);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title_ar || a.title || '',
    description: (a.excerpt || '').substring(0, 300),
    image: resolveImage(a),
    author: { '@type': 'Organization', name: 'TD بالعربي' },
    publisher: { '@type': 'Organization', name: 'TD بالعربي', logo: { '@type': 'ImageObject', url: 'https://td-arabi.com/img/og-image.png' } },
    datePublished: pubDate,
    dateModified: pubDate,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url }
  };
  const el = document.createElement('script');
  el.type = 'application/ld+json';
  el.textContent = JSON.stringify(schema);
  document.head.appendChild(el);
}

function injectBreadcrumbSchema(url, title) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': [
      { '@type': 'ListItem', 'position': 1, 'name': 'الرئيسية', 'item': 'https://td-arabi.com/' },
      { '@type': 'ListItem', 'position': 2, 'name': title, 'item': url }
    ]
  };
  const el = document.createElement('script');
  el.type = 'application/ld+json';
  el.textContent = JSON.stringify(schema);
  document.head.appendChild(el);
}

/* ── Category Page ── */
async function loadCategory() {
  const main = document.getElementById('sbCategoryMain');
  if (!main) return;
  const spinner = document.getElementById('loading-spinner');
  if (spinner) spinner.style.display = 'block';
  const params = new URLSearchParams(window.location.search);
  const cat = params.get('cat') || params.get('tag') || '';
  try {
    if (allArticles.length === 0) {
      const data = await fetchIndex(true);
      allArticles = (Array.isArray(data) ? data : (data.articles || [])).filter(a => a.status === 'published');
    }
    var skeleton = document.getElementById('sbCategorySkeleton');
    if (skeleton) skeleton.style.display = 'none';
    var content = document.getElementById('sbCategoryContent');
    if (content) content.style.display = '';
    const catNames = { ai:'الذكاء الاصطناعي', companies:'شركات', cybersecurity:'أمن سيبراني', phones:'هواتف ذكية', ev:'سيارات كهربائية', security:'أمن سيبراني', mobile:'هواتف ذكية' };
    const catName = catNames[cat] || cat || 'جميع المقالات';
    var titleEl = document.getElementById('sbCategoryTitle');
    if (titleEl) titleEl.textContent = catName;
    const filtered = cat ? allArticles.filter(a => Array.isArray(a.tags) && a.tags.some(t => t.toLowerCase() === cat.toLowerCase() || t.toLowerCase().includes(cat.toLowerCase()))) : allArticles;
    var countEl = document.getElementById('sbCategoryCount');
    if (countEl) countEl.textContent = filtered.length + ' مقال';
    var chips = document.getElementById('sbCategoryChips');
    if (chips) {
      chips.innerHTML = Object.entries(catNames).map(function(e) {
        var active = e[0] === cat ? ' sb-cat-chip-active' : '';
        return '<a href="category.html?cat=' + e[0] + '" class="sb-cat-chip' + active + '">' + e[1] + '</a>';
      }).join('');
    }
    var grid = document.getElementById('sbCategoryGrid');
    if (!grid) return;
    if (filtered.length === 0) {
      grid.innerHTML = '<div class="sb-empty-state">لا توجد مقالات في هذا التصنيف</div>';
      return;
    }
    grid.innerHTML = filtered.map(function(a) {
      var tagsHtml = Array.isArray(a.tags) && a.tags.length > 0
        ? a.tags.slice(0, 2).map(function(t) { return '<span class="sb-card-tag">' + esc(t) + '</span>'; }).join('')
        : '';
      return '<div class="sb-card" tabindex="0" role="button" onclick="goto(\'' + escId(a.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\'Space\'){event.preventDefault();this.click()}">' +
        '<img src="' + resolveImage(a) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="400" height="210" onerror="this.onerror=null;this.src=\'" + ENTITY_IMAGES.default + "\'">' +
        '<div class="sb-card-body">' +
        (tagsHtml ? '<div class="sb-card-tags">' + tagsHtml + '</div>' : '') +
        '<h3>' + esc(a.title) + '</h3>' +
        (a.excerpt ? '<p>' + esc(a.excerpt) + '</p>' : '') +
        '<div class="sb-card-meta"><span>' + esc(a.source_name || a.source || 'TD بالعربي') + '</span><span>' + getRelativeTimeHtml(getPubDate(a)) + '</span></div></div></div>';
    }).join('');
    if (typeof gtag === 'function') gtag('event', 'category_view', { category: cat || 'all' });
  } catch(e) {
    var skeleton2 = document.getElementById('sbCategorySkeleton');
    if (skeleton2) skeleton2.style.display = 'none';
    var content2 = document.getElementById('sbCategoryContent');
    if (content2) { content2.style.display = ''; content2.innerHTML = '<div class="sb-loading">⚠ تعذر تحميل التصنيف</div>'; }
  } finally {
    if (spinner) spinner.style.display = 'none';
  }
}

/* ── Analytics ── */
const ANALYTICS_KEY = 'td_analytics';
function trackEvent(category, action, label) {
  try {
    let data = JSON.parse(localStorage.getItem(ANALYTICS_KEY) || '[]');
    data.push({ cat: category, action: action, label: label, ts: Date.now() });
    if (data.length > 10000) data = data.slice(-5000);
    localStorage.setItem(ANALYTICS_KEY, JSON.stringify(data));
  } catch(e) {}
}
function trackAdImpression(size) { trackEvent('Ad', 'impression', size); }
function trackAdClick(size) { trackEvent('Ad', 'click', size); }
function trackPageView(page) { trackEvent('Page', 'view', page); }
function trackArticleView(id, title) { trackEvent('Article', 'view', id); }
function initAnalytics() { trackPageView(window.location.pathname); }

function initAnalyticsDashboard() {
  const container = document.getElementById('sbAnalyticsDashboard');
  if (!container) return;
  try {
    const raw = JSON.parse(localStorage.getItem(ANALYTICS_KEY) || '[]');
    const totalViews = raw.filter(e => e.cat === 'Page' && e.action === 'view').length;
    const articleViews = raw.filter(e => e.cat === 'Article').length;
    const adImpressions = raw.filter(e => e.action === 'impression').length;
    const adClicks = raw.filter(e => e.action === 'click').length;
    const ctr = adImpressions > 0 ? ((adClicks / adImpressions) * 100).toFixed(2) : '0.00';
    const estRevenue = (adImpressions * 0.002).toFixed(2);
    const rpm = totalViews > 0 ? ((estRevenue / totalViews) * 1000).toFixed(2) : '0.00';
    container.innerHTML =
      '<div class="sb-analytics-grid">' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">' + totalViews + '</span><span class="sb-analytics-label">مشاهدة الصفحات</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">' + articleViews + '</span><span class="sb-analytics-label">مشاهدة المقالات</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">' + adImpressions + '</span><span class="sb-analytics-label">ظهور الإعلانات</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">' + adClicks + '</span><span class="sb-analytics-label">نقرات الإعلانات</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">' + ctr + '%</span><span class="sb-analytics-label">نسبة النقر (CTR)</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">$' + estRevenue + '</span><span class="sb-analytics-label">الإيرادات المقدرة</span></div>' +
      '<div class="sb-analytics-card"><span class="sb-analytics-num">$' + rpm + '</span><span class="sb-analytics-label"> RPM</span></div>' +
      '</div>';
    const recent = raw.slice(-20).reverse();
    if (recent.length > 0) {
      container.innerHTML += '<div class="sb-analytics-log"><h3>آخر الأحداث</h3>' +
        recent.map(function(e) {
          return '<div class="sb-analytics-entry"><span>' + (e.cat||'') + '</span><span>' + (e.action||'') + '</span><span class="sb-analytics-ago">' + Math.floor((Date.now() - (e.ts||e.entry||0)) / 60000) + ' دقائق</span></div>';
        }).join('') +
        '</div>';
    }
  } catch(e) {
    container.innerHTML = '<div class="sb-loading">⚠ تعذر تحميل التحليلات</div>';
  }
}

/* ── Scroll Handler ── */
(function() {
  var backToTop = document.getElementById('back-to-top');
  if (backToTop) {
    window.addEventListener('scroll', function() {
      backToTop.style.display = window.scrollY > 500 ? 'flex' : 'none';
    }, { passive: true });
  }
})();

/* ── Init ── */
if (document.getElementById('sbGrid')) { loadIndex(); setInterval(function() { loadIndex(); }, 30000); setInterval(function() { updateLastUpdate(); renderRelativeTimes(); }, 60000); updateLastUpdate(); }
if (document.getElementById('sbArticleMain')) { loadArticle(); initAnalytics(); }
if (document.getElementById('sbCategoryMain')) { loadCategory(); }
if (document.getElementById('sbAnalyticsDashboard')) { initAnalyticsDashboard(); }
