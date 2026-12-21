// After the commit is pushed: wait until the new page is LIVE, then Telegram (photo + caption), IndexNow.
// Hook for Facebook: see the postFacebook() stub at the bottom (enabled only when secrets exist).
import fs from 'fs';
import crypto from 'crypto';
import { postArticleToX } from './x-post.mjs';
// OneSignal wants the idempotency key to be a UUID: derive a stable one from the article id so a retried
// or re-dispatched run can never send the same article twice.
const idemUUID = (s) => { const h = crypto.createHash('sha1').update(s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const E = process.env;
const r = JSON.parse(fs.readFileSync('.run/result.json', 'utf8'));
if (r.status !== 'published' || !r.published) { console.log('nothing to notify:', r.status); process.exit(0); }
const p = r.published;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1. wait for GitHub Pages (poll every 20 s, up to ~6 min). Page must be 200 and contain its own canonical.
// 18 Dec 2026: td-arabi.com can answer 403 (Cloudflare challenge) to a non-browser client, which used to
// read as "the page never went live" and quietly skipped Telegram, Facebook, X, IndexNow and push. The
// public URL is still checked first; when it refuses, the same built page is read from the repo, whose
// canonical is the public URL - so the check keeps its meaning instead of blocking every post.
const RAW_PAGES = 'https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/';
const rawPathOf = (url) => {
  let q = String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0].split('#')[0].replace(/^\/+/, '');
  if (!q) return 'index.html';
  if (q.endsWith('.html')) return q;
  return q.endsWith('/') ? q + 'index.html' : q + '/index.html';
};
let LAST_STATUS = 'no answer';
// 21 Dec 2026 (owner via main): 45 tries (15 minutes) instead of 18 (6). The wait still returns the moment
// the page answers with its own canonical - it never sits out the full window on a live page.
const LIVE_TRIES = +(E.LIVE_TRIES || 45);
async function waitLive() {
  const tries = LIVE_TRIES;
  for (let i = 0; i < tries; i++) {
    const mark = `rel="canonical" href="${p.url}"`;
    try {
      const res = await fetch(p.url + '?cb=' + Date.now(), { headers: { 'User-Agent': 'td-arabi-notify' } });
      if (res.ok && (await res.text()).includes(mark)) { console.log('live after', i * 20, 's'); return true; }
      LAST_STATUS = res.ok ? 'page 200 without the canonical' : 'page ' + res.status;
      if (!res.ok) console.log('page answered', res.status, '- reading the repo copy');
    } catch (e) { LAST_STATUS = 'fetch failed: ' + String(e.message || e).slice(0, 60); }
    try {
      const raw = await fetch(RAW_PAGES + rawPathOf(p.url) + '?cb=' + Date.now(), { headers: { 'User-Agent': 'td-arabi-notify' } });
      if (raw.ok && (await raw.text()).includes(mark)) { console.log('live (repo copy) after', i * 20, 's'); return true; }
    } catch {}
    await sleep(20000);
  }
  return false;
}
const live = await waitLive();
if (!live) {
  // 21 Dec 2026 (owner via main): say exactly how long it waited and what the page last answered, so a
  // skipped Telegram/X post can be counted later instead of reading as a silent gap.
  console.log('WARNING: page not live after ' + (LIVE_TRIES * 20) + 's (' + LAST_STATUS + '); skipping Telegram, X and IndexNow so no dead link is shared');
}

if (live && process.env.TG_PER_ARTICLE === '1') {
  // Telegram channel post goes through the worker first (it holds the bot token, posts to our channel
  // only, and keeps one post per URL). If the worker cannot reach the page - 18 Dec 2026: td-arabi.com
  // started answering 403 to it - fall back to posting straight from the article data the pipeline
  // already has, which needs no page fetch at all and no Cloudflare change. That path needs
  // TELEGRAM_BOT_TOKEN in the repo secrets; without it the failure is logged, never silent.
  let posted = false;
  try {
    const res = await fetch('https://td-bot.td-arabi.workers.dev/tgpost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: p.url }) });
    const j = await res.json().catch(() => ({}));
    posted = !!j.ok;
    console.log('telegram (worker):', res.status, JSON.stringify(j).slice(0, 200));
  } catch (e) { console.log('telegram worker error', e.message); }

  if (!posted && E.TELEGRAM_BOT_TOKEN && p.title) {
    const chat = E.TELEGRAM_CHANNEL_ID || '@TDArabi_News';
    const text = `<b>${esc(p.title)}</b>\n\n${esc(String(p.telegram_summary || '').slice(0, 220))}\n\n🔗 ${p.url}\n\n📘 فيسبوك: https://www.facebook.com/tdarabi\n🌐 الموقع: https://td-arabi.com`;
    const img = p.image && !/og-image\.png$/.test(p.image) ? p.image : '';
    const send = async (method, payload) => {
      const r = await fetch(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const b = await r.json().catch(() => ({}));
      console.log('telegram (direct ' + method + '):', r.status, b.ok ? 'ok' : JSON.stringify(b).slice(0, 160));
      return !!b.ok;
    };
    try {
      posted = img ? await send('sendPhoto', { chat_id: chat, photo: img, caption: text, parse_mode: 'HTML', disable_notification: true }) : false;
      if (!posted) posted = await send('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_notification: true });
      if (!posted) posted = await send('sendMessage', { chat_id: chat, text: String(text).replace(/<[^>]*>/g, ''), disable_notification: true });
    } catch (e) { console.log('telegram direct error', e.message); }
  } else if (!posted) {
    console.log('telegram: worker could not post and TELEGRAM_BOT_TOKEN is not set - the article reached no channel');
  }
}

if (live) {
  try {
    const res = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: 'td-arabi.com', key: '30b3490761e54946bcce8a978d5d218c', keyLocation: 'https://td-arabi.com/30b3490761e54946bcce8a978d5d218c.txt', urlList: [p.url] }) });
    console.log('indexnow:', res.status);
  } catch (e) { console.log('indexnow error', e.message); }
}


// Self-hosted web push: one notification per article to our own subscribers. The worker dedupes by
// article path and enforces a daily cap, so a re-dispatch can never send the same article twice.
if (live) {
  try {
    const res = await fetch('https://td-bot.td-arabi.workers.dev/pushnotify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: p.url, title: p.title }) });
    console.log('push:', res.status, (await res.text()).slice(0, 200));
  } catch (e) { console.log('push error', e.message); }
}

// Web push (OneSignal): one notification per new article to all subscribers. Needs ONESIGNAL_APP_ID (public id) + ONESIGNAL_API_KEY (secret).
// idempotency_key is the article id, so a retried/re-dispatched run can never send the same article twice.
if (live && E.ONESIGNAL_APP_ID && E.ONESIGNAL_API_KEY) {
  try {
    const firstLine = String(p.telegram_summary || '').split(/\n+/)[0];
    const body = { app_id: E.ONESIGNAL_APP_ID, target_channel: 'push', included_segments: ['Subscribed Users'],
      idempotency_key: idemUUID('td-push-' + p.id),
      headings: { en: p.title, ar: p.title }, contents: { en: firstLine.slice(0, 180), ar: firstLine.slice(0, 180) },
      url: p.url, chrome_web_icon: 'https://td-arabi.com/img/push-icon-256.png', chrome_web_badge: 'https://td-arabi.com/img/push-icon-256.png', ttl: 43200 };
    if (p.image && !/og-image\.png$/.test(p.image)) body.chrome_web_image = p.image;
    const res = await fetch('https://api.onesignal.com/notifications?c=push', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: 'Key ' + E.ONESIGNAL_API_KEY }, body: JSON.stringify(body) });
    console.log('onesignal:', res.status, (await res.text()).slice(0, 160));
  } catch (e) { console.log('onesignal error', e.message); }
} else if (live) console.log('web push skipped (ONESIGNAL secrets not set)');

// Trend desk: one Instagram + Facebook story per trend article. The worker only accepts it in the 13:30-14:00
// Cairo window (it is the 13:30 story) and skips it when another story went out in the last 45 minutes.
if (live && p.trend_desk) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync('.run/story.json', 'utf8')); } catch {}
  if (st && st.ok && st.url) {
    for (let i = 0; i < 12; i++) {
      try { const h = await fetch(st.url + '?cb=' + Date.now(), { method: 'HEAD' }); if (h.ok) break; } catch {}
      await sleep(10000);
    }
    try {
      const res = await fetch('https://td-bot.td-arabi.workers.dev/igstory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: st.url, url: p.url }) });
      console.log('story:', res.status, (await res.text()).slice(0, 240));
    } catch (e) { console.log('story error', e.message); }
  } else console.log('story skipped: no card');
}

// Trend desk limit: Facebook gets at most 2 trend articles per day so the page does not look spammy (site + Telegram get all of them)
let fbAllowed = true;
if (p.trend_desk) { try { const idx = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8')); const d = new Date().toISOString().slice(0, 10); fbAllowed = idx.filter(a => a.trend_desk && (a.date || '').startsWith(d)).length <= 2; } catch {} }
// 2. Facebook page post (one per new article). The page token lives only in the Cloudflare worker; we send just the article URL.
if (live && fbAllowed) {
  try {
    const res = await fetch('https://td-bot.td-arabi.workers.dev/fbpost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: p.url }) });
    console.log('facebook:', res.status, (await res.text()).slice(0, 200));
  } catch (e) { console.log('facebook error', e.message); }
}

// 3. X (@td_arabi): the worker holds the Buffer key and does the posting (POST /xpost),
// one post per article URL. Free plan: 10 posts per channel queue; when the queue is full
// the article is sent immediately instead of being dropped. See worker/worker.js handleXPost.
if (live) {
  const x = await postArticleToX({ url: p.url, id: p.id });
  console.log('x:', JSON.stringify(x).slice(0, 300));
}
