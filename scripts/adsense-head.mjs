// AdSense loader for the <head> of content pages.
// The owner wants the official AdSense script present and verified on every page before the account
// is reviewed, so a missing ad code never blocks the application. No ad units are added here and
// auto ads are not enabled: this only loads the library.
// Google Publisher Policies forbid ad code on screens without publisher-content (404, password
// screens, admin tools) and on content Google cannot evaluate (password-protected pages). So pages
// that carry <meta name="robots" content="noindex">, the admin panel, the dashboard and 404.html are
// kept clean, and any loader already injected there is removed on the next run.
// Idempotent: a content page that already references adsbygoogle.js is left alone.
import fs from 'node:fs';
import path from 'node:path';

export const ADSENSE_CLIENT = 'ca-pub-4027440045681924';
// The AdSense loader is injected by js/analytics.js after the page is readable (18 Dec 2026), so this
// stays empty; the constant is kept so the callers do not change.
export const ADSENSE_TAG = '';

const LOADER_RE = /[ \t]*<script[^>]*adsbygoogle\.js[^>]*><\/script>[ \t]*\r?\n?/gi;

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'scripts', 'worker', 'data', 'assets', 'img', 'icons', 'js']);

// Pages that must never carry ad code.
export function adsNotAllowed(rel, html) {
  const p = rel.split(path.sep).join('/');
  if (p === '404.html' || p.endsWith('/404.html')) return true;
  if (p === 'dashboard.html' || p.endsWith('/dashboard.html')) return true;
  if (p === 'admin' || p.startsWith('admin/')) return true;
  const head = html.slice(0, Math.max(0, html.indexOf('</head>') + 7)) || html;
  return /<meta[^>]+name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(head);
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      walk(path.join(dir, e.name), out);
    } else if (e.name.endsWith('.html')) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

export function ensureAdsenseHead(root = '.') {
  let added = 0, already = 0, removed = 0, skipped = 0;
  for (const file of walk(root, [])) {
    let h;
    try { h = fs.readFileSync(file, 'utf8'); } catch { skipped++; continue; }
    const rel = path.relative(root, file) || file;
    if (adsNotAllowed(rel, h)) {
      const clean = h.replace(LOADER_RE, '');
      if (clean !== h) { fs.writeFileSync(file, clean, 'utf8'); removed++; }
      continue;
    }
    if (h.includes('adsbygoogle.js')) { already++; continue; }
    // Nothing to inject while the tag is empty: writing an empty line here churned 600 files on every
    // build and bloated every publish commit (18 Dec 2026).
    if (!ADSENSE_TAG) { skipped++; continue; }
    const i = h.indexOf('</head>');
    if (i < 0) { skipped++; continue; }
    fs.writeFileSync(file, h.slice(0, i) + ADSENSE_TAG + '\n' + h.slice(i), 'utf8');
    added++;
  }
  console.log(`adsense: ${added} pages got the loader, ${already} already had it, ${removed} had it removed (noindex/admin/404), ${skipped} skipped`);
  return { added, already, removed, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) ensureAdsenseHead('.');
