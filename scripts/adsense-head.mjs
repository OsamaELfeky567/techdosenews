// AdSense loader for the <head> of every page.
// The owner wants the official AdSense script present and verified on every page before the account
// is reviewed, so a missing ad code never blocks the application. No ad units are added here and
// auto ads are not enabled: this only loads the library.
// Idempotent: a page that already references adsbygoogle.js is left alone.
import fs from 'node:fs';
import path from 'node:path';

export const ADSENSE_CLIENT = 'ca-pub-4027440045681924';
export const ADSENSE_TAG = `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}" crossorigin="anonymous"></script>`;

const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'scripts', 'worker', 'data', 'assets', 'img', 'icons', 'js']);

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
  let added = 0, already = 0, skipped = 0;
  for (const file of walk(root, [])) {
    let h;
    try { h = fs.readFileSync(file, 'utf8'); } catch { skipped++; continue; }
    if (h.includes('adsbygoogle.js')) { already++; continue; }
    const i = h.indexOf('</head>');
    if (i < 0) { skipped++; continue; }
    fs.writeFileSync(file, h.slice(0, i) + ADSENSE_TAG + '\n' + h.slice(i), 'utf8');
    added++;
  }
  console.log(`adsense: ${added} pages got the loader, ${already} already had it, ${skipped} skipped`);
  return { added, already, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) ensureAdsenseHead('.');
