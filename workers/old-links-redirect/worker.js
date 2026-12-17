// Real 301/410 for the old /article.html?id=... links — NOT DEPLOYED.
//
// Why it exists: td-arabi.com is on GitHub Pages, which answers 200 for every query string and cannot
// send a redirect. The site therefore redirects these old links in the browser (article.html), which
// Google treats as a weak signal: on 17 Dec 2026, 101 old article.html URLs were 81% of the
// "Crawled - currently not indexed" bucket.
//
// The domain's nameservers are already Cloudflare, but the records are DNS-only and the zone lives in
// Osama's own Cloudflare account. The day the proxy (orange cloud) is on for td-arabi.com, this worker
// goes live with ONE route and no other change:
//     route: td-arabi.com/article.html*   ->  worker: td-old-links
// Everything else keeps going to GitHub Pages untouched.
import MAP from './map.json' with { type: 'json' };

const BASE = 'https://td-arabi.com';

export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname !== '/article.html') return fetch(req);   // not ours: pass straight through
    const id = (url.searchParams.get('id') || '').trim();
    if (!id) return Response.redirect(BASE + '/news/', 302);

    const target = MAP.redirect[id];
    if (target) {
      return new Response(null, {
        status: 301,
        headers: { location: BASE + target, 'cache-control': 'public, max-age=86400' },
      });
    }
    if (MAP.gone.includes(id)) {
      // the article was archived or deleted on purpose: tell Google to drop it for good
      return new Response('المقال ده مش متاح', {
        status: 410,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=86400' },
      });
    }
    // unknown id: not a real article, so it is not found - never a 200 loading page
    return new Response('مش موجود', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  },
};
