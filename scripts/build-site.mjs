// Builds the static, crawlable parts of td-arabi.com from data/articles/index.json (+ archive.json):
//   news/<slug>-<id>/index.html  one pre-rendered page per article (og tags, NewsArticle JSON-LD)
//   news/index.html, news/page/N/index.html  crawlable hub pages with real <a href> links
//   sitemap.xml (index), sitemap-pages.xml, sitemap-articles.xml, news-sitemap.xml (last 48 h only)
//   data/articles/url-map.json and entry.path / entry.techdose_link in index.json
// Usage: node scripts/build-site.mjs [--all] [--sitemaps-only] [--out DIR]
import { ensureCard, ensureCleanCard, isWatermarked, lastCleanStatus, binAvailable } from './lib/og-card.mjs';
import fs from 'fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'path';
import { slugify, shortId, articlePath } from './lib/urls.mjs';
import { ensureAdsenseHead } from './adsense-head.mjs';

// Descriptions must never end mid-sentence: the Facebook poster reads og:description,
// and a fixed cut produced posts ending on "مجموعة جديدة من" (owner report, 16 Dec 2026).
function cutSentence(input, max) {
  const s = String(input || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max + 1);
  const ends = [...head.matchAll(/[.!?؟…](?=\s|$)/g)];
  if (ends.length) {
    const cut = head.slice(0, ends[ends.length - 1].index + 1).trim();
    if (cut.length >= Math.min(60, max * 0.4)) return cut;
  }
  // no sentence end inside the limit: take the next one shortly after it rather than stop mid-sentence
  const tail = s.slice(max).match(/[.!?؟…](?=\s|$)/);
  if (tail && max + tail.index + 1 <= max * 1.4) return s.slice(0, max + tail.index + 1).trim();
  const sp = head.lastIndexOf(" ");
  const cut = (sp > 0 ? head.slice(0, sp) : head.slice(0, max)).trim().replace(/[،,;:\-–]+$/, "");
  return cut + "…";
}


const args = process.argv.slice(2);
const ALL = args.includes('--all');
// --only=/news/a/,/news/b/ rebuilds just those article pages (used after a hand-pinned internal link
// changes, so a pin does not need a full 199-page rebuild)
const ONLY = new Set((args.find(x => x.startsWith('--only=')) || '').replace('--only=', '').split(',').map(s => s.trim()).filter(Boolean));
const SITEMAPS_ONLY = args.includes('--sitemaps-only');
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : '.';
// cache-bust /js/pwa.js by its own content hash, so an edited helper is never served stale
const PWA_VER = (() => { try { return crypto.createHash('sha1').update(fs.readFileSync(new URL('../js/pwa.js', import.meta.url))).digest('hex').slice(0, 8); } catch { return 'a1c9f30d'; } })();
const readLabel = (v) => {
  const t = String(v || '').trim();
  const n = parseInt(t, 10);
  if (n === 1) return 'دقيقة قراءة';
  if (!t) return '';
  return t.replace('min read', 'دقائق قراءة');
};
const rj = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const site = { base_url: 'https://td-arabi.com', site_name: 'TD بالعربي', ...rj('data/site.json', {}) };
// every profile the site actually owns; used for the footer and schema sameAs
const SOCIAL_URLS = [site.telegram_url, site.facebook_url, site.instagram_url, site.youtube_url, site.x_url, site.tiktok_url].filter(Boolean);

const BASE = site.base_url;
const INDEX = 'data/articles/index.json';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonLd = o => JSON.stringify(o).replace(/</g, '\\u003c');
const pathOf = articlePath;
const isoClean = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');
const sanitize = h => String(h || '').replace(/<(script|style|iframe|object|embed|form)[\s\S]*?<\/\1>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/javascript:/gi, '').replace(/<h1/gi, '<h2').replace(/<\/h1>/gi, '</h2>');
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// RSS titles often carry numeric entities (&#8217;): decode them so the source block reads naturally
const decodeEnt = s => String(s || '').replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const CATS = Object.fromEntries(rj('data/categories.json', []).map(c => [c.id, c.name]));
// hand-pinned internal links (data/internal-pins.json): a page that must link to a specific article even
// though the automatic related() scoring would not pick it. Each pin: { to, anchor, note, from: [paths] }
const PINS = rj('data/internal-pins.json', { pins: [] }).pins || [];
const catLabel = c => { if (CATS[c]) return CATS[c]; const parts = String(c || '').split('|').map(x => x.trim()).filter(Boolean); if (parts.length === 0 || parts.length > 3) return 'تقنية'; return CATS[parts[0]] || parts[0]; };
const BAD_TAGS = new Set(['تاغ ذو صلة', 'تاغ ثاني', 'تاغ ثالث']);
const fmtDate = d => new Date(d).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo', year: 'numeric', month: 'long', day: 'numeric' });
// byline: one named editor (pen name) with a real author page, not an anonymous "team"
const AUTHOR_SLUG = String(site.author_slug || 'ahmed-samir');
const AUTHOR_PATH = '/author/' + AUTHOR_SLUG + '/';
// cache-buster for the stylesheet: a CSS deploy must never render the site half-styled behind the
// 10-minute GitHub Pages CDN cache, so the URL changes whenever style.css does.
const CSS_V = (() => { try { return crypto.createHash('sha1').update(fs.readFileSync(new URL('../style.css', import.meta.url))).digest('hex').slice(0, 8); } catch { return ''; } })();
function syncCssVersion() {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const q = d + '/' + e.name;
      if (e.isDirectory()) walk(q); else if (e.name.endsWith('.html')) files.push(q);
    }
  };
  walk('.');
  let n = 0;
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    let o = t.replace(/style\.css(?:\?v=[0-9a-f]{0,8})?/g, 'style.css?v=' + CSS_V);
    // one push opt-in on every page: the old block asked for permission on load, the new one only
    // exposes tdPushSubscribe() and lets js/push.js ask inside the visitor's tap (owner 13 Dec 2026)
    o = o.replace(/<script>\s*\/\* Web push, self-hosted \(owner 12 Dec 2026\)[\s\S]*?<\/script>/, PUSH_HEAD);
    // index.html kept a minified copy of the old auto-ask block; normalise it too
    o = o.replace(/<script>\/\* self-hosted web push: ask on load[\s\S]*?<\/script>/, PUSH_HEAD);
    // keep an already-updated block in step with PUSH_HEAD (index.html and older builds)
    o = o.replace(/<script>\s*\/\* Web push, self-hosted\. The permission prompt[\s\S]*?<\/script>/, PUSH_HEAD);
    o = o.replace(/push\.js\?v=\d+/g, 'push.js?v=7');
    if (o !== t) { fs.writeFileSync(f, o); n++; }
  }
  if (n) console.log('css version synced on ' + n + ' pages');
}

// ---------- data ----------
const live = rj(INDEX, []);
const archive = rj('data/articles/archive.json', []);
const seen = new Set();
const articles = [...live, ...archive].filter(a => a && a.id && a.status === 'published' && a.title && !seen.has(a.id) && seen.add(a.id))
  .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0) || String(b.date || '').localeCompare(String(a.date || '')));

// some RSS enclosure URLs were stored with HTML entities (&#038;strip=all): decode them so every
// image URL we emit is a valid URL, not one carrying a stray fragment.
const cleanUrl = u => { let s = String(u || ''); for (let i = 0; i < 3; i++) { const n = s.replace(/&(?:amp;)?#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&(?:amp;)?#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, '&'); if (n === s) break; s = n; } return s; };
for (const a of articles) { if (a.image) a.image = cleanUrl(a.image); if (Array.isArray(a.image_queries)) a.image_queries = a.image_queries.map(cleanUrl); }

// unique paths
const used = new Map();
for (const a of articles) {
  let p = pathOf(a);
  if (used.has(p) && used.get(p) !== a.id) p = p.replace(/\/$/, '') + '-' + a.id.replace(/\D/g, '').slice(-4) + '/';
  used.set(p, a.id); a.path = p;
}
const url = a => BASE + a.path;
const guides = rj('data/guides.json', []);
const guideMatch = a => { const t = ((a.title||'')+' '+(a.tags||[]).join(' ')+' '+(a.excerpt||'')).toLowerCase(); return guides.find(g => (g.match||[]).some(m => t.includes(String(m).toLowerCase()))); };

// write path/techdose_link back into index.json entries (so the front end and feeds can use them)
let changed = false;
for (const a of live) { const m = articles.find(x => x.id === a.id); if (m && (a.path !== m.path || a.techdose_link !== BASE + m.path)) { a.path = m.path; a.techdose_link = BASE + m.path; changed = true; } }
if (changed && OUT === '.') fs.writeFileSync(INDEX, JSON.stringify(live, null, 2) + '\n');
const urlMap = Object.fromEntries(articles.map(a => [a.id, a.path]));
for (const a of articles) if (!a.path && urlMap[a.id]) a.path = urlMap[a.id];
// ---------- Search Console rule (owner, 8 Dec 2026) ----------
// An archived page gets noindex and drops out of the sitemap only when its URL has zero impressions in
// the last 28 days. The numbers come from data/seo/gsc-pages-28d.json (full URL -> impressions).
// Fail-open: a missing, unreadable or empty file means every page stays indexable.
const gscNorm = u => String(u).split('#')[0].split('?')[0].replace(/\/+$/, '') + '/';
let gscPages = null;
try { const raw = JSON.parse(fs.readFileSync('data/seo/gsc-pages-28d.json', 'utf8')); if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length) gscPages = new Set(Object.keys(raw).map(gscNorm)); } catch (e) {}
if (!gscPages) console.log('WARNING: data/seo/gsc-pages-28d.json missing or unreadable - no archive page is blocked (fail-open)');
const archiveIds = new Set(archive.map(a => a && a.id));
let archCount = 0, archBlocked = 0;
// The snapshot only covers pages that already existed when it was exported. A page published after
// that date is simply absent from the file, which is not evidence of zero impressions, so it stays
// indexable until a newer snapshot covers it.
const GSC_SNAPSHOT_DATE = '2026-12-08';
let archUncovered = 0;
for (const a of articles) {
  if (!archiveIds.has(a.id)) continue;
  archCount++;
  const covered = !(a.date && String(a.date).slice(0, 10) > GSC_SNAPSHOT_DATE);
  if (!covered) { archUncovered++; continue; }
  const hasImpressions = gscPages ? gscPages.has(gscNorm(url(a))) : true;
  a.noindex = !hasImpressions;
  if (!hasImpressions) archBlocked++;
}
// Group C of the thin-article triage (18 Dec 2026, owner via main): a page with no lasting value stays
// live at 200 so outside links never break, but it is noindex and out of the sitemap. This applies to any
// article, archived or not.
for (const a of articles) if (a.c_group) a.noindex = true;
// Thin-page list (18 Dec 2026): an article under the 650-word floor keeps its page at 200 but is noindex
// and drops out of every sitemap. The list is data/noindex.json so a human can read and edit it.
let thinList = [];
try { thinList = (JSON.parse(fs.readFileSync('data/noindex.json', 'utf8')) || {}).ids || []; } catch (e) {}
const THIN = new Set(thinList);
for (const a of articles) if (THIN.has(a.id)) a.noindex = true;
if (THIN.size) console.log(`thin list: ${articles.filter(a => THIN.has(a.id)).length} of ${THIN.size} listed article(s) set noindex`);
if (gscPages) console.log(`gsc rule: ${archCount} archived pages, ${archCount - archBlocked - archUncovered} keep index, ${archBlocked} noindex (zero impressions in 28 days)${archUncovered ? `, ${archUncovered} outside the ${GSC_SNAPSHOT_DATE} snapshot (kept index)` : ''}`);
// ---------- header nav (direction B) ----------
const NAV = [['news','/news/','آخر الأخبار'],['crypto','/crypto/','عملات رقمية'],['ai','/ai/','ذكاء اصطناعي'],['guides','/guides/','أدلة'],['reviews','/reviews/','تقارير وتجارب'],['compare','/compare/','مقارنات'],['prices','/prices/','أسعار الموبايلات'],['tools','/free-tools/','أدوات'],['about','/about.html','من نحن'],['contact','/contact.html','تواصل معنا']];
const NAV_HTML = NAV.map(([, h, l]) => `<a href="${h}">${l}</a>`).join('');
const navSection = rel => {
  if (rel.startsWith('ai/')) return 'ai';
  if (rel.startsWith('crypto/')) return 'crypto';
  if (rel.startsWith('guides/')) return 'guides';
  if (rel.startsWith('reviews/')) return 'reviews';
  if (rel.startsWith('compare/')) return 'compare';
  if (rel.startsWith('prices/')) return 'prices';
  if (rel.startsWith('free-tools/')) return 'tools';
  if (rel === 'about.html' || rel.startsWith('author/') || rel === 'editorial-policy.html' || rel === 'privacy.html' || rel === 'terms.html' || rel === 'disclaimer.html') return 'about';
  if (rel === 'contact.html') return 'contact';
  return 'news';
};
const withNavActive = (rel, html) => {
  const [, href, label] = NAV.find(x => x[0] === navSection(rel)) || NAV[0];
  return html.replace(`<a href="${href}">${label}</a>`, `<a href="${href}" class="active">${label}</a>`);
};
// <title> must fit ~60 characters or Google truncates it: headline 47 + " | TD بالعربي" (13) = 60.
// The full headline stays in the <h1>; this only trims the tag (owner audit, 16 Dec 2026).
const seoTag = (t) => { const suffix = ' | ' + site.site_name; const room = Math.max(20, 60 - suffix.length); const h = String(t || '').trim(); return (h.length <= room ? h : h.slice(0, room - 1).trimEnd() + '…') + suffix; };
const write = (rel, content) => { if (rel.endsWith('.html')) content = withNavActive(rel, content); const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content, 'utf8'); };
if (OUT === '.') write('data/articles/url-map.json', JSON.stringify(urlMap));
// light list for the home page and category pages (no article bodies), newest first
{
  const KEEP = ['id','no','title','excerpt','category','tags','image','date','readTime','path','status','source','views'];
  // hero_image / hero_image_small point at our own sized WebP copies (scripts/hero-assets.mjs) so the
  // home hero is not a third-party image that only starts loading after the JSON arrives.
  let HERO = {}; try { HERO = JSON.parse(fs.readFileSync('data/hero.json', 'utf8')); } catch {}
  const light = live.filter(a => a.status === 'published').map(a => { const o = {}; for (const k of KEEP) if (a[k] !== undefined && a[k] !== null && a[k] !== '') o[k] = a[k]; if (o.excerpt && o.excerpt.length > 150) o.excerpt = o.excerpt.slice(0, 147) + '...'; if (!o.path && urlMap[a.id]) o.path = urlMap[a.id]; const hi = HERO[a.id]; if (hi && hi.w1200) { o.hero_image = hi.w1200; if (hi.w720) o.hero_image_small = hi.w720; } return o; })
    .sort((x, y) => (Date.parse(y.date) || 0) - (Date.parse(x.date) || 0) || String(y.date || '').localeCompare(String(x.date || '')));
  if (OUT === '.') write('data/articles/list.json', JSON.stringify(light));
  globalThis.__lightList = light;
}

// keep the inline redirect map in article.html fresh (old article.html?id=... URLs -> /news/ pages).
// Googlebot renders the page before following a JS redirect, so the lookup must need zero network.
// Skipped in CI: article.html is not in the workflow's git add list, and an unstaged edit breaks its git pull --rebase.
// Refresh by running a local build and pushing article.html (the fetch fallback in article.html covers anything newer).
if (OUT === '.' && !process.env.CI) {
  const ah = 'article.html';
  let src = fs.readFileSync(ah, 'utf8');
  const block = '// URLMAP-START\nvar TD_URL_MAP = ' + JSON.stringify(urlMap) + ';\n// URLMAP-END';
  if (/\/\/ URLMAP-START[\s\S]*?\/\/ URLMAP-END/.test(src)) fs.writeFileSync(ah, src.replace(/\/\/ URLMAP-START[\s\S]*?\/\/ URLMAP-END/, block), 'utf8');
}

// prerender the 12 newest articles as real links on the home page (crawlable without JS).
// The workflow stages index.html, so this also runs in CI.
// Preload the home hero image so its fetch starts with the document instead of after the JSON.
if (OUT === '.') {
  const hp = 'index.html';
  let hh = fs.readFileSync(hp, 'utf8');
  const top = (globalThis.__lightList || [])[0];
  const heroUrl = top && top.hero_image;
  const link = heroUrl
    ? `<link rel="preload" as="image" href="${heroUrl}"${top.hero_image_small ? ` imagesrcset="${top.hero_image_small} 720w, ${heroUrl} 1200w" imagesizes="(max-width: 768px) 100vw, 800px"` : ''} fetchpriority="high">`
    : '';
  if (/<!--HERO-PRELOAD-->[\s\S]*?<!--\/HERO-PRELOAD-->/.test(hh)) hh = hh.replace(/<!--HERO-PRELOAD-->[\s\S]*?<!--\/HERO-PRELOAD-->/, () => '<!--HERO-PRELOAD-->' + link + '<!--/HERO-PRELOAD-->');
  fs.writeFileSync(hp, hh, 'utf8');
}

if (OUT === '.' && globalThis.__lightList) {
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // The home list draws its thumbnails at 100x70, but the raw Pexels URL is the 940x650 @2x original
  // (150-250KB each, 1.6MB for the twelve cards). Ask Pexels for a 200x140 WebP instead: 8x fewer bytes,
  // still 2x the drawn size on a retina phone (18 Dec 2026).
  const pxThumb = (u, w, h) => /^https?:\/\/(images\.)?pexels\.com\//.test(String(u || ''))
    ? String(u).split('?')[0] + '?auto=compress&cs=tinysrgb&fm=webp&w=' + w + '&h=' + h + '&fit=crop&dpr=1' : String(u || '');
  const cards = globalThis.__lightList.slice(0, 12).filter(a => a.path).map(a => {
    const cat = Array.isArray(a.tags) && a.tags[0] ? '<span class="sb-latest-cat">' + esc(a.tags[0]) + '</span>' : '';
    const img = /^https?:/.test(a.image || '') ? '<img src="' + esc(pxThumb(a.image, 200, 140)) + '" alt="' + esc(a.title) + '" loading="lazy" decoding="async" width="100" height="70">' : '';
    return '<a class="sb-latest-item" href="' + esc(a.path) + '">' + img + '<div class="sb-latest-info">' + cat + '<h4>' + esc(a.title) + '</h4></div></a>';
  }).join('');
  const ih = 'index.html';
  let h = fs.readFileSync(ih, 'utf8');
  // Server-render the hero card: it is the LCP element, and leaving it to the JS meant the browser could
  // not even discover the image until the JSON had loaded and rendered (LCP 3.0s desktop / 14.8s mobile,
  // CLS ~1.0). With it in the HTML the image is fetched with the document and nothing shifts.
  const top = globalThis.__lightList[0];
  if (top) {
    const heroImg = top.hero_image || (/^https?:/.test(top.image || '') ? pxThumb(top.image, 900, 506) : '');
    const srcset = top.hero_image && top.hero_image_small ? ` srcset="${esc(top.hero_image_small)} 720w, ${esc(top.hero_image)} 1200w" sizes="(max-width: 768px) 100vw, 800px"` : '';
    const tags = (Array.isArray(top.tags) ? top.tags.slice(0, 2) : []).map(t => `<span class="sb-tag-pill sb-tag-pill-sm">${esc(t)}</span>`).join('');
    // A generated card already has the headline drawn into the image. Printing the same title over it doubled
    // the words and overlapped them (seen on the live homepage, 17 Dec 2026), so on a card image the heading
    // stays for SEO and screen readers but is not painted, and the excerpt is left out too.
    // A generated card already has the headline drawn into the image: printing the title over it doubled the
    // words, and cropping the card on a phone cut the drawn headline off. So when the only image is a card,
    // the hero is a brand gradient with the real headline in the overlay - one headline at every width,
    // nothing to crop (17 Dec 2026).
    const cardImg = top.image_source === 'card' || /\/og-v\d*\.jpg(\?|$)/i.test(String(heroImg || ''));
    const heroCard = cardImg
      ? `<div class="sb-hero sb-hero-card" data-ssr="1" tabindex="0" role="button" onclick="goto('${esc(top.id)}')">` +
        `<div class="sb-hero-overlay"><h2>${esc(top.title)}</h2>` +
        (top.excerpt ? `<p>${esc(top.excerpt)}</p>` : '') +
        `<div class="sb-hero-meta"><span>${esc(top.source || 'TD بالعربي')}</span><span>${esc(fmtDate(top.date))}</span></div>` +
        (tags ? `<div class="sb-hero-tags">${tags}</div>` : '') +
        `</div></div>`
      : (heroImg ? `<div data-ssr="1" tabindex="0" role="button" onclick="goto('${esc(top.id)}')">` +
        `<img src="${esc(heroImg)}"${srcset} alt="${esc(top.title)}" loading="eager" fetchpriority="high" decoding="async" width="1200" height="675">` +
        `<div class="sb-hero-overlay"><h2>${esc(top.title)}</h2>` +
        (top.excerpt ? `<p>${esc(top.excerpt)}</p>` : '') +
        `<div class="sb-hero-meta"><span>${esc(top.source || 'TD بالعربي')}</span><span>${esc(fmtDate(top.date))}</span></div>` +
        (tags ? `<div class="sb-hero-tags">${tags}</div>` : '') +
        `</div></div>` : '');
    if (/<!--HERO-CARD-START-->[\s\S]*?<!--HERO-CARD-END-->/.test(h)) h = h.replace(/<!--HERO-CARD-START-->[\s\S]*?<!--HERO-CARD-END-->/, () => '<!--HERO-CARD-START-->' + heroCard + '<!--HERO-CARD-END-->');
    if (heroCard && /<div class="sb-hero" id="sbHero"><\/div>/.test(h)) h = h.replace('<div class="sb-hero" id="sbHero"></div>', '<div class="sb-hero" id="sbHero" data-ssr="1"><!--HERO-CARD-START-->' + heroCard + '<!--HERO-CARD-END--></div>');
  }
  const blk = '<!--LATEST-START-->' + cards + '<!--LATEST-END-->';
  if (/<!--LATEST-START-->[\s\S]*?<!--LATEST-END-->/.test(h)) h = h.replace(/<!--LATEST-START-->[\s\S]*?<!--LATEST-END-->/, () => blk);
  else h = h.replace('id="sbLatestList"></div>', () => 'id="sbLatestList">' + blk + '</div>');
  fs.writeFileSync(ih, h, 'utf8');
}

// home-page numbers block: refreshed on every build so it never shows stale counts
if (OUT === '.') {
  const ar = n => Number(n || 0).toLocaleString('ar-EG');
  const models = rj('data/phones/models.json', []);
  const modelCount = Array.isArray(models) ? models.length : 0;
  let toolCount = 0;
  try { toolCount = fs.readdirSync('free-tools', { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join('free-tools', d.name, 'index.html'))).length; } catch (e) {}
  const lastDate = articles[0] ? fmtDate(articles[0].date) : '';
  const stats = `${ar(articles.length)} خبر · ${ar(modelCount)} هواتف بأسعارها · ${ar(toolCount)} أدوات مجانية · ${ar(Object.keys(CATS).length)} أقسام · آخر تحديث ${esc(lastDate)}`;
  const sh = 'index.html';
  let hs = fs.readFileSync(sh, 'utf8');
  if (/<!--STATS-START-->[\s\S]*?<!--STATS-END-->/.test(hs)) {
    hs = hs.replace(/<!--STATS-START-->[\s\S]*?<!--STATS-END-->/, () => '<!--STATS-START-->' + stats + '<!--STATS-END-->');
    fs.writeFileSync(sh, hs, 'utf8');
  }
}

// ---------- shared layout ----------
const HEAD_COMMON = `<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light dark">
<script>!function(){var d=document.documentElement,s=localStorage.getItem('td-theme');if(s==='dark'||(!s&&matchMedia('(prefers-color-scheme:dark)').matches))d.setAttribute('data-theme','dark');window.tdSetTheme=function(m){if(m==='dark'){d.setAttribute('data-theme','dark')}else{d.removeAttribute('data-theme')}var b=document.getElementById('sbThemeToggle');if(b){var k=m==='dark';b.setAttribute('title',k?'الوضع النهاري':'الوضع الليلي');b.setAttribute('aria-label',k?'الوضع النهاري':'الوضع الليلي');b.setAttribute('aria-checked',k?'true':'false')}var t=document.querySelector('meta[name=theme-color]');if(t)t.setAttribute('content',m==='dark'?'#0a0e17':'#ffffff')};window.tdToggleTheme=function(){var k=d.getAttribute('data-theme')==='dark';try{localStorage.setItem('td-theme',k?'light':'dark')}catch(e){}tdSetTheme(k?'light':'dark')};document.addEventListener('DOMContentLoaded',function(){tdSetTheme(d.getAttribute('data-theme')==='dark'?'dark':'light')})}()</script>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png?v=2">
<link rel="icon" type="image/png" href="/favicon.png?v=2">
<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png?v=2">
<link rel="manifest" href="/manifest.webmanifest?v=2">
<meta name="theme-color" content="#ffffff">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@td_arabi">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="TD بالعربي">
<script src="/js/pwa.js?v=${PWA_VER}" defer></script>
<link rel="preload" href="/fonts/cairo-arabic.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preconnect" href="https://td-bot.td-arabi.workers.dev" crossorigin>
<link rel="dns-prefetch" href="https://td-bot.td-arabi.workers.dev">
<link rel="stylesheet" href="/fonts/cairo.css">
<link rel="stylesheet" href="/style.css?v=${CSS_V}">
<link rel="alternate" type="application/rss+xml" title="TD بالعربي - RSS Feed" href="${BASE}/rss.xml">
<script src="/js/analytics.js?v=2" async></script>
<script src="/js/push.js?v=7" defer></script>
`;
const SOCIAL_ICONS = `<div class="sb-soc" role="group" aria-label="تابعنا على منصاتنا"><a class="sb-telegram-btn" href="https://t.me/+VZ3FKkl2rIUxODFk" target="_blank" rel="noopener" aria-label="تيليجرام" title="تيليجرام"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a><a href="https://www.facebook.com/tdarabi" target="_blank" rel="noopener" aria-label="فيسبوك" title="فيسبوك"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg></a><a href="https://www.instagram.com/td_arabi/" target="_blank" rel="noopener" aria-label="إنستجرام" title="إنستجرام"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z"/></svg></a><a href="https://www.youtube.com/@tdarabi" target="_blank" rel="noopener" aria-label="يوتيوب" title="يوتيوب"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.6 15.6V8.4L15.8 12z"/></svg></a><a href="https://x.com/td_arabi" target="_blank" rel="noopener" aria-label="إكس" title="إكس"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg></a><a href="https://www.tiktok.com/@tdarabi" target="_blank" rel="noopener" aria-label="تيك توك" title="تيك توك"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.53.02C13.84 0 15.14.01 16.44 0c.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg></a></div><span class="sb-hd-sep" aria-hidden="true"></span>`;
const PUSH_HEAD = `<script>window.addEventListener('load',function(){setTimeout(function(){
/* Web push, self-hosted. The permission prompt is only ever opened from a real tap
   (js/push.js "تفعيل" button) - owner 13 Dec 2026. A visitor who already allowed
   notifications earlier is re-registered silently, with no prompt at all. */
(function(){
  if(!('serviceWorker' in navigator) || !('PushManager' in window)){ window.tdPushSupported=false; return; }
  window.tdPushSupported=true;
  var API='https://td-bot.td-arabi.workers.dev';
  function b64(v){var s=atob(v.replace(/-/g,'+').replace(/_/g,'/'));var a=new Uint8Array(s.length);for(var i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a}
  window.tdPushSubscribe=async function(){
    try{
      var reg=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
      var perm=Notification.permission;
      if(perm==='default'){ perm=await Notification.requestPermission(); }
      if(perm!=='granted') return {ok:false,reason:'denied'};
      var k=await (await fetch(API+'/push/key')).json(); if(!k||!k.key) return {ok:false,reason:'no-key'};
      var sub=await reg.pushManager.getSubscription();
      if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64(k.key)});
      var r=await fetch(API+'/push/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({subscription:sub})});
      var j={}; try{ j=await r.json(); }catch(e){}
      var saved = r.ok && j.ok!==false && !!j.id;
      if(!saved){
        // the browser kept a subscription the server does not have: drop it so the next tap
        // registers cleanly instead of looking enabled while nothing will ever arrive
        try{ var dead=await reg.pushManager.getSubscription(); if(dead) await dead.unsubscribe(); }catch(e){}
        return {ok:false, reason: j.error||('http '+r.status)};
      }
      return {ok:true, id:j.id};
    }catch(e){ return {ok:false,reason:String(e&&e.message||e)}; }
  };
  // already allowed before this visit: refresh the stored subscription silently (no prompt)
  if(Notification.permission==='granted'){ window.tdPushSubscribe(); }
})();
},350)});</script>`;
const HEADER = `<header class="sb-header"><div class="sb-container">
<button class="sb-menu-btn" aria-label="القائمة" aria-expanded="false" onclick="var n=document.querySelector('.sb-nav');var o=n.classList.toggle('open');this.setAttribute('aria-expanded',o)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
<div class="sb-logo-wrap" style="margin:0;font-size:inherit;font-weight:inherit"><a href="/" class="sb-logo" aria-label="TD بالعربي — الصفحة الرئيسية"><span class="sb-logo-mark">TD</span><span class="sb-logo-txt">بالعربي</span></a></div>
<nav class="sb-nav" aria-label="القائمة الرئيسية">${NAV_HTML}</nav>
<div class="sb-header-actions">${SOCIAL_ICONS}<button class="sb-theme-switch" id="sbThemeToggle" type="button" role="switch" aria-checked="false" onclick="tdToggleTheme()" aria-label="الوضع الليلي" title="الوضع الليلي"><span class="sb-sw-knob"><svg class="ic-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M18.7 5.3l-1.5 1.5M6.8 17.2l-1.5 1.5"/></svg><svg class="ic-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 13.6A8.6 8.6 0 0 1 10.4 3.4a8.6 8.6 0 1 0 10.2 10.2z"/></svg></span></button></div>
</div></header>
${PUSH_HEAD}`;
const FOOTER = `<footer class="sb-footer"><div class="sb-container">
<div class="sb-footer-grid"><div class="sb-footer-col"><div class="sb-footer-logo">TD <span>بالعربي</span></div>
<p>منصة عربية متخصصة في تغطية أخبار التقنية والذكاء الاصطناعي والشركات الناشئة.</p></div></div>
<div class="sb-footer-bottom"><p class="sb-social" style="margin:0 0 10px;font-size:.95rem">تابعنا: <a href="https://t.me/TDArabi_News" target="_blank" rel="noopener">تيليجرام</a> · <a href="https://www.facebook.com/tdarabi" target="_blank" rel="noopener">فيسبوك</a> · <a href="https://www.instagram.com/td_arabi/" target="_blank" rel="noopener">إنستجرام</a> · <a href="https://www.youtube.com/@tdarabi" target="_blank" rel="noopener">يوتيوب</a> · <a href="${esc(site.x_url || 'https://x.com/td_arabi')}" target="_blank" rel="noopener" aria-label="TD بالعربي على إكس" style="display:inline-flex;align-items:center;gap:5px;vertical-align:middle"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>إكس</a> · <a href="https://www.tiktok.com/@tdarabi" target="_blank" rel="noopener">تيك توك</a></p><p>© ${new Date().getUTCFullYear()} TD بالعربي — جميع الحقوق محفوظة.</p>
<p style="margin-top:8px;font-size:.8rem"><a href="/free-tools/">أدوات مجانية</a> · <a href="/about.html">من نحن</a> · <a href="${AUTHOR_PATH}">فريق التحرير</a> · <a href="/contact.html">اتصل بنا</a> · <a href="/privacy.html">سياسة الخصوصية</a> · <a href="/terms.html">شروط الاستخدام</a> · <a href="/disclaimer.html">إخلاء مسؤولية</a> · <a href="/editorial-policy.html">السياسة التحريرية</a></p></div>
</div></footer>`;

const adSlot = (size, cls = '') => {
  const key = site.ads && site.ads[size];
  if (!key || (site.ads_disabled || []).includes(size)) return '';
  const [w, h] = size.split('x');
  return `<div class="td-ad ${cls}" style="min-height:${+h + 24}px"><div class="td-ad-label">إعلان</div><div class="td-ad-box"><script>atOptions={'key':'${key}','format':'iframe','height':${h},'width':${w},'params':{}};</script><script src="https://www.highperformanceformat.com/${key}/invoke.js"></script></div></div>`;
};
const NATIVE_ID = '5a8e96f7f589c7a6be9c50d6b2c532ea';
// Social Bar (Adsterra zone 32725627) is off for the AdSense review: the overlay format is the kind
// AdSense policy rejects, so no page carries it. Re-enable by restoring this slot and the loader below.
const nativeSlot = (cls = '') => '';
const AD_CSS = `<style>.td-ad{margin:14px auto;text-align:center;max-width:100%;overflow:hidden}.td-ad-label{font-size:.65rem;color:var(--muted);margin-bottom:4px}.td-ad-box{display:flex;justify-content:center;overflow:hidden}@media(max-width:960px){.td-ad-d{display:none}}@media(min-width:961px){.td-ad-m{display:none}}</style>`;
// Ad-network switch (8 Dec 2026): while the AdSense review is running no other ad network may be requested.
// The switch is data/site.json "ads_disabled": any entry pauses every Adsterra slot, generated and hand-written.
// Remove the entries and rerun the build to restore the slots (the hand-written markup is kept, commented).
const ADS_PAUSED = (site.ads_disabled || []).length > 0;
const AD_PAIR_RE = /<script>\s*atOptions=[\s\S]*?<\/script>\s*<script[^>]*highperformanceformat\.com[^>]*><\/script>/g;
// Adsterra is off the site entirely (owner decision via main, 17 Dec 2026). data/site.json keeps the
// switch; this scrub makes sure a stray slot in a template or a hand-written page cannot reach a page.
const ADSTERRA_SCRUB = /<script[^>]*atOptions[\s\S]*?<\/script>\s*<script[^>]*highperformanceformat\.com[^>]*><\/script>|<script[^>]*highperformanceformat\.com[^>]*><\/script>/g;
function adState(html) {
  if (typeof html === 'string' && (site.ads_disabled || []).length) html = html.replace(ADSTERRA_SCRUB, '');
  if (typeof html !== 'string') return html;
  if (ADS_PAUSED) {
    if (html.indexOf('ADPAUSED') !== -1) return html;
    return html.replace(AD_PAIR_RE, m => '<!--ADPAUSED ' + m + ' -->');
  }
  return html.replace(/<!--ADPAUSED ([\s\S]*?) -->/g, '$1');
}
const AD_HUB_TOP = `<div class="td-ad-d">${adSlot('728x90')}</div><div class="td-ad-m">${adSlot('320x50')}</div>${nativeSlot()}`;
const AD_HUB_BOTTOM = `<div class="td-ad-d">${adSlot('300x250')}</div><div class="td-ad-m">${adSlot('300x250')}</div>`;
const PAGE_CSS = `<style>
.td-main{max-width:1160px;margin:0 auto;padding:24px 16px;display:grid;grid-template-columns:minmax(0,760px) 300px;gap:32px;justify-content:center;align-items:start}
.td-article{background:var(--surface);border:1px solid var(--border-light,#e5e7eb);border-radius:12px;padding:36px;min-width:0}
.td-article h1{font-size:2rem;line-height:1.5;margin:6px 0 12px;font-weight:800}
.td-article .sb-article-body{font-size:1.15rem;line-height:2}
.td-article .sb-article-body p{margin:0 0 1.1em}
.td-article .sb-article-body table{width:100%;border-collapse:collapse;margin:1.3em 0;font-size:.95rem;background:var(--surface,#fff)}
.td-article .sb-article-body th,.td-article .sb-article-body td{border:1px solid var(--border-light,#e5e7eb);padding:8px 10px;text-align:right;vertical-align:top;line-height:1.7}
.td-article .sb-article-body thead th{background:var(--surface-2,#eef2f7);font-weight:700;white-space:nowrap}
.td-article .sb-article-body h2{margin:1.7em 0 .6em;font-size:1.25rem;line-height:1.5}
.td-article .sb-article-body h3{margin:1.2em 0 .35em;font-size:1.06rem;line-height:1.6}
@media(max-width:600px){.td-article .sb-article-body table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}.td-article .sb-article-body table th,.td-article .sb-article-body table td{white-space:nowrap}}
.td-meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.85rem;color:var(--muted);margin-bottom:16px}
.td-meta b{color:var(--text);font-weight:600}
.td-fig{margin:0 0 22px}.td-fig-box{position:relative;width:100%;padding-top:56.25%;background:#0b1530;border-radius:10px;overflow:hidden}.td-fig-box img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:10px;display:block}
.td-fig figcaption{font-size:.78rem;color:var(--muted);margin-top:6px}
.td-side{position:sticky;top:76px;display:flex;flex-direction:column;gap:18px}
.td-card{background:var(--surface);border:1px solid var(--border-light,#e5e7eb);border-radius:12px;padding:16px}
.td-card h2,.td-card h3{font-size:1.05rem;margin:0 0 10px;font-weight:800}
.td-side-item{display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--border-light,#eee);font-size:.9rem;line-height:1.5}
.td-side-item:last-child{border:0}.td-side-item img{width:72px;height:54px;object-fit:cover;border-radius:6px;flex:none}
.td-ad{margin:12px auto;text-align:center;max-width:100%;overflow:hidden}
.td-ad-label{font-size:.65rem;color:var(--muted);margin-bottom:4px}
.td-ad-box{display:flex;justify-content:center;overflow:hidden}
.td-inline-rel{margin:18px 0;padding:12px 16px;border-right:4px solid var(--accent);background:var(--surface-2,#f1f5f9);border-radius:8px;font-size:.95rem}
.td-inline-rel a{color:var(--accent);font-weight:700}
.td-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:8px}
.td-rc{display:block;border:1px solid var(--border-light,#e5e7eb);border-radius:10px;overflow:hidden;background:var(--surface)}
.td-rc img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}.td-rc span{display:block;padding:10px;font-size:.9rem;line-height:1.5;font-weight:600}
.td-tg{background:linear-gradient(135deg,#1e40af,#3b82f6);color:#fff;border-radius:12px;padding:22px;text-align:center;margin:24px 0}
.td-tg>*{display:block;max-width:100%}
.td-tg span,.td-tg b{overflow-wrap:anywhere}
.td-tg a{display:inline-block;background:#fff;color:#1d4ed8;font-weight:800;padding:10px 26px;border-radius:8px;margin-top:8px}
#td-progress{position:fixed;top:0;right:0;height:3px;width:0;background:var(--accent);z-index:999}
.td-share{position:sticky;bottom:0;display:none}
.td-analysis{margin:20px 0;padding:16px 18px;border-radius:12px;background:var(--surface-2,#f1f5f9);border-right:4px solid var(--accent);font-size:1.02rem;line-height:1.95}
.td-analysis b{display:block;margin-bottom:6px;color:var(--accent);font-size:.92rem;font-weight:800}
.td-analysis p{margin:0}
.td-analysis-src{margin:10px 0 0;font-size:.8rem;color:var(--muted);line-height:1.7}
.td-analysis-src a{color:inherit;text-decoration:underline}
.td-source{margin:26px 0 18px;padding:16px 18px;border-radius:12px;border:1px solid var(--border-light,#e5e7eb);background:var(--surface-2,#f8fafc);font-size:.95rem;line-height:1.9}
.td-source b{display:block;margin-bottom:6px;font-size:1rem}
.td-source .td-ai-note{color:var(--muted);font-size:.85rem;margin:8px 0 0}
/* the closed mobile drawer sits at right:-300px and used to make the whole page scroll sideways */
html{overflow-x:clip}
.td-kicker{margin:0 0 4px}
.td-kicker a{display:inline-block;background:var(--accent);color:#fff;font-size:.78rem;font-weight:800;padding:3px 12px;border-radius:6px;text-decoration:none}
.td-summary{margin:0 0 20px;padding:16px 18px;border-radius:12px;border:1px solid var(--border-light,#e5e7eb);background:var(--surface-2,#f8fafc)}
.td-summary b{display:block;margin-bottom:8px;font-size:1rem;color:var(--accent);font-weight:800}
.td-summary ul{margin:0;padding-inline-start:20px}
.td-summary li{margin:0 0 6px;font-size:1rem;line-height:1.9}
.td-toc{margin:0 0 20px;padding:14px 18px;border-radius:12px;border:1px solid var(--border-light,#e5e7eb)}
.td-toc b{display:block;margin-bottom:6px;font-size:.98rem;font-weight:800}
.td-toc ol{margin:0;padding-inline-start:20px;font-size:.95rem;line-height:2}
.td-toc a{color:var(--text);text-decoration:none;font-weight:600}
.td-toc a:hover{color:var(--accent)}
.td-sharebar{display:none}
@media(max-width:900px){.td-sharebar{display:flex;position:fixed;bottom:0;left:0;right:0;z-index:90;background:var(--surface);border-top:1px solid var(--border-light,#e5e7eb);padding:6px 8px calc(6px + env(safe-area-inset-bottom));gap:2px;box-shadow:0 -4px 16px rgba(0,0,0,.08)}.td-sharebar a,.td-sharebar button{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-family:inherit;font-size:.66rem;font-weight:700;line-height:1;padding:7px 2px;border-radius:10px;border:0;background:transparent;color:var(--text);text-decoration:none;cursor:pointer;white-space:nowrap}.td-sharebar svg{width:21px;height:21px;display:block;fill:currentColor}.td-sharebar .tg{color:#229ed9}.td-sharebar .fb{color:#1877f2}.td-sharebar .ig{color:#e1306c}.td-sharebar .x{color:var(--text)}.td-sharebar a:active,.td-sharebar button:active{background:var(--surface-2,#eef2f7)}body{padding-bottom:68px}}
.td-quick{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px;font-size:.8rem}
.td-quick span{background:var(--surface-2,#eef2f7);border-radius:20px;padding:3px 12px;color:var(--muted)}
.td-audio{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 20px;padding:10px 14px;border:1px solid var(--border-light,#e5e7eb);border-radius:12px;background:var(--surface-2,#f8fafc)}
.td-audio-btn{display:inline-flex;align-items:center;gap:8px;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:11px 16px;font-family:inherit;font-weight:800;font-size:.95rem;line-height:1;cursor:pointer;flex:none;min-height:40px}
.td-audio-btn:disabled{opacity:.55;cursor:default}
.td-audio-ico{font-size:.78rem;min-width:1.1em;text-align:center}
.td-audio-bar{flex:1;height:8px;border-radius:99px;background:#e2e8f0;cursor:pointer;position:relative;overflow:hidden;min-width:56px}
.td-audio-bar i{position:absolute;top:0;right:0;bottom:0;width:0;background:var(--accent);border-radius:99px}
.td-audio-time{font-size:.8rem;color:var(--muted);font-variant-numeric:tabular-nums;flex:none;direction:ltr}
@media(max-width:400px){.td-audio{gap:8px;padding:10px 10px}.td-audio-btn{padding:10px 12px;font-size:.85rem}.td-audio-time{font-size:.75rem}}
@media(max-width:960px){.td-main{grid-template-columns:minmax(0,1fr);padding:12px}.td-side{position:static}.td-article{padding:18px}.td-article h1{font-size:1.5rem}.td-article .sb-article-body{font-size:1.08rem}.td-cards{grid-template-columns:1fr}.td-ad-d{display:none}}
@media(min-width:961px){.td-ad-m{display:none}}
</style>`;

// related articles: same category first, then shared tags, then shared title words, then recency.
// Never the current article; when there are not enough real matches, fall back to the newest of the same category,
// then to the newest overall (articles[] is already newest-first).
const STOP_WORDS = new Set(['من', 'في', 'على', 'عن', 'إلى', 'الى', 'مع', 'هذا', 'هذه', 'ذلك', 'التي', 'الذي', 'الذين', 'ما', 'لا', 'أن', 'إن', 'او', 'أو', 'و', 'ثم', 'قد', 'كان', 'كانت', 'هو', 'هي', 'كما', 'بعد', 'قبل', 'بين', 'حتى', 'كل', 'بعض', 'عند', 'لدى', 'هل', 'لم', 'لن', 'يا', 'اي', 'أي', 'هناك', 'جدا', 'جداً', 'the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were', 'be', 'by', 'at', 'as', 'it', 'this', 'that', 'from', 'new', 'after', 'before', 'its', 'his', 'her', 'their']);
const kw = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP_WORDS.has(w));
const liveIds = new Set(live.map(x => x.id));
function related(a, n = 5) {
  const baseTags = new Set((a.tags || []).map(t => String(t).toLowerCase().trim()).filter(Boolean));
  const baseWords = new Set(kw((a.title || '') + ' ' + (a.excerpt || '') + ' ' + (a.tags || []).join(' ')));
  const now = Date.now();
  // only live articles get internal links: an archived page is out of the sitemap and, once marked
  // noindex, must not keep receiving links (or leaking its source photo into a live page's cards)
  const scored = articles.filter(x => x.id !== a.id && liveIds.has(x.id)).map(x => {
    let s = 0;
    if (x.category === a.category) s += 6;
    const xt = (x.tags || []).map(t => String(t).toLowerCase().trim());
    s += 4 * xt.filter(t => baseTags.has(t)).length;
    const xw = new Set(kw((x.title || '') + ' ' + (x.excerpt || '')));
    let shared = 0;
    baseWords.forEach(w => { if (xw.has(w)) shared++; });
    s += Math.min(shared, 10) * 1.1;
    const days = (now - new Date(x.date)) / 864e5;
    s += Math.max(0, 3 - days / 90);
    return { x, s };
  }).sort((p, q) => q.s - p.s || new Date(q.x.date) - new Date(p.x.date));
  const out = scored.filter(p => p.s >= 6).map(p => p.x).slice(0, n);
  if (out.length < n) {
    const seen = new Set(out.map(x => x.id));
    for (const x of articles) { if (out.length >= n) break; if (x.id === a.id || seen.has(x.id) || x.category !== a.category) continue; out.push(x); seen.add(x.id); }
  }
  if (out.length < n) {
    const seen = new Set(out.map(x => x.id));
    for (const x of articles) { if (out.length >= n) break; if (x.id === a.id || seen.has(x.id)) continue; out.push(x); seen.add(x.id); }
  }
  return out;
}

let cleanBudget = Number(process.env.CLEAN_BUDGET || 120); // text-light Discover images are capped per build so a full --all run stays inside the workflow timeout
const cleanStats = {};
// Bidi guard (main, 21 Dec 2026): an Arabic sentence that carries a parenthesised group with Latin letters or
// Western digits, and no direction isolate, renders out of order. This is a warning, not a failure: the build
// prints every article that still has such a run so the next one can be fixed before it reaches a page.
const bidiRisky = [];
const bidiCheck = (path, html) => {
  // The case that scrambled the fact line: a Latin run sitting against a parenthesis inside an Arabic sentence
  // ("رصد أسعار td-arabi (مصر)"). Numbers inside Arabic parentheses are not flagged - they render in order.
  const txt = String(html || '').replace(/<[^>]+>/g, ' ');
  const re = /[A-Za-z][A-Za-z0-9._+/:-]*/g;
  let m, n = 0;
  while ((m = re.exec(txt))) {
    const before = txt.slice(Math.max(0, m.index - 2), m.index);
    const after = txt.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (!/[()]/.test(before + after)) continue;
    if (/[\u2066\u2068]\s*$/.test(before) || /^\s*[\u2069\u2067]/.test(after)) continue;
    n++;
  }
  if (n) bidiRisky.push({ path, runs: n });
};

// Narration is served by our own worker as audio/mpeg: the GitHub release asset arrives as
// application/octet-stream with content-disposition: attachment and some browsers refuse to play it.
const AUDIO_ORIGIN = 'https://td-bot.td-arabi.workers.dev';
const audioSrc = u => { const m = String(u || '').match(/\/([A-Za-z0-9._-]+\.mp3)(?:[?#]|$)/); return m ? `${AUDIO_ORIGIN}/audio/${m[1]}` : String(u || ''); };
const RATES = [1, 1.25, 1.5, 2];
function audioPlayer(a) {
  const au = a && a.audio;
  if (!au || !au.url) return '';
  const d = Number(au.dur) || 0;
  const mm = Math.floor(d / 60), ss = String(Math.round(d % 60)).padStart(2, '0');
  const rates = RATES.map(r => `<button type="button" class="td-rate" data-rate="${r}" aria-checked="${r === 1 ? 'true' : 'false'}" style="border:0;background:transparent;color:inherit;font:inherit;font-size:.8rem;font-weight:700;padding:2px 6px;border-radius:8px;cursor:pointer;opacity:.6">${r}x</button>`).join('');
  return `<div class="td-audio" data-src="${esc(audioSrc(au.url))}" data-dl="${esc(au.url)}" data-dur="${d}">
<button class="td-audio-btn" type="button" aria-label="اسمع المقال بصوت قارئ"><span class="td-audio-ico" aria-hidden="true">▶</span><span class="td-audio-lab">اسمع المقال</span></button>
<div class="td-audio-bar" role="slider" tabindex="0" aria-label="شريط التقدم في الصوت" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
<span class="td-audio-time">${mm}:${ss}</span>
<span class="td-audio-rates" role="group" aria-label="سرعة التشغيل" style="display:inline-flex;align-items:center;gap:2px;margin-inline-start:8px">${rates}</span></div>`;
}
const AUDIO_JS = `<script>window.addEventListener('load',function(){setTimeout(function(){(function(){var el=document.querySelector('.td-audio');if(!el||!el.dataset.src)return;
var btn=el.querySelector('.td-audio-btn'),ico=el.querySelector('.td-audio-ico'),lab=el.querySelector('.td-audio-lab'),bar=el.querySelector('.td-audio-bar'),fill=bar.querySelector('i'),tm=el.querySelector('.td-audio-time'),total=parseFloat(el.dataset.dur)||0,a=null,label='اسمع المقال',rateBtns=[].slice.call(el.querySelectorAll('.td-rate')),rate=1;try{rate=parseFloat(localStorage.getItem('td-rate'))||1;}catch(e){}if([1,1.25,1.5,2].indexOf(rate)<0)rate=1;
function fmt(s){s=Math.max(0,Math.floor(s||0));var m=Math.floor(s/60),x=s%60;return m+':'+(x<10?'0':'')+x;}
function setPct(f){f=Math.max(0,Math.min(1,f||0));fill.style.width=(f*100)+'%';bar.setAttribute('aria-valuenow',Math.round(f*100));}
function idle(){ico.textContent='▶';lab.textContent=label;}
btn.addEventListener('click',function(){
 if(btn.dataset.fail){window.open(el.dataset.dl||el.dataset.src,'_blank','noopener');return;}
 if(!a){a=new Audio();a.preload='auto';a.src=el.dataset.src;a.playbackRate=rate;
  a.addEventListener('loadedmetadata',function(){if(!total&&a.duration){total=a.duration;tm.textContent=fmt(total);}});
  a.addEventListener('timeupdate',function(){setPct(total?a.currentTime/total:0);tm.textContent=fmt(a.currentTime);});
  a.addEventListener('ended',function(){setPct(0);tm.textContent=fmt(total);idle();});
  a.addEventListener('error',function(){ico.textContent='▶';lab.textContent='تعذّر التشغيل — اضغط للتحميل';btn.dataset.fail='1';});
  ico.textContent='❚❚';lab.textContent='إيقاف مؤقت';
  var p=a.play();if(p&&p.catch)p.catch(function(){idle();});
  return;}
 if(a.paused){ico.textContent='❚❚';lab.textContent='إيقاف مؤقت';var q=a.play();if(q&&q.catch)q.catch(function(){idle();});}
 else{a.pause();ico.textContent='▶';lab.textContent='متابعة الاستماع';}
});
bar.addEventListener('click',function(e){if(!a)return;var r=bar.getBoundingClientRect();var f=(r.right-e.clientX)/r.width;var d=a.duration||total;setPct(f);if(d){a.currentTime=Math.max(0,Math.min(d,f*d));tm.textContent=fmt(a.currentTime);}});
function paintRate(){rateBtns.forEach(function(b){var on=parseFloat(b.dataset.rate)===rate;b.style.background=on?'rgba(29,78,216,.14)':'transparent';b.style.opacity=on?'1':'.6';b.setAttribute('aria-checked',on?'true':'false');});}
paintRate();
rateBtns.forEach(function(b){b.addEventListener('click',function(){rate=parseFloat(b.dataset.rate)||1;try{localStorage.setItem('td-rate',String(rate));}catch(e){}paintRate();if(a)a.playbackRate=rate;});});
bar.addEventListener('keydown',function(e){if(!a)return;var d=a.duration||total;if(!d)return;if(e.key==='ArrowLeft'){a.currentTime=Math.min(d,a.currentTime+5);}else if(e.key==='ArrowRight'){a.currentTime=Math.max(0,a.currentTime-5);}else if(e.key===' '){e.preventDefault();btn.click();}});
})();},350)});</script>`;

// phone comparisons: any article about a model we cover links to the comparison that includes it
const PHONE_MODELS = (() => { try { return JSON.parse(fs.readFileSync('data/phones/models.json', 'utf8')); } catch { return []; } })();
const PHONE_PAIRS = (() => { try { return JSON.parse(fs.readFileSync('data/phones/compare.json', 'utf8')); } catch { return []; } })();
function cmpBox(a) {
  if (!PHONE_MODELS.length || !PHONE_PAIRS.length) return '';
  const hay = [a.title || '', (a.tags || []).join(' '), a.excerpt || '', (a.devices || []).join(' '), (a.products || []).join(' '), strip(a.body || '').slice(0, 4000)].join(' ').toLowerCase();
  const bySlug = Object.fromEntries(PHONE_MODELS.map(m => [m.slug, m]));
  const hits = PHONE_MODELS.filter(m => (m.keywords || []).some(k => hay.includes(String(k).toLowerCase())));
  if (!hits.length) return '';
  const links = [];
  for (const h of hits) for (const [x, y] of PHONE_PAIRS) {
    if (!bySlug[x] || !bySlug[y]) continue;
    if (x !== h.slug && y !== h.slug) continue;
    const path = `/compare/${x}-vs-${y}/`;
    if (links.some(l => l.path === path)) continue;
    links.push({ path, text: `${bySlug[x].name_ar} ضد ${bySlug[y].name_ar}` });
  }
  if (!links.length) return '';
  return `<div style="margin:22px 0;padding:16px 18px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2,#f1f5f9)"><b style="display:block;margin-bottom:8px">⚖️ قارن قبل ما تشتري</b>${links.slice(0, 3).map(l => `<a href="${l.path}">${esc(l.text)}: المواصفات والسعر</a>`).join(' · ')} · <a href="/compare/">كل المقارنات</a></div>`;
}

function articlePage(a) {
  const u = url(a);
  const title = a.title.trim();
  let desc = (a.meta_description || a.excerpt || strip(a.body).slice(0, 155)).trim();
  if (desc.length < 120) { // short meta descriptions are flagged by Bing: extend with the start of the body, ending on a whole sentence
    const bt = strip(a.body);
    let ext = bt.startsWith(desc.slice(0, 40)) ? bt : (desc + ' ' + bt);
    ext = cutSentence(ext, 158);
    if (ext.length > desc.length) desc = ext.trim();
  }
  // never publish a description that stops mid-sentence: the Facebook poster reads this text
  if (!/[.!?؟…]$/.test(desc)) {
    const ends = [...desc.matchAll(/[.!?؟…](?=\s|$)/g)];
    if (ends.length && ends[ends.length - 1].index >= 90) desc = desc.slice(0, ends[ends.length - 1].index + 1).trim();
  }
  let img = a.image && /^https?:/.test(a.image) ? a.image : BASE + '/img/og-image.png';
  let cardOk = false;
  { const out = path.join(OUT, a.path.replace(/^\//, ''), 'og-v3.jpg'); const bgSrc = (a.image && /^https?:/.test(a.image) && !['fallback', 'default'].includes(a.image_source || '') && !a.hero_card) ? a.image : null; cardOk = ensureCard(out, a.title, a.category, bgSrc); if (cardOk) img = u + 'og-v3.jpg'; }
  // Hero: real image from the source when we have one; otherwise (stock/fallback) the branded card. Social previews always use the card.
  const realHero = !a.hero_card && a.image_source !== 'card' && a.image && /^https?:/.test(a.image) && !['fallback', 'default', 'card'].includes(a.image_source || '');
  const heroImg = realHero || !cardOk ? (a.image && /^https?:/.test(a.image) ? a.image : img) : img;
  const heroIsCard = !realHero && cardOk;

  // Text-light Discover image: photo + small logo, no headline text (og:image stays the branded card).
  let cleanImg = null;
  if (cleanBudget > 0 && realHero && !isWatermarked(a.image)) { const cOut = path.join(OUT, a.path.replace(/^\//, ''), 'og-clean.jpg'); const had = fs.existsSync(cOut); if (ensureCleanCard(cOut, a.category, a.image)) { cleanImg = u + 'og-clean.jpg'; if (!had) cleanBudget--; } cleanStats[lastCleanStatus] = (cleanStats[lastCleanStatus] || 0) + 1; }
  const published = isoClean(a.date);
  const modified = isoClean(a.modified || a.date);
  const hasDims = cardOk || (a.image_w && a.image_h);
  const imgW = cardOk ? 1200 : a.image_w, imgH = cardOk ? 630 : a.image_h;
  const author = { '@type': site.author_type || 'Organization', name: site.author_name, url: site.author_url };
  const ld = {
    '@context': 'https://schema.org', '@type': 'NewsArticle', headline: title.slice(0, 110), description: desc, image: cleanImg ? [cleanImg, img] : (realHero ? [a.image, img] : [img]),
    datePublished: published, dateModified: modified, author: [author], inLanguage: 'ar', isAccessibleForFree: true,
    articleSection: catLabel(a.category), keywords: (a.tags || []).join(', '),
    publisher: { '@type': 'Organization', name: site.site_name, url: BASE, logo: { '@type': 'ImageObject', url: site.logo_url }, sameAs: SOCIAL_URLS },
    mainEntityOfPage: { '@type': 'WebPage', '@id': u },
  };
  // FAQPage only where the page really answers the questions: every answer must appear in the body text.
  // No article carries a Q&A block today, so this stays dormant until one does; nothing is invented here.
  const bodyPlain = strip(a.body || '');
  const faqItems = (Array.isArray(a.faq) ? a.faq : []).filter(x => {
    if (!x || !x.q || !x.a) return false;
    const probe = strip(String(x.a)).slice(0, 40);
    return probe.length > 10 && bodyPlain.includes(probe);
  });
  const faqLd = faqItems.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqItems.map(x => ({ '@type': 'Question', name: String(x.q).trim(), acceptedAnswer: { '@type': 'Answer', text: strip(String(x.a)).trim() } })) } : null;
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: site.site_name, item: BASE + '/' },
    { '@type': 'ListItem', position: 2, name: 'الأخبار', item: BASE + '/news/' },
    { '@type': 'ListItem', position: 3, name: title, item: u }] };
  // A Pexels URL takes resize params, so the LCP image is asked for at 720px WebP instead of the
  // 940x650@2x original (443KB). Local /images/hero copies win when they exist (scripts/hero-assets.mjs).
  const pxSize = (u, w, h) => /^https?:\/\/(images\.)?pexels\.com\//.test(String(u || ''))
    ? String(u).split('?')[0] + '?auto=compress&cs=tinysrgb&fm=webp&w=' + w + '&h=' + h + '&fit=crop&dpr=1' : String(u || '');
  const heroLocal = (() => { try { const h = JSON.parse(fs.readFileSync('data/hero.json', 'utf8'))[a.id]; if (h && h.w720) return h.w720; if (h && h.w1200) return h.w1200; } catch (e) {} return null; })();
  const heroSrc = heroLocal || pxSize(heroImg, 720, 405);
  const imgTag = `<img src="${esc(heroSrc)}" alt="${esc(title)}" fetchpriority="high" decoding="async"${heroIsCard ? ' width="1200" height="630"' : (a.image_w && a.image_h ? ` width="${a.image_w}" height="${a.image_h}"` : '')} style="width:100%;height:auto;aspect-ratio:16/9;object-fit:cover">`;
  const credit = heroIsCard ? '' : a.image_source && !['default', 'pexels'].includes(a.image_source) ? `<figcaption style="font-size:.8rem;color:var(--muted);margin-top:6px">الصورة من موقع المصدر: ${esc(a.source)}</figcaption>` : (a.image_source === 'pexels' ? '<figcaption style="font-size:.8rem;color:var(--muted);margin-top:6px">الصورة: Pexels</figcaption>' : '');
  const relList = related(a, 6);
  // a card thumbnail never hotlinks a source site's photo: Pexels and our own files are fine,
  // anything else falls back to the article's own generated card
  const thumb = r => {
    const u = String(r.image || '');
    if (/^https?:\/\/(images\.)?pexels\.com\//.test(u) || u.startsWith(BASE + '/')) return u;
    try { if (fs.existsSync(path.join(OUT, r.path.replace(/^\//, ''), 'og-v3.jpg'))) return BASE + r.path + 'og-v3.jpg'; } catch (e) {}
    return BASE + '/img/og-image.png';
  };
  const thumbTag = (r, w, h) => {
    const u = thumb(r);
    const one = pxSize(u, w, h);
    const isPexels = one !== u;
    return `<img src="${esc(one)}"${isPexels ? ` srcset="${esc(pxSize(u, w, h))} ${w}w, ${esc(pxSize(u, w * 2, h * 2))} ${w * 2}w" sizes="${w}px"` : ''} alt="${esc(r.title)}" loading="lazy" width="${w}" height="${h}">`;
  };
  const relCards = relList.slice(0, 3).map(r => `<a class="td-rc" href="${r.path}">${thumbTag(r, 320, 180)}<span>${esc(r.title)}</span></a>`).join('');
  const pinBlock = PINS.filter(p => p.to && p.anchor && (p.from || []).includes(a.path) && p.to !== a.path)
    .map(p => `<div class="td-pin" style="margin:24px 0;padding:14px 16px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2,#f1f5f9)"><b style="display:block;margin-bottom:6px">اقرأ كمان</b><a href="${esc(p.to)}" style="font-weight:700">${esc(p.anchor)}</a>${p.note ? `<span style="color:var(--muted)"> — ${esc(p.note)}</span>` : ''}</div>`).join('');
  const sideItems = related(a, 12).slice(3, 10).map(r => `<a class="td-side-item" href="${r.path}">${thumbTag(r, 144, 108)}<span>${esc(r.title)}</span></a>`).join('');
  const analysis = String(a.analysis || '').trim();
  // three layout variants so article pages are not all one template (owner request, 8 Dec)
  // frozen by tools/renumber-articles.mjs so fixing an article's number never moves its analysis box
  const variant = a.layout_variant != null ? ((Number(a.layout_variant) % 3) + 3) % 3 : Math.abs(Number(a.no) || 0) % 3;
  // Editorial layer (18 Dec 2026): the added fact is shown with its own source, so a reader can check
  // the number that is not in the original story.
  // One line, once (main, 21 Dec 2026): the producer can list the same source several times - the price
  // desk adds one row per model - and the fact line repeated the same sentence two or three times on the page.
  const analysisFacts = (() => {
    const seen = new Set();
    return (Array.isArray(a.analysis_facts) ? a.analysis_facts : [])
      .filter(f => f && f.name && /^https?:\/\//.test(String(f.url || '')))
      .filter(f => { const k = [String(f.name).trim(), String(f.as_of || '').slice(0, 10), String(f.url)].join('|'); if (seen.has(k)) return false; seen.add(k); return true; });
  })();
  // Direction isolation for the fact line (main, 21 Dec 2026): a fact name like "رصد أسعار td-arabi (مصر)"
  // put a Latin run and neutral parentheses inside an Arabic sentence and the browser reordered them, so the
  // line read as gibberish on every price page. Every Latin/digit run gets an LTR isolate and the name and the
  // date get <bdi>, so the Arabic keeps its order and the Latin keeps its own.
  const isolateLatin = (s) => String(s || '').replace(/[A-Za-z][A-Za-z0-9._+/:-]*/g, (m) => '\u2066' + m + '\u2069');
  const analysisSrc = analysisFacts.length ? `<p class="td-analysis-src">المعلومة المضافة: ${analysisFacts.map(f => `<a href="${esc(f.url)}" rel="nofollow noopener" target="_blank"><bdi>${esc(isolateLatin(f.name))}</bdi></a>${f.as_of ? ' — قراءة <bdi>' + esc(fmtDate(f.as_of)) + '</bdi>' : ''}`).join(' · ')}</p>` : '';
  const analysisBox = analysis ? `<div class="td-analysis"><b>قراءة تحريرية من ${esc(site.site_name)}</b><p>${esc(analysis)}</p>${analysisSrc}</div>` : '';
  const quickChips = `<div class="td-quick"><span>${esc(catLabel(a.category))}</span><span>${esc(readLabel(a.readTime))}</span><span>المصدر: ${esc(a.source || '')}</span></div>`;
  bidiCheck(a.path || '', String(a.body || '') + analysisSrc);
  const bodyWithSlots = a => {
    const body = sanitize(a.body); const parts = body.split('</p>'); const out = [];
    parts.forEach((p, i) => { if (!p.trim()) return; out.push(p + '</p>');
      if (i === 0 && variant === 1 && analysisBox) out.push(analysisBox);
      if (i === 1 && variant === 2 && analysisBox) out.push(analysisBox);
      if (i === 1) out.push(adSlot('300x250', 'td-ad-m'));
      if (i === 2) { const gd = guideMatch(a); if (gd) out.push(`<div class="td-inline-rel">دليل كامل: <a href="/guides/${gd.slug}/">${esc(gd.h1)}</a></div>`); }
      if (i === 2 && relList[0]) out.push(`<div class="td-inline-rel">اقرأ أيضا: <a href="${relList[0].path}">${esc(relList[0].title)}</a></div>`);
      if (i === 2) out.push(nativeSlot());
      if (i === 4) out.push(adSlot('300x250', 'td-ad-m') + (relList[1] ? `<div class="td-inline-rel">قد يهمك: <a href="${relList[1].path}">${esc(relList[1].title)}</a></div>` : '')); });
    return out.join('');
  };
  // Stage 2 (approved mock): kicker, 3-point summary, article contents, and the "why it matters" box
  // always closing the body. Article bodies all carry <h2> section heads, so the contents list is real.
  const bodyPrepared = (() => {
    const heads = [];
    const html = sanitize(a.body).replace(/<h2([^>]*)>([\s\S]*?)<\/h2>/g, (m, attrs, inner) => {
      const t = strip(inner);
      if (!t) return m;
      const id = 'td-s' + (heads.length + 1);
      heads.push({ id, t });
      return `<h2${attrs} id="${id}">${inner}</h2>`;
    });
    return { html, heads };
  })();
  const toc = bodyPrepared.heads;
  const aBody = { ...a, body: bodyPrepared.html };
  const summaryBullets = (() => {
    const sent = (txt) => String(txt || '').split(/(?<=[.!؟])\s+/).map(x => x.trim()).filter(x => x.length > 24);
    const out = [];
    for (const x of [...sent(a.excerpt), ...sent(strip(bodyPrepared.html))]) {
      if (out.length >= 3) break;
      if (!out.some(y => y.slice(0, 40) === x.slice(0, 40))) out.push(x);
    }
    return out;
  })();
  const summaryBox = summaryBullets.length >= 2
    ? `<div class="td-summary"><b>الملخص في ${summaryBullets.length === 2 ? 'نقطتين' : `${summaryBullets.length} نقاط`}</b><ul>${summaryBullets.slice(0, 3).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`
    : '';
  const tocBox = toc.length >= 2
    ? `<nav class="td-toc" aria-label="محتويات المقال"><b>محتويات المقال</b><ol>${toc.map(h => `<li><a href="#${h.id}">${esc(h.t)}</a></li>`).join('')}</ol></nav>`
    : '';
  const kicker = `<div class="td-kicker"><a href="${hubCats().includes(a.category) ? catBase(a.category) : '/news/'}">${esc(catLabel(a.category))}</a></div>`;
  const tags = (a.tags || []).filter(t => !BAD_TAGS.has(t)).map(t => `<span class="sb-tag" style="display:inline-block;margin:0 0 6px 6px;padding:2px 10px;border-radius:12px;background:var(--surface-2,#eef2f7);font-size:.8rem">${esc(t)}</span>`).join('');
  const enc = encodeURIComponent(u), encT = encodeURIComponent(title);
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(seoTag(a.seo_title || title))}</title>
<meta name="description" content="${esc(cutSentence(desc, 200))}">
<meta name="robots" content="${a.noindex ? 'noindex,follow' : 'index,follow,max-image-preview:large'}">
<meta name="author" content="${esc(site.author_name)}">
<link rel="canonical" href="${u}">
<link rel="alternate" hreflang="ar" href="${u}">
<meta property="og:locale" content="ar_AR">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(cutSentence(desc, 200))}">
<meta property="og:url" content="${u}">
<meta property="og:image" content="${esc(img)}">
${hasDims ? `<meta property="og:image:width" content="${imgW}">\n<meta property="og:image:height" content="${imgH}">` : ''}
<meta property="article:published_time" content="${published}">
<meta property="article:modified_time" content="${modified}">
<meta property="article:section" content="${esc(catLabel(a.category))}">
${a.social_title ? `<meta name="td:social_title" content="${esc(a.social_title)}">` : ''}
${a.saves ? `<meta name="td:saves" content="${esc(a.saves)}">` : ''}
${(a.tags || []).slice(0, 5).map(t => `<meta property="article:tag" content="${esc(t)}">`).join('\n')}
${site.social_verified === true && site.facebook_url ? `<meta property="article:publisher" content="${esc(site.facebook_url)}">` : ''}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(cutSentence(desc, 200))}">
<meta name="twitter:image" content="${esc(img)}">
${PAGE_CSS}
<script type="application/ld+json">${jsonLd(ld)}</script>
${faqLd ? `<script type="application/ld+json">${jsonLd(faqLd)}</script>` : ''}
<script type="application/ld+json">${jsonLd(crumbs)}</script>
</head>
<body>
${HEADER}
<div id="td-progress"></div>
<main class="td-main">
<article class="td-article">
<nav aria-label="مسار التنقل" style="font-size:.85rem;color:var(--muted);margin-bottom:8px"><a href="/">الرئيسية</a> › <a href="/news/">الأخبار</a> › ${hubCats().includes(a.category) ? `<a href="${catBase(a.category)}">${esc(catLabel(a.category))}</a>` : `<span>${esc(catLabel(a.category))}</span>`}</nav>
${kicker}
<h1>${esc(title)}</h1>
${a.is_rumor ? '<p class="td-rumor" style="display:inline-block;background:#fef3c7;color:#92400e;padding:4px 12px;border-radius:8px;font-weight:700;font-size:.85rem;margin:0 0 10px">معلومات غير مؤكدة (تسريبات)</p>' : ''}
<div class="td-meta"><a href="${AUTHOR_PATH}" rel="author" style="color:inherit;font-weight:700;text-decoration:none">${esc(site.author_name)}</a><time datetime="${published}">${fmtDate(a.date)}</time><span>${esc(catLabel(a.category))}</span><span>${esc(readLabel(a.readTime))}</span></div>
<figure class="td-fig"><div class="td-fig-box">${imgTag}</div>${credit}</figure>
${audioPlayer(a)}
${variant === 0 ? analysisBox : ''}
${summaryBox}
<div class="td-ad-d">${adSlot('728x90')}</div>
<div class="td-ad-m">${adSlot('320x50')}</div>
${tocBox}
<div class="sb-article-body">${bodyWithSlots(aBody)}</div>
${cmpBox(a)}
<div class="td-ad-d">${adSlot('728x90')}</div>
<div class="td-ad-m">${adSlot('300x250')}</div>
<div class="td-source"><b>المصدر الأصلي</b><p style="margin:0">نشر الخبر أول مرة على <a href="${esc(a.link)}" rel="noopener nofollow" target="_blank">${esc(a.source)}</a>${a.source_title ? ' — ' + esc(decodeEnt(a.source_title)) : ''}</p><p class="td-ai-note" style="margin:8px 0 0">ننسب كل خبر إلى مصدره، ونضيف عليه قراءة تحريرية بالعربية. ${esc(site.ai_disclosure || '')}</p></div>
${site.social_verified === true ? `<div class="td-tg"><b style="font-size:1.15rem">📲 وصلك الخبر؟ خلي الباقي يوصلك لوحده</b><br><span style="opacity:.92;font-size:.95rem;display:block;margin:6px 0 4px">أهم أخبار التقنية والهواتف والذكاء الاصطناعي على تيليجرام، ومعاها أدوات مجانية: استخراج النص من الصور، تحويل الصور إلى PDF، ودمج الملفات.</span><a href="${esc((site.telegram_links && site.telegram_links.article) || site.telegram_url)}" target="_blank" rel="noopener">انضم للقناة مجانًا</a>${site.facebook_url ? ` <a href="${esc(site.facebook_url)}" target="_blank" rel="noopener">صفحتنا على فيسبوك</a>` : ''}</div>` : ''}
<div>${tags}</div>
<div class="td-sharebox">
<div class="td-share-label">عجبك الخبر؟<small>شارك الخبر مع أصحابك</small></div>
<div class="td-share-alt"><span>أو عبر:</span><a href="https://www.facebook.com/sharer/sharer.php?u=${enc}" target="_blank" rel="noopener">فيسبوك</a><a href="https://t.me/share/url?url=${enc}&text=${encT}" target="_blank" rel="noopener">تيليجرام</a><a href="https://x.com/intent/post?url=${enc}&text=${encT}" target="_blank" rel="noopener">X</a><button type="button" onclick="tdCopyLink(this)" data-url="${u}">نسخ الرابط</button></div>
</div>
<div class="td-sharebar" aria-label="مشاركة المقال"><a class="tg" href="https://t.me/share/url?url=${enc}&text=${encT}" target="_blank" rel="noopener" aria-label="مشاركة المقال على تيليجرام" title="تيليجرام"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg><span>تيليجرام</span></a><a class="fb" href="https://www.facebook.com/sharer/sharer.php?u=${enc}" target="_blank" rel="noopener" aria-label="مشاركة المقال على فيسبوك" title="فيسبوك"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg><span>فيسبوك</span></a><a class="x" href="https://x.com/intent/post?url=${enc}&text=${encT}" target="_blank" rel="noopener" aria-label="مشاركة المقال على إكس" title="إكس"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg><span>إكس</span></a><button type="button" class="ig" onclick="tdNativeShare(this)" data-url="${u}" data-title="${encT}" aria-label="مشاركة عبر إنستجرام" title="إنستجرام"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z"/></svg><span>إنستجرام</span></button><button type="button" class="cp" onclick="tdCopyLink(this)" data-url="${u}" aria-label="نسخ رابط المقال" title="نسخ الرابط"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg><span>نسخ الرابط</span></button></div>
<div style="margin:26px 0;padding:16px 18px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2,#f1f5f9)"><b style="display:block;margin-bottom:8px">🛠️ أدوات مجانية قد تفيدك</b><a href="/free-tools/images-to-pdf/">تحويل الصور إلى PDF</a> · <a href="/free-tools/merge-pdf/">دمج ملفات PDF</a> · <a href="/free-tools/arabic-ocr/">استخراج النص من الصورة</a> · <a href="/free-tools/qr-generator/">مولد رمز QR</a> · <a href="/free-tools/">كل الأدوات</a></div>
${pinBlock}
<h2 style="font-size:1.2rem;margin:28px 0 10px">اقرأ كمان</h2>
<div class="td-cards">${relCards}</div>
</article>
<aside class="td-side">
${adSlot('160x600', 'td-ad-d')}${adSlot('300x250', 'td-ad-d')}
<div class="td-card"><h3>أدوات مجانية</h3><p style="margin:0;line-height:2"><a href="/free-tools/images-to-pdf/">صور إلى PDF</a><br><a href="/free-tools/merge-pdf/">دمج PDF</a><br><a href="/free-tools/qr-generator/">مولد QR</a><br><a href="/free-tools/arabic-ocr/">نص من صورة</a></p></div>
<div class="td-card"><h3>الأحدث</h3>${sideItems}</div>
</aside>
</main>
<script>(function(){var b=document.getElementById('td-progress');addEventListener('scroll',function(){var h=document.documentElement;var p=h.scrollTop/(h.scrollHeight-h.clientHeight||1);b.style.width=Math.min(100,p*100)+'%'},{passive:true})})();</script>
${a.audio && a.audio.url ? AUDIO_JS : ''}
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

function guidePage(g) {
  const u = BASE + '/guides/' + g.slug + '/';
  const matched = articles.filter(a => (!g.categories || g.categories.includes(a.category)) && (g.match || []).some(m => ((a.title || '') + ' ' + (a.tags || []).join(' ') + ' ' + (a.excerpt || '')).toLowerCase().includes(String(m).toLowerCase())));
  const items = matched.slice(0, 40);
  const list = items.map(a => `<li class="hub-item"><a class="hub-title" href="${a.path}">${esc(a.title)}</a><div class="hub-meta">${fmtDate(a.date)} · ${esc(catLabel(a.category))}</div><p class="hub-ex">${esc(a.excerpt || '')}</p></li>`).join('');
  // Audit 18 Dec, item 14: every guide section links to what we actually published on that part of the
  // subject, instead of describing it with no way to read more.
  const secWords = (t) => new Set(String(t || '').replace(/<[^>]+>/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 3));
  const linksFor = (x) => {
    const sw = secWords(x.h2 + ' ' + (x.html || ''));
    const scored = items.map(a => { const aw = secWords(a.title + ' ' + (a.tags || []).join(' ')); let n = 0; for (const w of aw) if (sw.has(w)) n++; return { a, n }; })
      .filter(z => z.n > 0).sort((p, q) => q.n - p.n).slice(0, 4);
    return scored.length ? `<div class="td-guide-links" style="margin:10px 0 18px;padding:12px 14px;border:1px solid var(--border);border-radius:12px"><b style="display:block;margin-bottom:6px">روابط من الموقع</b><ul style="margin:0;padding-inline-start:20px;line-height:1.9">${scored.map(z => `<li><a href="${z.a.path}">${esc(z.a.title)}</a></li>`).join('')}</ul></div>` : '';
  };
  const secs = (g.sections || []).map(x => `<h2>${esc(x.h2)}</h2>${x.html || ''}${linksFor(x)}`).join('');
  // FAQ on every guide: questions and answers written from the guide's own sections, 40-60 words each,
  // visible on the page and mirrored in FAQPage schema (owner audit, 16 Dec 2026)
  const gfaq = (Array.isArray(g.faq) ? g.faq : []).filter(x => x && x.q && x.a);
  const faqBlock = gfaq.length ? `<section class="td-faq" style="margin:28px 0;border:1px solid var(--border);border-radius:14px;padding:16px 18px;background:var(--surface)"><h2 style="margin-top:0">أسئلة سريعة</h2>${gfaq.map(x => `<div style="margin:14px 0"><h3 style="font-size:1rem;margin:0 0 6px">${esc(x.q)}</h3><p style="margin:0;color:var(--text-2);line-height:1.9">${esc(x.a)}</p></div>`).join('')}</section>` : '';
  const faqLd = gfaq.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: gfaq.map(x => ({ '@type': 'Question', name: String(x.q).trim(), acceptedAnswer: { '@type': 'Answer', text: String(x.a).trim() } })) } : null;
  const modified = isoClean(items[0]?.date || new Date());
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: g.h1, description: g.description, url: u, inLanguage: 'ar', dateModified: modified, isPartOf: { '@type': 'WebSite', name: site.site_name, url: BASE }, publisher: { '@type': 'Organization', name: site.site_name, url: BASE, logo: { '@type': 'ImageObject', url: site.logo_url }, sameAs: SOCIAL_URLS } };
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: site.site_name, item: BASE + '/' },
    { '@type': 'ListItem', position: 2, name: 'أدلة', item: BASE + '/guides/' },
    { '@type': 'ListItem', position: 3, name: g.h1, item: u }] };
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(seoTag(g.seo_title || g.h1))}</title>
<meta name="description" content="${esc(g.description)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${u}">
<link rel="alternate" hreflang="ar" href="${u}">
<meta property="og:type" content="article"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="${esc(g.h1)}"><meta property="og:description" content="${esc(g.description)}"><meta property="og:url" content="${u}">
<meta property="og:image" content="${esc(site.logo_url)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(g.h1)}"><meta name="twitter:description" content="${esc(g.description)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
<script type="application/ld+json">${jsonLd(crumbs)}</script>
${faqLd ? `<script type="application/ld+json">${jsonLd(faqLd)}</script>` : ''}
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><article class="sb-article" style="max-width:860px;margin:0 auto">
<nav aria-label="مسار التنقل" style="font-size:.85rem;color:var(--muted);margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/guides/">أدلة</a></nav>
<h1>${esc(g.h1)}</h1>
<div class="sb-article-body">${g.intro || ''}${secs}${faqBlock}</div>
<h2 id="latest">أحدث ما نشرناه</h2>
<ul class="hub-list">${list}</ul>
<div class="td-tg"><strong>تابعنا على تيليجرام</strong><br>أهم الأخبار في دقيقة كل يوم<br><a href="https://t.me/TDArabi_News" target="_blank" rel="noopener">تيليجرام TD بالعربي</a></div>
</article></div></main>
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

function authorPage() {
  const name = site.author_name;
  const u = BASE + AUTHOR_PATH;
  const bio = String(site.author_bio || '').split('\n').filter(Boolean);
  const role = site.author_title || 'محرر';
  const mine = articles.slice(0, 24);
  const list = mine.map(a => `<li class="hub-item"><a class="hub-title" href="${a.path}">${esc(a.title)}</a><div class="hub-meta">${fmtDate(a.date)} · ${esc(catLabel(a.category))}</div><p class="hub-ex">${esc(a.excerpt || '')}</p></li>`).join('');
  const ld = { '@context': 'https://schema.org', '@type': 'Person', '@id': u + '#person', name, url: u, jobTitle: role, description: bio.join(' '), image: site.logo_url, sameAs: SOCIAL_URLS, knowsAbout: ['أخبار التقنية', 'الهواتف الذكية', 'الذكاء الاصطناعي', 'الأمن السيبراني'], worksFor: { '@type': 'Organization', name: site.site_name, url: BASE, logo: { '@type': 'ImageObject', url: site.logo_url }, sameAs: SOCIAL_URLS }, mainEntityOfPage: { '@type': 'WebPage', '@id': u } };
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: site.site_name, item: BASE + '/' },
    { '@type': 'ListItem', position: 2, name: 'فريق التحرير', item: u }] };
  const initials = String(name).trim().split(/\s+/).slice(0, 2).map(w => w[0]).join(' ');
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(name)} — ${esc(role)} | ${esc(site.site_name)}</title>
<meta name="description" content="${esc(name)}، ${esc(role)} في ${esc(site.site_name)}. ${esc(bio[0] || '').slice(0, 120)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="${esc(name)}">
<link rel="canonical" href="${u}">
<link rel="alternate" hreflang="ar" href="${u}">
<meta property="og:type" content="profile"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="${esc(name)} — ${esc(role)}"><meta property="og:description" content="${esc(bio[0] || '')}"><meta property="og:url" content="${u}"><meta property="og:image" content="${esc(site.logo_url)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
<script type="application/ld+json">${jsonLd(crumbs)}</script>
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><article class="sb-article" style="max-width:860px;margin:0 auto">
<nav aria-label="مسار التنقل" style="font-size:.85rem;color:var(--muted);margin-bottom:10px"><a href="/">الرئيسية</a> › <a href="/about.html">من نحن</a> › فريق التحرير</nav>
<div style="display:flex;gap:16px;align-items:center;margin:6px 0 18px"><div aria-hidden="true" style="width:74px;height:74px;border-radius:50%;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:1.5rem;flex:none">${esc(initials)}</div><div><h1 style="margin:0">${esc(name)}</h1><p style="margin:4px 0 0;color:var(--muted)">${esc(role)} — ${esc(site.site_name)}</p></div></div>
<div class="sb-article-body">${bio.map(p => `<p>${esc(p)}</p>`).join('')}
<p>للتواصل مع فريق التحرير، أو للإبلاغ عن خطأ في خبر، أو لطلب تصحيح: <a href="/contact.html">صفحة اتصل بنا</a> أو البريد <a href="mailto:${esc(site.contact_email || '')}">${esc(site.contact_email || '')}</a>.</p></div>
<h2 id="latest" style="font-size:1.2rem;margin:26px 0 10px">أحدث ما كتبه</h2>
<ul class="hub-list">${list}</ul>
<p style="margin-top:20px;font-size:.9rem">اقرأ أيضا: <a href="/about.html">من نحن</a> · <a href="/editorial-policy.html">السياسة التحريرية</a> · <a href="/privacy.html">سياسة الخصوصية</a></p>
</article></div></main>
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

const HUB_MIN = 5;
const hubCats = () => Object.keys(CATS).filter(c => articles.filter(a => a.category === c).length >= HUB_MIN);
const catBase = c => c ? `/category/${c}/` : '/news/';
// Reviews hub (/reviews/): every review, hands-on and comparison article in one crawlable page.
const REVIEW_RE = /(مراجعة|مراجعه|تجربة|تجربتنا|اختبار|review|hands-on|مقارنة)/i;
function reviewArticles() {
  return articles.filter(a => REVIEW_RE.test(a.title || '') || (a.tags || []).some(t => /مراجعة|review/i.test(String(t))));
}
function reviewsPage() {
  const u = BASE + '/reviews/';
  const items = reviewArticles();
  const list = items.slice(0, 80).map(a => `<li class="hub-item"><a class="hub-title" href="${a.path}">${esc(a.title)}</a><div class="hub-meta">${fmtDate(a.date)} · ${esc(catLabel(a.category))}</div><p class="hub-ex">${esc(a.excerpt || '')}</p></li>`).join('');
  const TT = 'مراجعات وتجارب التقنية بالعربي | ' + site.site_name;
  const DD = `مراجعات وتجارب ${site.site_name}: ${items.length} مراجعة وتجربة عملية للهواتف والألعاب والسماعات وأجهزة التقنية بالعربية، مع المواصفات والأسعار والانطباع النهائي.`;
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'مراجعات وتجارب', url: u, inLanguage: 'ar',
    description: DD, isPartOf: { '@type': 'WebSite', name: site.site_name, url: BASE },
    mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.slice(0, 40).map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: url(a), name: a.title })) } };
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: site.site_name, item: BASE + '/' },
    { '@type': 'ListItem', position: 2, name: 'مراجعات وتجارب', item: u }] };
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(TT)}</title>
<meta name="description" content="${esc(DD)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${u}">
<link rel="alternate" hreflang="ar" href="${u}">
${AD_CSS}
<meta property="og:type" content="website"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="تقارير وتجارب منقولة"><meta property="og:url" content="${u}"><meta property="og:image" content="${esc(site.logo_url)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
<script type="application/ld+json">${jsonLd(crumbs)}</script>
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:900px;margin:0 auto">
<nav aria-label="مسار التنقل" style="font-size:.85rem;color:var(--muted);margin-bottom:8px"><a href="/">الرئيسية</a> › <span>تقارير وتجارب منقولة</span></nav>
<h1>تقارير وتجارب منقولة</h1>
<p style="font-size:1.05rem;line-height:1.9;color:var(--text-2)">هذه الصفحة تجمع تقارير وتجارب منقولة عن جهات أخرى، وليست اختبارات أجراها ${esc(site.site_name)} بنفسه. لا نعمل بصحفيين ميدانيين ولا نملك معمل قياس، ولا ندّعي تجربة عملية لم نجريها: كل عنصر هنا إما خبر أو تقرير عن اختبار نشرته جهة أخرى ونذكرها، أو بيانات أسعار جمعناها بأنفسنا من متاجر تعلن أسعارها بتاريخ قراءته. التسريبات تُنشر كأخبار موسومة بأنها غير مؤكدة، لا كتجارب.</p>
<nav aria-label="أقسام ذات صلة" class="hub-chips"><a href="/news/">كل الأخبار</a><a href="/phones/">أسعار الهواتف</a><a href="/compare/">مقارنات الهواتف</a><a href="/guides/">أدلة الشراء</a></nav>
${AD_HUB_TOP}
<ul class="hub-list">${list || '<li class="hub-item"><p class="hub-ex">لا توجد مراجعات منشورة بعد.</p></li>'}</ul>
${AD_HUB_BOTTOM}
</div></div></main>
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

// ---------- category pages (stage 3): header + count, tag chips, newest/most-read sort,
// row list instead of cards, "تحميل المزيد", most-read-in-section sidebar. ----------
// The only real readership number in the repo is Google Search Console clicks per page (28 days);
// views in data/articles/index.json are all zero, so "الأكثر قراءة" ranks by GSC clicks.
const READS = (() => { try { return JSON.parse(fs.readFileSync('data/seo/gsc-pages-28d.json', 'utf8')) || {}; } catch { return {}; } })();
const readsOf = a => { const k = BASE + a.path; return Number(READS[k] || READS[k.replace(/\/$/, '')] || READS[k + '/'] || 0) || 0; };
const hubThumb = r => {
  const u = String(r.image || '');
  // a card thumbnail never hotlinks a source site's photo: Pexels and our own files are fine
  if (/^https?:\/\/(images\.)?pexels\.com\//.test(u)) return u.replace(/([?&])w=\d+/, '$1w=200').replace(/([?&])h=\d+/, '$1h=140').replace(/([?&])dpr=\d+/, '$1dpr=1');
  if (u.startsWith(BASE + '/')) return u;
  try { if (fs.existsSync(path.join(OUT, r.path.replace(/^\//, ''), 'og-v3.jpg'))) return BASE + r.path + 'og-v3.jpg'; } catch (e) {}
  return BASE + '/img/og-image.png';
};
const CAT_MORE_JS = `<script>(function(){
var feed=document.getElementById('tdFeed');if(!feed)return;
var rows=[].slice.call(feed.querySelectorAll('.td-frow'));
var more=document.getElementById('tdMore'),sortWrap=document.getElementById('tdSort'),chips=document.getElementById('tdChips'),countEl=document.getElementById('tdCatCount');
var BATCH=12,shown=BATCH,filter=null,mode='new';
function ago(ts){var d=Math.floor((Date.now()-ts)/1000);if(d<3600){return 'منذ '+Math.max(1,Math.floor(d/60))+' دقيقة'}if(d<86400){return 'منذ '+Math.floor(d/3600)+' ساعة'}var dd=Math.floor(d/86400);if(dd<30)return 'منذ '+dd+' يوم';return 'منذ '+Math.floor(dd/30)+' شهر'}
rows.forEach(function(r){var t=+r.getAttribute('data-ts'),s=r.querySelector('.td-ago');if(s&&t)s.textContent=ago(t)});
function render(){
 var arr=rows.slice();
 arr.sort(mode==='read'?function(a,b){return (+b.getAttribute('data-reads'))-(+a.getAttribute('data-reads'))||(+b.getAttribute('data-ts'))-(+a.getAttribute('data-ts'))}:function(a,b){return (+b.getAttribute('data-ts'))-(+a.getAttribute('data-ts'))});
 var list=arr.filter(function(r){return !filter||('|'+r.getAttribute('data-tags')+'|').indexOf('|'+filter+'|')>-1});
 arr.forEach(function(r){feed.appendChild(r)});
 list.forEach(function(r,i){r.style.display=i<shown?'':'none'});
 arr.forEach(function(r){if(list.indexOf(r)<0)r.style.display='none'});
 var rest=list.length-shown;
 if(more){var href=more.getAttribute('data-href')||'';
  if(rest>0){more.hidden=false;more.setAttribute('data-nav','0');more.textContent='تحميل المزيد ('+rest+' خبر)'}
  else if(href){more.hidden=false;more.setAttribute('data-nav','1');more.setAttribute('href',href);more.textContent='الصفحة التالية ←'}
  else{more.hidden=true}}
 if(countEl)countEl.textContent=filter?(list.length+' خبر في وسم '+filter):(countEl.getAttribute('data-base')||'');
}
if(more)more.addEventListener('click',function(e){if(more.getAttribute('data-nav')==='1')return;e.preventDefault();shown+=BATCH;render()});
if(chips)chips.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;e.preventDefault();
 [].forEach.call(chips.querySelectorAll('a'),function(x){x.classList.toggle('on',x===a)});
 filter=a.getAttribute('data-tag')||null;shown=BATCH;render()});
if(sortWrap)sortWrap.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;e.preventDefault();
 [].forEach.call(sortWrap.querySelectorAll('a'),function(x){x.classList.toggle('on',x===a)});
 mode=a.getAttribute('data-mode')||'new';shown=BATCH;render()});
render();
})();</script>`;

function catPage(items, page, pages, cat, all) {
  const root = catBase(cat), lab = catLabel(cat);
  const pg = p => p === 1 ? root : root + 'page/' + p + '/';
  const u = BASE + pg(page);
  const total = all.length;
  const lastTs = all.reduce((m, a) => Math.max(m, +new Date(a.date) || 0), 0);
  const lastTxt = lastTs ? fmtDate(new Date(lastTs).toISOString()) : '';
  const H1 = 'أخبار ' + lab;
  const TT = `أخبار ${lab} بالعربي${page > 1 ? ' - صفحة ' + page : ''} | ${site.site_name}`;
  const DD = `أحدث أخبار ${lab} بالعربية${page > 1 ? ' - صفحة ' + page : ''}: ${total} خبراً من ${site.site_name} مرتبة من الأحدث، مع الأكثر قراءة في القسم.`;
  const tagCount = {};
  all.forEach(a => (a.tags || []).forEach(t => {
    const s = String(t || '').trim();
    if (!s || s.length > 24 || BAD_TAGS.has(s) || s === lab) return;
    tagCount[s] = (tagCount[s] || 0) + 1;
  }));
  const chipTags = Object.entries(tagCount).filter(([, n]) => n >= 3).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([t]) => t);
  const chips = `<div class="td-subchips" id="tdChips"><a class="on" href="${root}" data-tag="">الكل</a>${chipTags.map(t => `<a href="${root}?tag=${encodeURIComponent(t)}" data-tag="${esc(t)}">${esc(t)}</a>`).join('')}</div>`;
  const sortBar = `<div class="td-sort" id="tdSort" role="tablist"><a class="on" href="${root}" data-mode="new" role="tab" aria-selected="true">الأحدث</a><a href="${root}?sort=read" data-mode="read" role="tab" aria-selected="false">الأكثر قراءة</a></div>`;
  // only the first 12 rows are in the HTML; the load-more link walks to the next page instead of
  // shipping the whole section to the browser (owner audit, 16 Dec 2026)
  const rows = items.slice(0, 12).map(a => `<a class="td-frow" href="${a.path}" data-ts="${+new Date(a.date) || 0}" data-reads="${readsOf(a)}" data-tags="${esc((a.tags || []).join('|'))}"><img src="${esc(hubThumb(a))}" alt="${esc(a.title)}" loading="lazy" width="96" height="70"><div class="td-frow-b"><h3>${esc(a.title)}</h3><p>${esc(a.excerpt || '')}</p><div class="td-frow-meta"><span class="td-frow-cat">${esc(catLabel(a.category))}</span><span class="td-ago">${fmtDate(a.date)}</span></div></div></a>`).join('');
  const moreHref = page < pages ? pg(page + 1) : '';
  const more = `<a class="td-more" id="tdMore" href="${moreHref || '#'}" data-href="${moreHref}"${moreHref ? '' : ' hidden'}>تحميل المزيد</a>`;
  const nav = `<nav style="display:flex;gap:14px;margin-top:20px">${page > 1 ? `<a href="${pg(page - 1)}">الصفحة السابقة</a>` : ''}${page < pages ? `<a href="${pg(page + 1)}">الصفحة التالية</a>` : ''}</nav>`;
  const rank = [...all].sort((x, y) => readsOf(y) - readsOf(x) || (+new Date(y.date) || 0) - (+new Date(x.date) || 0)).slice(0, 3)
    .map((a, i) => `<a class="td-rrow" href="${a.path}"><b>${String(i + 1).padStart(2, '0')}</b><h3>${esc(a.title)}</h3></a>`).join('');
  const tg = `<div class="td-tgcard"><span class="td-tgcard-ic"><svg viewBox="0 0 24 24" width="19" height="19" fill="#fff" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></span><div><h3>قناة TD بالعربي</h3><p>كل خبر أول ما ينزل، على تيليجرام</p></div><a href="https://t.me/+VZ3FKkl2rIUxODFk" target="_blank" rel="noopener">انضم</a></div>`;
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: H1, url: u, inLanguage: 'ar', description: DD,
    isPartOf: { '@type': 'WebSite', name: site.site_name, url: BASE },
    mainEntity: { '@type': 'ItemList', numberOfItems: total, itemListElement: items.slice(0, 40).map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: BASE + a.path, name: a.title })) } };
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(TT)}</title>
<meta name="description" content="${esc(DD)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${u}">
<link rel="alternate" hreflang="ar" href="${u}">
${AD_CSS}
<meta property="og:type" content="website"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="${esc(H1)}"><meta property="og:url" content="${u}"><meta property="og:image" content="${esc(site.logo_url)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><div style="max-width:1100px;margin:0 auto">
<nav aria-label="مسار التنقل" style="font-size:.8rem;color:var(--muted);margin-bottom:8px"><a href="/">الرئيسية</a> › <a href="/news/">الأخبار</a> › <span>${esc(lab)}</span></nav>
<div class="td-cat-head"><h1>${esc(H1)}</h1><p id="tdCatCount" data-base="${total} خبر · آخر تحديث ${esc(lastTxt)}">${total} خبر · آخر تحديث ${esc(lastTxt)}</p></div>
${chips}
${sortBar}
${AD_HUB_TOP}
<div class="td-cols">
  <div class="td-col-main"><div class="td-feed" id="tdFeed">${rows}</div>${more}${nav}</div>
  <aside class="td-col-side"><div class="td-sec"><div class="td-sec-head"><h2>الأكثر قراءة في القسم</h2></div><div class="td-rank">${rank}</div></div>${tg}</aside>
</div>
${AD_HUB_BOTTOM}
</div></div></main>
${FOOTER}
${CAT_MORE_JS}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

function hubPage(items, page, pages, cat) {
  const root = catBase(cat), lab = cat ? catLabel(cat) : '';
  const pg = p => p === 1 ? root : root + 'page/' + p + '/';
  const u = BASE + pg(page);
  const H1 = cat ? 'أخبار ' + lab : 'آخر الأخبار';
  const TT = cat ? `أخبار ${lab} بالعربي${page > 1 ? ' - صفحة ' + page : ''} | ${site.site_name}` : `آخر أخبار التقنية والذكاء الاصطناعي${page > 1 ? ' - صفحة ' + page : ''} | ${site.site_name}`;
  const DD = cat
    ? `أحدث أخبار ${lab} بالعربية${page > 1 ? ' - صفحة ' + page : ''}: ${items.length} خبراً مختاراً من ${site.site_name} عن الهواتف والذكاء الاصطناعي والألعاب والأمن السيبراني.`
    : `آخر أخبار التقنية والذكاء الاصطناعي بالعربية${page > 1 ? ' - صفحة ' + page : ''}: ${items.length} خبراً عن الهواتف والشركات والألعاب والسيارات الكهربائية من ${site.site_name}.`;
  const catNav = cat !== undefined ? `<nav aria-label="الأقسام" class="hub-chips"><a href="/news/">الكل</a>${hubCats().map(c => `<a href="${catBase(c)}"${c === cat ? ' style="font-weight:800"' : ''}>${esc(catLabel(c))}</a>`).join('')}${cat === 'phones' ? `<a href="/phones/">دليل الهواتف</a><a href="/compare/">مقارنات</a><a href="/prices/">أسعار الموبايلات</a>` : ''}</nav>` : '';
  const list = items.map(a => `<li class="hub-item"><a class="hub-title" href="${a.path}">${esc(a.title)}</a><div class="hub-meta">${fmtDate(a.date)} · ${esc(catLabel(a.category))}</div><p class="hub-ex">${esc(a.excerpt || '')}</p></li>`).join('');
  const nav = `<nav style="display:flex;gap:14px;margin-top:20px">${page > 1 ? `<a href="${pg(page - 1)}">الصفحة السابقة</a>` : ''}${page < pages ? `<a href="${pg(page + 1)}">الصفحة التالية</a>` : ''}</nav>`;
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: H1, url: u, inLanguage: 'ar', description: DD,
    isPartOf: { '@type': 'WebSite', name: site.site_name, url: BASE },
    mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.slice(0, 40).map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: BASE + a.path, name: a.title })) } };
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>${esc(TT)}</title>
<meta name="description" content="${esc(DD)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${u}">
${AD_CSS}
<meta property="og:type" content="website"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="${esc(H1)}"><meta property="og:url" content="${u}"><meta property="og:image" content="${esc(site.logo_url)}">
<script type="application/ld+json">${jsonLd(ld)}</script>
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:900px;margin:0 auto"><h1>${esc(H1)}</h1>${catNav}${AD_HUB_TOP}<ul class="hub-list">${list}</ul>${AD_HUB_BOTTOM}${nav}</div></div></main>
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`;
}

// ---------- pages ----------
// Owner rule (17 Dec 2026, via main): nothing publishes under 650 words, ever. A NEW article page whose
// body is under the floor is never written. Pages that already exist and predate the rule still rebuild,
// and every live page under the bar is listed at the end so it can be handled deliberately.
const FLOOR_WORDS = 650;
const bodyWords = (a) => String(a.body || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
const floorBlocked = [];
const floorThin = [];
if (!SITEMAPS_ONLY) {
  let n = 0;
  for (const a of articles) {
    const rel = a.path.replace(/^\//, '') + 'index.html';
    const exists = fs.existsSync(path.join(OUT, rel));
    const w = bodyWords(a);
    // The floor is checked before anything else: a page that does not exist yet and is under the bar is
    // never written, whatever flag started the build.
    if (!exists && w < FLOOR_WORDS) { floorBlocked.push({ path: a.path, words: w }); continue; }
    if (ONLY.size ? ONLY.has(a.path) : (ALL || !exists)) { write(rel, articlePage(a)); n++; }
    else if (w < FLOOR_WORDS) floorThin.push({ path: a.path, words: w, live: true });
  }
  if (floorBlocked.length) {
    console.log('FLOOR: refused to publish ' + floorBlocked.length + ' new article(s) under ' + FLOOR_WORDS + ' words: ' + floorBlocked.map(x => x.path + ' (' + x.words + 'w)').join(', '));
    // In the real tree this is a stop, not a warning: a page that exists in the data but not on disk would 404.
    if (OUT === '.' && !ONLY.size) { console.log('FLOOR: build stopped - fix or drop the article above'); process.exit(1); }
  }
  const thinLive = floorThin.filter(x => x.live).length;
  if (thinLive) console.log('FLOOR: ' + thinLive + ' existing page(s) still under ' + FLOOR_WORDS + ' words (predate the rule, listed for the owner, not touched)');
  // Removed articles keep a page (main, 20 Dec 2026). A hand-added page cannot survive this build - the prune
  // below deletes anything not in index.json - so the build itself writes the holding page from
  // data/health/removed-articles.json: a redirect to the replacement story when the row has one, otherwise a
  // withdrawn-story page that links to the news hub. The .redirect marker is what the prune already honours.
  {
    let removed = [];
    try { removed = JSON.parse(fs.readFileSync('data/health/removed-articles.json', 'utf8')); } catch { removed = []; }
    let made = 0;
    for (const r of (Array.isArray(removed) ? removed : [])) {
      const p = String(r.path || (r.link ? String(r.link).replace(BASE, '') : '')).trim();
      if (!p.startsWith('/') || p.split('/').filter(Boolean).length < 2) continue;
      const rel = p.replace(/^\//, '').replace(/\/?$/, '/') + 'index.html';
      const alt = r.alternate ? String(r.alternate) : '';
      const t = esc(r.title || 'خبر تم سحبه');
      const inner = alt
        ? `<p>هذا الخبر نُشر في نسخته الأصلية على td-arabi.</p><p><a href="${esc(alt)}">الانتقال إلى المقال</a></p>`
        : `<p>هذا الخبر تم سحبه من الموقع.</p><p>تجد أخبار التقنية اليومية في <a href="/news/">قسم الأخبار</a>.</p>`;
      const head = alt
        ? `<link rel="canonical" href="${esc(alt)}">\n<meta name="robots" content="noindex, follow">\n<meta http-equiv="refresh" content="0; url=${esc(alt)}">\n<script>location.replace(${JSON.stringify(alt)});</script>`
        : `<meta name="robots" content="noindex, follow">`;
      write(rel, `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t} | ${esc(site.site_name)}</title>
${head}
<style>body{font-family:system-ui,Arial,sans-serif;background:#0f1115;color:#e8eaed;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}a{color:#7cc4ff}</style>
</head>
<body><div style="text-align:center;padding:24px;max-width:560px"><h1 style="font-size:20px">${t}</h1>${inner}</div><script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`);
      try { const dir = path.join(OUT, p.replace(/^\//, '').replace(/\/?$/, '/')); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '.redirect'), alt || 'removed'); } catch (e) { console.log('removed-article marker failed: ' + String(e.message).slice(0, 120)); }
      made++;
    }
    if (made) console.log('removed articles: ' + made + ' holding page(s) written from data/health/removed-articles.json');
  }
  // prune pages of articles that were deleted or unpublished (only in the real tree)
  if (OUT === '.' && fs.existsSync('news')) {
    const keep = new Set(articles.map(a => a.path.split('/')[2]));
    let pr = 0;
    for (const d of fs.readdirSync('news', { withFileTypes: true })) {
      if (!d.isDirectory() || d.name === 'page' || keep.has(d.name)) continue;
      if (fs.existsSync(path.join('news', d.name, '.redirect'))) continue; // redirect stub of a deleted duplicate: never prune
      if (fs.existsSync(path.join('news', d.name, 'index.html')) && articles.length > 20) { fs.rmSync(path.join('news', d.name), { recursive: true, force: true }); pr++; }
    }
    if (pr) console.log('pruned ' + pr + ' stale article pages');
  }
  const PER = 40, pages = Math.max(1, Math.ceil(articles.length / PER));
  for (let p = 1; p <= pages; p++) write(p === 1 ? 'news/index.html' : `news/page/${p}/index.html`, hubPage(articles.slice((p - 1) * PER, p * PER), p, pages, ''));
  for (const c of hubCats()) {
    const items = articles.filter(a => a.category === c), cp = Math.max(1, Math.ceil(items.length / PER));
    for (let p = 1; p <= cp; p++) write(p === 1 ? `category/${c}/index.html` : `category/${c}/page/${p}/index.html`, catPage(items.slice((p - 1) * PER, p * PER), p, cp, c, items));
  }
  for (const g of guides) write(`guides/${g.slug}/index.html`, guidePage(g));
  write(`author/${AUTHOR_SLUG}/index.html`, authorPage());
  {
    const plain = v => String(v || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const items = guides.map(g => {
      const secs = (g.sections || []).map(x => `<li>${esc(x.h2 || '')}</li>`).join('');
      return `<li class="hub-item"><a class="hub-title" href="/guides/${g.slug}/">${esc(g.h1)}</a><p class="hub-ex">${esc(g.description)}</p><p class="hub-ex">${esc(plain(g.intro))}</p>${secs ? `<ul class="hub-sub">${secs}</ul>` : ''}</li>`;
    }).join('');
    const u = BASE + '/guides/';
    write('reviews/index.html', reviewsPage());
    write('guides/index.html', `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
${HEAD_COMMON}
<title>أدلة TD بالعربي | ${esc(site.site_name)}</title>
<meta name="description" content="أدلة عربية محدّثة باستمرار: GTA 6، شراء الهواتف، وأدوات الذكاء الاصطناعي المجانية.">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${u}">
<meta property="og:type" content="website"><meta property="og:locale" content="ar_AR"><meta property="og:site_name" content="${esc(site.site_name)}">
<meta property="og:title" content="أدلة TD بالعربي"><meta property="og:url" content="${u}"><meta property="og:image" content="${esc(site.logo_url)}">
</head>
<body>
${HEADER}
<main class="sb-article-main"><div class="sb-container" style="display:block"><div class="sb-article" style="max-width:900px;margin:0 auto"><h1>أدلة</h1><p>أدلة عربية محدّثة باستمرار تجمع كل ما نشرناه عن موضوع واحد في صفحة واحدة: الأخبار والشرح خطوة بخطوة في نفس المكان، وكل دليل بيتحدّث تلقائيًا كل ما ننشر جديدًا عن الموضوع.</p><ul class="hub-list">${items}</ul></div></div></main>
${FOOTER}
<script src="/js/season.js" defer></script>
<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>
</body>
</html>
`);
  }
  {
    // Hand-written pages carry their own Adsterra markup; keep them in the same ad state as generated ones.
    const handWritten = ['index.html', 'free-tools/index.html'];
    try {
      for (const d of fs.readdirSync('free-tools', { withFileTypes: true })) {
        if (d.isDirectory() && fs.existsSync(path.join('free-tools', d.name, 'index.html'))) handWritten.push(`free-tools/${d.name}/index.html`);
      }
    } catch (e) {}
    for (const rel of handWritten) {
      try {
        const f = path.join(OUT, rel);
        const before = fs.readFileSync(f, 'utf8');
        const after = adState(before);
        if (after !== before) { fs.writeFileSync(f, after, 'utf8'); console.log('ad state applied: ' + rel); }
      } catch (e) {}
    }
  }
  // 44) our own page-view counter on every page, hand-written ones included (main, 21 Dec 2026). Generated pages
  // already carry it; this sweep covers index.html, free-tools, the legal pages and anything another script writes.
  {
    const COUNTER = `<script>addEventListener('load',function(){try{fetch('https://td-bot.td-arabi.workers.dev/hit?p='+encodeURIComponent(location.pathname),{method:'POST',keepalive:true,mode:'no-cors'})}catch(e){}})</script>`;
    const skip = new Set(['node_modules', '.git', '.github', 'data', 'scripts', 'assets', 'js', 'css', '.gitignore']);
    const files = [];
    const walk = (d, depth) => {
      if (depth > 5) return;
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
      for (const e of ents) {
        if (skip.has(e.name) || e.name.startsWith('.')) continue;
        const f = d === '.' ? e.name : d + '/' + e.name;
        if (e.isDirectory()) walk(f, depth + 1);
        else if (e.name.endsWith('.html')) files.push(f);
      }
    };
    walk(OUT, 0);
    let fixed = 0;
    for (const f of files) {
      try {
        const before = fs.readFileSync(f, 'utf8');
        if (before.indexOf('td-arabi.workers.dev/hit') >= 0) continue;
        if (before.indexOf('</body>') < 0) continue;
        fs.writeFileSync(f, before.replace('</body>', COUNTER + '\n</body>'), 'utf8');
        fixed++;
      } catch (e) {}
    }
    console.log('page-view counter: added to ' + fixed + ' page(s), already on ' + (files.length - fixed) + ' of ' + files.length + ' html file(s)');
  }
  console.log(`pages: ${n} article pages written, ${pages} hub pages, ${hubCats().length} category hubs`);
  if (bidiRisky.length) { console.log('bidi warning: ' + bidiRisky.length + ' page(s) carry a parenthesised Latin/number run with no direction isolate: ' + bidiRisky.slice(0, 8).map(x => x.path + ' (' + x.runs + ')').join(', ')); } else console.log('bidi warning: none');
  if (OUT === '.') { try { fs.writeFileSync('data/articles/clean-report.json', JSON.stringify({ at: new Date().toISOString(), stats: cleanStats, chrome: binAvailable('google-chrome'), convert: binAvailable('convert'), magick: binAvailable('magick'), curl: binAvailable('curl') }, null, 1)); } catch (e) {} }
}

// ---------- sitemaps ----------
const xml = s => esc(s);
const now = new Date();
const staticPages = ['/', '/news/', '/guides/', '/reviews/', '/prices/', '/prices/egypt/', '/prices/saudi/', ...guides.map(g => '/guides/' + g.slug + '/'), '/author/' + AUTHOR_SLUG + '/', '/tips/', '/free-tools/', '/free-tools/images-to-pdf/', '/free-tools/merge-pdf/', '/free-tools/split-pdf/', '/free-tools/qr-generator/', '/free-tools/arabic-ocr/', '/about.html', '/contact.html', '/privacy.html', '/terms.html', '/disclaimer.html', '/editorial-policy.html', ...hubCats().map(catBase), ...Array.from({ length: Math.max(0, Math.ceil(articles.length / 40) - 1) }, (_, i) => `/news/page/${i + 2}/`), ...hubCats().flatMap(c => { const n = Math.ceil(articles.filter(a => a.category === c).length / 40); return Array.from({ length: Math.max(0, n - 1) }, (_, i) => `/category/${c}/page/${i + 2}/`); }), ...(() => { try { return JSON.parse(fs.readFileSync('data/phones/pages.json', 'utf8')); } catch { return []; } })(), ...(() => { try { return JSON.parse(fs.readFileSync('data/ai/pages.json', 'utf8')); } catch { return []; } })(), ...(() => { try { return JSON.parse(fs.readFileSync('data/crypto/pages.json', 'utf8')); } catch { return []; } })()];
const today = now.toISOString().slice(0, 10);
write('sitemap-pages.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${staticPages.map(p => `  <url><loc>${BASE}${p}</loc><lastmod>${p === '/' || p === '/news/' ? isoClean(articles[0]?.date || now) : today}</lastmod></url>`).join('\n')}\n</urlset>\n`);
// The sitemap lists every published article that should be indexed: all live articles plus every archived
// page with impressions in the last 28 days (owner rule, 8 Dec 2026).
// A URL is listed only if its page file actually exists in this build, so a deleted or failed page
// never stays in the sitemap and turns into a 404 for Google (audit 11 Dec 2026).
const pageExists = a => { try { return fs.existsSync(path.join(OUT, String(a.path || '').replace(/^\//, ''), 'index.html')); } catch { return false; } };
write('sitemap-articles.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${articles.filter(a => !a.noindex && pageExists(a)).map(a => `  <url><loc>${xml(url(a))}</loc><lastmod>${isoClean(a.modified || a.date)}</lastmod></url>`).join('\n')}\n</urlset>\n`);
const recent = articles.filter(a => pageExists(a) && now - new Date(a.date) < 48 * 36e5).slice(0, 1000);
write('news-sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n${recent.map(a => `  <url>\n    <loc>${xml(url(a))}</loc>\n    <news:news>\n      <news:publication><news:name>${xml(site.site_name)}</news:name><news:language>ar</news:language></news:publication>\n      <news:publication_date>${isoClean(a.date)}</news:publication_date>\n      <news:title>${xml(a.title)}</news:title>\n    </news:news>\n  </url>`).join('\n')}\n</urlset>\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['sitemap-pages.xml', 'sitemap-articles.xml', 'news-sitemap.xml'].map(f => `  <sitemap><loc>${BASE}/${f}</loc><lastmod>${isoClean(now)}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`);
console.log(`sitemaps: ${articles.filter(a => !a.noindex && pageExists(a)).length} indexed articles in sitemap-articles (${articles.filter(a => a.noindex).length} archived pages held out), ${recent.length} in news sitemap`);
syncCssVersion();
// every page carries the AdSense loader in <head> (owner request, 8 Dec 2026)
ensureAdsenseHead('.');
// Adsterra units are injected by the build itself (19 Dec 2026): a generator that rebuilt the pages
// without a separate ads step silently wiped every unit from the site, so the units now come from the
// one place that writes the pages. scripts/ads-inject.mjs is idempotent.
try { execFileSync(process.execPath, ['scripts/ads-inject.mjs'], { stdio: 'inherit' }); }
catch (e) { console.error('ads-inject failed:', String(e.message).slice(0, 200)); }
// «نصائح IT» (20 Dec 2026): /tips/ and the home-page block are written by the build from data/tips.json,
// so a rebuild can never wipe the section or leave a hand-made page behind.
try { execFileSync(process.execPath, ['scripts/tips-library.mjs'], { stdio: 'inherit' }); }
catch (e) { console.error('tips-library failed:', String(e.message).slice(0, 200)); }

// Owner via main, 21 Dec 2026: a patch must never carry an index row without its page. Two merged
// articles were added to index.json, the build then failed on a data shape, and the row sat in the
// index with no page until the consistency guard removed it - which looks exactly like the article
// disappearing. So the build now checks its own output: every published entry must have the page file
// it just rendered, and any entry that does not is dropped from index.json in the same run, before the
// patch is staged. The log line is the evidence.
if (OUT === '.') {
  try {
    const orphans = live.filter(a => a && a.id && a.status === 'published' && a.path && !pageExists(a));
    if (orphans.length) {
      const drop = new Set(orphans.map(a => a.id));
      const kept = live.filter(a => !drop.has(a.id));
      fs.writeFileSync(INDEX, JSON.stringify(kept, null, 2) + '\n');
      console.log(`index guard: dropped ${orphans.length} published entr${orphans.length === 1 ? 'y' : 'ies'} with no page: ${orphans.map(a => a.path).join(', ')}`);
    } else {
      console.log(`index guard: every published entry has its page (${live.filter(a => a.status === 'published').length} checked)`);
    }
  } catch (e) {
    console.error('index guard failed:', String(e.message).slice(0, 200));
  }
}
