// TD بالعربي Telegram bot - Cloudflare Worker
// News bot: channel news, /start subscribe, broadcast, photos point to the tools bots.
// Env secrets: BOT_TOKEN, BROADCAST_SECRET
// Env vars: CHANNEL (@TDArabi_News), SITE (https://td-arabi.com), WEBHOOK_PATH
// KV binding: SUBS (subscriber ids, post markers)

import { ensureFbVideo } from "./video-guard.js";
import { pace, countToday, cairoMinute, newestAgeMinutes } from "./publish-pace.js";

import { handleFbStory } from "./fbstory.js";
import { carouselGate, carouselTodayFrom, resolvePublish } from "./carousel-logic.js";

const TG = "https://api.telegram.org";
const JOINS_URL = "https://td-joins.td-arabi.workers.dev/h"; // join counter; the secret travels in a header from a Worker secret, never in a public URL

const FOOTER = "\n\n📢 قناة TD بالعربي: https://t.me/TDArabi_News\n🌐 أخبار التقنية: https://td-arabi.com";

const MSG = {
  welcome:
    "أهلاً بيك! 👋\nأنا بوت TD بالعربي — أخبار التقنية بالعربي أول بأول من td-arabi.com.\n\n📢 القناة: https://t.me/TDArabi_News\n🌐 الموقع: https://td-arabi.com\n\nوعندنا كمان أدوات مجانية على تيليجرام:\n\n📄 صور → PDF، دمج PDF، تقسيم PDF، QR كود\n@TDArabi_ImgToPDF_Bot\n\n🔤 نص من صورة (OCR عربي)\n@TDArabi_OCR_Bot\n\nعشان تتابع الأخبار وتستخدم الأدوات، انضم للقناة الأول 👇",
  joinBtn: "📢 انضم للقناة",
  checkBtn: "✅ اشتركت، تحقق",
  notJoined: "لسه مش مشترك في القناة. اشترك وبعدين دوس «✅ اشتركت، تحقق».",
  joined: "تمام! ✅ اشتراكك اتأكد.\nهيوصلك هنا أخبار التقنية بالعربي أول بأول، وأي أداة جديدة أول ما تنزل.",
  photoText: "الصور مش شغلي هنا 🙏\nلو عايز تقرأ نص من صورة:\n@TDArabi_OCR_Bot\nولو عايز تحوّل صور لـ PDF:\n@TDArabi_ImgToPDF_Bot",
  stop: "اتشلت من قائمة المشتركين. ممكن ترجع أي وقت بـ /start.",
};

// ---- Telegram helpers ----
async function tg(env, method, payload, isForm) {
  const res = await fetch(`${TG}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: isForm ? undefined : { "content-type": "application/json" },
    body: isForm ? payload : JSON.stringify(payload),
  });
  return res.json();
}
const sendMsg = (env, chat, text, extra = {}) =>
  tg(env, "sendMessage", { chat_id: chat, text, disable_web_page_preview: true, ...extra });

// Telegram rejects the whole message when HTML does not parse, so a caption is only ever built
// from whole lines (never sliced inside a tag or an entity), and anything that still fails is resent as plain text.
const plainOf = (t) => String(t).replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const capText = (head, lines, tail, limit) => {
  const full = (ls) => head + "\n\n" + ls.join("\n") + "\n\n" + tail;
  const out = [];
  for (const line of lines) { if (full([...out, line]).length > limit) break; out.push(line); }
  return full(out);
};

async function isMember(env, userId) {
  try {
    const r = await tg(env, "getChatMember", { chat_id: env.CHANNEL, user_id: userId });
    const s = r?.result?.status;
    return s === "member" || s === "administrator" || s === "creator";
  } catch {
    return false;
  }
}

// ---- KV: subscribers + daily quota ----
async function addSub(env, id) {
  const key = `sub:${id}`;
  if (!(await stGet(env, key))) await kvPut(env, key, String(Date.now()));
}
async function removeSub(env, id) { await stDel(env, `sub:${id}`); }

async function listSubs(env) {
  const out = [];
  let cursor;
  do {
    const r = await env.SUBS.list({ prefix: "sub:", cursor });
    out.push(...r.keys.map((k) => k.name.slice(4)));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out;
}

// ---- Gate ----
async function sendGate(env, chat) {
  await sendMsg(env, chat, MSG.welcome, {
    reply_markup: {
      inline_keyboard: [
        [{ text: MSG.joinBtn, url: `https://t.me/${env.CHANNEL.replace("@", "")}` }],
        [{ text: MSG.checkBtn, callback_data: "check_sub" }],
      ],
    },
  });
}

async function handlePhoto(env, msg) {
  const chat = msg.chat.id;
  await addSub(env, msg.from.id);
  if (!(await isMember(env, msg.from.id))) return sendGate(env, chat);
  return sendMsg(env, chat, MSG.photoText + FOOTER);
}

// ---- Broadcast (pipeline -> channel + subscribers) ----
async function handleBroadcast(env, req) {
  const body = await req.json().catch(() => ({}));
  const text = (body.text || "") + FOOTER;
  const targets = new Set([env.CHANNEL, ...(await listSubs(env))]);
  let sent = 0, failed = 0;
  for (const t of targets) {
    const r = await sendMsg(env, t, text);
    r?.ok ? sent++ : failed++;
    await new Promise((r2) => setTimeout(r2, 60));
  }
  return json({ ok: true, sent, failed, total: targets.size });
}

// ---- Facebook page auto-post (called by the site pipeline with just an article URL) ----
// Safety: only URLs under SITE/news/ that return 200 are posted; each URL is posted once (KV dedupe).
const metaOf = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, "i")) ||
            html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, "i"));
  return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'") : "";
};
// ---- X (@td_arabi) auto-post through Buffer (called by the site pipeline with just an article URL) ----
// Buffer's free plan holds 10 posts per channel queue. When the queue is full the article still goes
// out, sent immediately (shareNow) instead of being queued, so a busy day never drops the X post.
// Each URL posts once: a KV marker plus Buffer's own posts list both guard against a double post.
const X_URL_WEIGHT = 23, X_MAX = 275;   // X counts every link as 23 characters
// 18 Dec 2026 (main): X counts original content for reach, and a post that just repeats the article's
// own description reads as aggregated. Every post now opens with two sentences of our own editorial
// reading - the analysis box the site already publishes under "قراءة تحريرية من TD بالعربي" - and then
// the link. If a page has no analysis box, it falls back to the old title+description post.
const plainHtml = (t) => String(t || "")
  .replace(/<[^>]*>/g, " ")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();
function analysisOf(html) {
  const m = String(html || "").match(/<div class="td-analysis">[\s\S]*?<p>([\s\S]*?)<\/p>/);
  return m ? plainHtml(m[1]) : "";
}
function xText(title, desc, link, opinion) {
  const room = X_MAX - X_URL_WEIGHT - 2;
  // Owner via main, 21 Dec 2026: no promotional opening line. The first line of the post IS the news - a
  // short verb and the story's name, which is what the headline already is - then one reason to open it,
  // then the full link. Built from this article only; no analysis block, no other source.
  const t = String(title || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const d = String(desc || "").replace(/\s+/g, " ").trim();
  const GENERIC = /تعرف على سعر ومواصفات|تعرف على أسعار ومواصفات|أسعار مرصودة، من غير ترجيح/;
  let first = "";
  if (d && !GENERIC.test(d)) {
    const m = d.match(/^.*?[.!؟…](\s|$)/);
    first = (m ? m[0] : d).trim();
  }
  let body = first && first !== t ? t + "\n\n" + first : t;
  if (body.length > room) {
    if (first) body = t;
    if (body.length > room) body = t.slice(0, Math.max(0, room - 1)).trim() + "…";
  }
  return body + "\n\n" + link;
}

// ---- reading our own pages ----
// 18 Dec 2026: td-arabi.com started answering 403 (cf-mitigated: challenge) to the worker's requests,
// which silently broke every per-article post (Telegram, Facebook, X all read the page's og tags). The
// public URL is still tried first; when it refuses, the same built page is read from the repo, which is
// the identical HTML. Links sent to people are always the public td-arabi.com URL.
const RAW_PAGES = "https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/";
function rawPathOf(env, link) {
  let p = String(link || "");
  if (p.startsWith(env.SITE)) p = p.slice(env.SITE.length);
  p = p.split("?")[0].split("#")[0].replace(/^\/+/, "");
  if (!p) return "index.html";
  if (p.endsWith(".html")) return p;
  return p.endsWith("/") ? p + "index.html" : p + "/index.html";
}
async function pageHtml(env, link, ua) {
  try {
    const r = await fetch(link, { headers: { "user-agent": ua || "td-arabi-bot" } });
    if (r.ok) return { ok: true, html: await r.text(), via: "site" };
    console.error("page fetch refused", r.status, "-> reading the repo copy");
  } catch (e) { console.error("page fetch failed:", e.message); }
  try {
    const r2 = await fetch(RAW_PAGES + rawPathOf(env, link), { headers: { "user-agent": "td-arabi-bot" } });
    if (!r2.ok) return { ok: false, status: r2.status, via: "repo" };
    return { ok: true, html: await r2.text(), via: "repo" };
  } catch (e) { return { ok: false, error: e.message, via: "repo" }; }
}

// A link is only posted once the PUBLIC page answers (owner via main, 20 Dec 2026). The repo copy
// exists the instant the commit lands, but GitHub Pages serves it 30-90 seconds later, so a poster
// that trusted the repo copy put a link in front of people while it still answered 404 - which reads
// as a dead article. 404/410 defers the post; anything else (200, or the 403 challenge, which still
// proves a page is there) lets it go.
async function publicLive(env, link, ua, tries) {
  const clean = String(link || "").split("?")[0].split("#")[0];
  const n = Math.max(1, Math.min(3, +tries || 3));
  let last = 0;
  for (let i = 0; i < n; i++) {
    try {
      const r = await fetch(clean, { method: "HEAD", headers: { "user-agent": ua || "td-arabi-bot" }, redirect: "follow" });
      last = r.status;
      if (r.status !== 404 && r.status !== 410) return { live: true, status: r.status };
    } catch (e) { last = 0; }
    if (i < n - 1) await new Promise((res) => setTimeout(res, 20000));
  }
  return { live: false, status: last };
}
// A recorded post is dead only when the public page answers 404 AND the repo copy is gone too: one
// without the other is a deploy lag, and deleting a post over that is worse than leaving it (owner via
// main, 20 Dec 2026).
async function repoHasPage(env, link) {
  try {
    const r = await fetch(RAW_PAGES + rawPathOf(env, link), { method: "HEAD", headers: { "user-agent": "td-bot" } });
    return r.ok;
  } catch (e) { return true; } // cannot tell -> treat as alive, never delete on a guess
}
// Owner via main, 21 Dec 2026: a live post was deleted three times today because this answered "dead" for an
// article that was simply not deployed yet, or whose check timed out. Every answer now carries the HTTP code and
// the URL it actually landed on, and only a real 404/410 on our own domain counts - a 5xx, a timeout, a
// rate limit or a redirect is "not sure", never "dead".
async function linkIsDead(env, link) {
  const clean = String(link || "").split("?")[0].split("#")[0];
  const out = { dead: false, unsure: true, code: 0, final_url: clean, why: "" };
  const own = clean.startsWith(env.SITE + "/");
  if (!own) { out.why = "not our domain"; return out; }
  let st = 0, finalUrl = clean;
  try {
    const h = await fetch(clean, { method: "GET", headers: { "user-agent": "td-bot" }, redirect: "follow" });
    st = h.status; finalUrl = h.url || clean;
  } catch (e) {
    out.code = 0; out.why = "fetch failed: " + String(e.message || e).slice(0, 80);
    return out;
  }
  out.code = st; out.final_url = finalUrl;
  if (st === 404 || st === 410) {
    if (String(finalUrl).split("?")[0].replace(/\/+$/, "") !== clean.replace(/\/+$/, "")) { out.why = "redirected before answering"; return out; }
    if (await repoHasPage(env, clean)) { out.why = "the page is still in the repo"; return out; }
    out.dead = true; out.unsure = false; out.why = "404/410 and gone from the repo";
    return out;
  }
  if (st >= 500 || st === 429 || st === 0) { out.why = "server error or rate limit"; return out; }
  if (st >= 300 && st < 400) { out.why = "redirect"; return out; }
  out.unsure = false; out.why = "answers " + st;
  return out;
}
const pathOfLink = (env, link) => String(link || "").replace(env.SITE, "").split("?")[0].split("#")[0];
async function liveArticlePaths(env) {
  const read = async (u) => {
    const r = await fetch(u, { headers: { "user-agent": "td-bot" } });
    if (!r.ok) return null;
    const a = await r.json().catch(() => null);
    if (!Array.isArray(a)) return null;
    return new Set(a.map((x) => String((x && x.path) || "")).filter(Boolean).map((p) => p.endsWith("/") ? p : p + "/"));
  };
  let set = null;
  try { set = await read(`${env.SITE}/data/articles/index.json?c=${Date.now()}`); } catch (e) { set = null; }
  if (!set) { try { set = await read(RAW_PAGES + "data/articles/index.json"); } catch (e) { set = null; } }
  return set;
}

const xLit = s => String(s).replace(/[^A-Za-z0-9_-]/g, "");
async function bufferGql(env, query) {
  const r = await fetch("https://api.buffer.com", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_API_KEY }, body: JSON.stringify({ query }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.errors && j.errors.length)) throw new Error((j.errors || []).map(e => e.message).join("; ") || ("HTTP " + r.status));
  return j.data;
}
async function handleXPost(env, req) {
  if (!env.BUFFER_API_KEY) return json({ ok: false, error: "x not configured" }, 503);
  const body = await req.json().catch(() => ({}));
  const link = String(body.url || "");
  if (!link.startsWith(env.SITE + "/") || link.length > 300) return json({ ok: false, error: "bad url" }, 400);
  const marker = "xpost:" + link;
  if (await stGet(env, marker)) return json({ ok: true, skipped: "already posted" });
  const pub = await publicLive(env, link, "td-arabi-x-poster");
  if (!pub.live) { const q = await queueDeferred(env, "x", link); return json({ ok: false, error: "page not live yet", status: pub.status || null, retry: true, queued: q }, 409); }
  const page = await pageHtml(env, link, "td-arabi-x-poster");
  if (!page.ok) return json({ ok: false, error: "page not live", status: page.status || null, via: page.via }, 404);
  const html = page.html;
  const title = metaOf(html, "td:social_title") || metaOf(html, "og:title");
  if (!title) return json({ ok: false, error: "no title" }, 422);
  // X traffic is measured separately from the site's other social traffic (owner, 11 Dec 2026)
  const utm = link + (link.includes("?") ? "&" : "?") + "utm_source=x&utm_medium=social";
  const text = xText(title, metaOf(html, "og:description"), utm, analysisOf(html));
  if (body.dry_run === true) return json({ ok: true, dry_run: true, text });
  try {
    const d = await bufferGql(env, `query { account { organizations { id name } } }`);
    const org = (d && d.account && d.account.organizations || [])[0];
    if (!org) throw new Error("no Buffer organization");
    const c = await bufferGql(env, `query { channels(input: { organizationId: "${xLit(org.id)}" }) { id name displayName service isQueuePaused } }`);
    const list = (c && c.channels) || [];
    const ch = list.find(x => /^(twitter|x)$/i.test(String(x.service || ""))) || list.find(x => /x\.com|twitter/i.test(String(x.name || "") + " " + String(x.displayName || "")));
    if (!ch) throw new Error("no X channel in Buffer (" + list.map(x => x.service + ":" + x.name).join(", ") + ")");
    let atLimit = false, scheduled = null;
    try {
      const lim = await bufferGql(env, `query { dailyPostingLimits(input: { channelIds: ["${xLit(ch.id)}"] }) { channelId isAtLimit scheduled } }`);
      const row = ((lim && lim.dailyPostingLimits) || []).find(r => r.channelId === ch.id);
      if (row) { atLimit = !!row.isAtLimit; scheduled = row.scheduled; }
    } catch (e) { /* the limits query is a nicety, never a blocker */ }
    // News goes out now, not at Buffer's next free slot: the channel's default queue only has four
    // slots a day (06:00/09:40/12:41/22:08), so a 13:17 article would sit until 22:08. The one
    // exception is a burst: if another X post went out in the last 45 minutes, this one is queued
    // instead so the timeline does not look automated. A full queue also forces the immediate send.
    const lastAt = +(await stGet(env, "xlast") || 0);
    const burst = Date.now() - lastAt < 45 * 60 * 1000;
    const mode = body.mode === "shareNow" || body.mode === "addToQueue" ? body.mode
      : (burst && !atLimit ? "addToQueue" : "shareNow");
    const m = await bufferGql(env, `mutation { createPost(input: { channelId: "${xLit(ch.id)}", text: ${JSON.stringify(text)}, schedulingType: automatic, mode: ${mode} }) { ... on PostActionSuccess { post { id status dueAt } } ... on MutationError { message } } }`);
    const res = m && m.createPost;
    if (res && res.message) return json({ ok: false, error: "buffer rejected", detail: res.message }, 502);
    const post = (res && res.post) || {};
    await kvPut(env, marker, String(post.id || "1"), { expirationTtl: 60 * 60 * 24 * 120 });
    await kvPut(env, "xlast", String(Date.now()), { expirationTtl: 86400 });
    return json({ ok: true, post_id: post.id || null, status: post.status || null, due_at: post.dueAt || null, mode, queue_scheduled: scheduled, text });
  } catch (e) {
    return json({ ok: false, error: "buffer error", detail: String((e && e.message) || e) }, 502);
  }
}
// A post with no article link: plain text, or an image with a caption (owner via main, 20 Dec 2026).
// The 27 Nov plan asked for link-free posts and this worker only ever published article links, so the
// Facebook agent had no way to run one. Same pacing as an article post, and the same words are never
// posted twice.
async function handleFbText(env, { text, imageUrl, force }) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  if (!text && !imageUrl) return json({ ok: false, error: "message or image_url required" }, 400);
  if (text.length > 5000) return json({ ok: false, error: "message too long", max: 5000 }, 400);
  if (imageUrl && !/^https:\/\//.test(imageUrl)) return json({ ok: false, error: "image_url must be https" }, 400);
  const dayKey = "fbday:" + new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const dayCount = +(await stGet(env, dayKey) || 0), lastAt = +(await stGet(env, "fblast") || 0);
  const gapMs = +(await stGet(env, "fb:gapmin") || 10) * 60e3;
  if (!force && (dayCount >= 6 || Date.now() - lastAt < gapMs)) {
    return json({ ok: true, skipped: "paced", day_count: dayCount, gap_min: Math.round((Date.now() - lastAt) / 60e3) });
  }
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text + "|" + imageUrl));
  const sig = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const key = "fbtext:" + sig;
  const seen = await stGet(env, key);
  if (seen && !force) return json({ ok: true, skipped: "already posted", post_id: seen });
  const type = imageUrl ? "photo-text" : "text";
  let postId = null;
  if (imageUrl) {
    const f = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/photos`, { url: imageUrl, message: text, access_token: env.FB_PAGE_TOKEN });
    if (!f.id) return json({ ok: false, error: "graph error", detail: String(f.error?.message || "photo").slice(0, 160) }, 502);
    postId = f.post_id || f.id;
  } else {
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/feed`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: text, access_token: env.FB_PAGE_TOKEN }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) return json({ ok: false, error: "graph error", detail: String(j.error?.message || r.status).slice(0, 160) }, 502);
    postId = j.id;
  }
  await kvPut(env, key, postId, { expirationTtl: 60 * 60 * 24 * 90 });
  await kvPut(env, dayKey, String(dayCount + 1), { expirationTtl: 172800 });
  await kvPut(env, "fblast", String(Date.now()), { expirationTtl: 172800 });
  try {
    const k = "fbtest-log";
    const a = JSON.parse((await stGet(env, k)) || "[]");
    a.push({ type, post_id: postId, url: "", caption: text.slice(0, 200), day: dayKey.slice(6), at: new Date().toISOString() });
    await kvPut(env, k, JSON.stringify(a.slice(-60)), { expirationTtl: 60 * 60 * 24 * 60 });
  } catch (e) {}
  return json({ ok: true, post_id: postId, type });
}

// ---- caption voice (Facebook agent via main, 21 Dec 2026) -------------------------------------------
// Twelve link posts in 24 hours, all built as "title + site + saving line", got zero reactions from people:
// one repeated shape reads as a template. New order on every channel: an action first, the news itself,
// then ONE reason to open it. The action rotates by a hash of the slug so consecutive posts do not match,
// and the reason comes from the article's own data rather than a fixed sentence.
function captionReason({ saves, category, egypt } = {}) {
  const s = String(saves || "").trim();
  if (s) return s;                                  // the article's own saving line when it has one
  if (category === "phones") return egypt ? "أقل سعر مرصود في مصر والمواصفات الرسمية" : "المواصفات الرسمية والسعر المتوقع";
  return "التفاصيل الكاملة في صفحة واحدة";
}
function captionLines({ title, reason }) {
  // Owner via main, 21 and 22 Dec 2026: the first line of every post is the news itself. The rotating
  // promotional opener is gone for good - no action line, no format name, nothing above the headline.
  return [title, reason].filter((x) => x && String(x).trim()).join("\n\n");
}
// Owner via main, 22 Dec 2026: carousel captions are generated upstream and used to open with a format
// name ("أهم أخبار التقنية اليوم — <date>:"). The first line of a post is the news, so the top story
// headline takes that line and the list follows.
function newsFirstCaption(caption, stories) {
  const text = String(caption || "");
  const top = (stories && stories[0] && stories[0].title) || "";
  if (!top) return text;
  const lines = text.split("\n");
  if (/^\s*أهم\s+أخبار\s+التقنية/.test(lines[0] || "")) { lines[0] = top; return lines.join("\n"); }
  return text;
}

// Is this link already on the page? Reads the newest posts and looks for the article URL (the utm query is
// stripped on both sides). Used before posting, because the KV ledger can lose a row when the write fails.
async function fbPageHasLink(env, link) {
  try {
    const base = String(link).split("?")[0].replace(/\/+$/, "");
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/posts?fields=message,permalink_url&limit=30&access_token=${env.FB_PAGE_TOKEN}`);
    const j = await r.json().catch(() => ({}));
    for (const p of (j.data || [])) {
      const m = String(p.message || "");
      if (m.includes(base)) return p.id || "found";
    }
  } catch (e) { console.log("fb page check failed:", e && e.message); }
  return null;
}
async function handleFbPost(env, req) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const body = await req.json().catch(() => ({}));
  // Owner via main, 21 Dec 2026: a re-post has to be possible after a bad deletion, and a link post is not only
  // for /news/ - a price or compare page can be posted too. force=1 re-posts a link that is already recorded.
  const link = String(body.url || body.link || "");
  const forceEarly = String(body.force || "") === "1";
  if (!link) {
    return handleFbText(env, {
      text: String(body.message || body.text || "").trim(),
      imageUrl: String(body.image_url || body.image || "").trim(),
      force: String(body.force || "") === "1",
    });
  }
  if (!link.startsWith(env.SITE + "/news/") || link.length > 300) return json({ ok: false, error: "bad url" }, 400);
  // Facebook campaign tags (owner, 10 Dec 2026) so page traffic is measurable in GA4. The post id only
  // exists after publishing, so utm_content carries the article slug instead: one value per post.
  const tracked = (() => {
    try {
      const u = new URL(link);
      u.searchParams.set("utm_source", "facebook");
      u.searchParams.set("utm_medium", "social");
      u.searchParams.set("utm_campaign", "page");
      const slug = u.pathname.replace(/\/+$/, "").split("/").filter(Boolean).pop() || "";
      if (slug) u.searchParams.set("utm_content", slug);
      return u.toString();
    } catch (e) { return link; }
  })();
  const key = "fbpost:" + link;
  if (!forceEarly && await stGet(env, key)) return json({ ok: true, skipped: "already posted" });
  // 21 Dec 2026 (owner via main): the ledger write can fail while the post itself went out - that is exactly
  // what the KV write limit did. A missing row must never become a second post, so ask the page first. A
  // genuine re-post after a deletion still works: the link is not on the page, so the check passes through.
  if (!forceEarly) {
    const onPage = await fbPageHasLink(env, link);
    if (onPage) {
      await kvPut(env, key, "on-page:" + String(onPage).slice(0, 40), { expirationTtl: 60 * 60 * 24 * 90 }, "high");
      return json({ ok: true, skipped: "already on the page", post_id: onPage });
    }
  }
  // pacing: a new page with few followers looks spammy if it posts every hour. Max 4 posts per day (Cairo), at least 4h apart.
  const dayKey = "fbday:" + new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const dayCount = +(await stGet(env, dayKey) || 0), lastAt = +(await stGet(env, "fblast") || 0);
  // Owner via main, 18 Dec 2026: every article gets its post. The old 2.5-hour gap silently dropped two
  // articles in one day (A37 at 06:35 and the Windows 11 bug at 11:47) and nothing recorded it. The gap
  // is now 10 minutes, and a skip is always written to the log as a miss instead of vanishing.
  const FB_GAP_MS = +(await stGet(env, "fb:gapmin") || 10) * 60e3;
  const force = String(body.force || "") === "1";
  // A/B test from 29 Nov (approved by the owner): 3 article posts a day, one of them a photo post with the link in the first comment, two plain link posts. 7 days. Raised to 5 article posts a day on 16 Dec 2026 (owner decision: the test ran 17 days without review and 3 posts left half the articles with no reach); the 2.5h gap and the 6-post daily cap stay.
  const tKey = "fbt:" + dayKey.slice(6), tCount = +(await stGet(env, tKey) || 0);
  // The miss line was written through logT before logT was declared: the const sat below this branch,
  // so every paced skip threw a ReferenceError into an empty catch and no missed row was ever recorded
  // (found in the publish logs of 20 Dec 2026, where the worker answered "daily cap" twice and /fbtest
  // showed nothing). Declared here, above the branch that writes it.
  // 21 Dec 2026 (owner via main): this ledger is the only audit trail of what reached the page, so it is
  // written at high priority - a budget skip here made /fbtest look like two articles were never posted
  // when they had been, and the coverage check then posted them a second time.
  const logT = async (entry) => { const k = "fbtest-log"; const a = JSON.parse((await stGet(env, k)) || "[]"); a.push({ ...entry, day: dayKey.slice(6), at: new Date().toISOString() }); await kvPut(env, k, JSON.stringify(a.slice(-60)), { expirationTtl: 60 * 60 * 24 * 60 }, "high"); };
  if (!force && (dayCount >= 6 || tCount >= 5 || Date.now() - lastAt < FB_GAP_MS)) {
    const miss = { type: "missed", reason: dayCount >= 6 || tCount >= 5 ? "daily cap" : "gap", gap_min: Math.round((Date.now() - lastAt) / 60e3), day_count: dayCount, test_count: tCount, url: tracked, at: new Date().toISOString() };
    try { await logT(miss); } catch (e) {}
    // 22 Dec 2026: a post skipped only because it landed too close to the previous one was lost - the
    // pipeline posts at publish time and never comes back. It goes on the retry queue instead, where the
    // cron tries it again every 14 minutes until the gap allows it.
    if (miss.reason === "gap") { try { await queueDeferred(env, "fb", link); } catch (e) {} }
    return json({ ok: true, skipped: "paced", queued: miss.reason === "gap", ...miss });
  }
  const pub = await publicLive(env, link, "td-arabi-fb-poster");
  if (!pub.live) { const q = await queueDeferred(env, "fb", link); return json({ ok: false, error: "page not live yet", status: pub.status || null, retry: true, queued: q }, 409); }
  const page = await pageHtml(env, link, "td-arabi-fb-poster");
  if (!page.ok) return json({ ok: false, error: "page not live", status: page.status || null, via: page.via }, 404);
  const html = page.html;
  const title = metaOf(html, "og:title"), desc = metaOf(html, "og:description"), img = metaOf(html, "og:image");
  // Known name first + the saving line before the link (owner, 7 Dec 2026).
  let sTitle = metaOf(html, "td:social_title") || title;
  // Owner via main, 21 Dec 2026: the first line of every post is the news. When the page gives no title (an
  // older page, or a fetch that came back without meta), take the headline from the article index by path
  // instead of shipping a caption that starts with the reason line.
  if (!String(sTitle || "").trim()) {
    try {
      const idx = await (await fetch(RAWREPO + "data/articles/index.json?t=" + Date.now(), { headers: { "user-agent": "td-bot" } })).json();
      const want = String(link).replace(env.SITE, "").replace(/\/+$/, "") + "/";
      const a = (Array.isArray(idx) ? idx : []).find((x) => String((x && x.path) || "").replace(/\/+$/, "") + "/" === want);
      if (a && a.title) sTitle = String(a.title).slice(0, 200);
    } catch (e) {}
  }
  const saves = metaOf(html, "td:saves");
  const dIdx = Math.max(0, Math.round((Date.parse(dayKey.slice(6)) - Date.parse("2026-11-29")) / 86400e3));
  const photoSlot = [0, 1, 2, 0, 1, 2, 0][dIdx % 7];
  const WM = /gsmarena|wccftech|sammobile|phonearena|gettyimages|shutterstock|alamy|youtube|ytimg|twitter|twimg|fbcdn|instagram/i; // hosts whose images usually carry another site/app logo or watermark
  const wantPhoto = tCount === photoSlot && !!img && /og-v3\.jpg$/.test(img); // only our own branded card is posted as a photo
  // 21 Dec 2026: none of these four ledger writes may throw after the post already exists. The KV daily
  // write limit ran out at 16:40 and a 500 on a post that had gone out invites a retry that posts it twice.
  const done = async (id) => {
    const put = async (k, v, ttl) => { await kvPut(env, k, v, { expirationTtl: ttl }, "high"); };
    await put(key, id, 60 * 60 * 24 * 90);
    await put(dayKey, String(dayCount + 1), 172800);
    await put(tKey, String(tCount + 1), 172800);
    await put("fblast", String(Date.now()), 172800);
  };
  // Owner via main, 22 Dec 2026: a post whose headline could not be read is not posted at all. A caption
  // that opens with a filler line ("التفاصيل الكاملة في صفحة واحدة") reads as an ad, and one went out
  // on 21 Dec that was only that line.
  if (!String(sTitle || "").trim()) return json({ ok: false, error: "no headline in the page" }, 422);
  if (wantPhoto) {
    // Owner via main, 18 Dec 2026: no og:description in the caption - it is the same template on every
    // price article, so every such post read alike. Title + site line + the saving line only.
    const message = captionLines({ title: sTitle, reason: captionReason({ saves, category: metaOf(html, "td:category"), egypt: /مصر/.test(String(desc || "")) }) });
    const f = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/photos`, { url: img, message, access_token: env.FB_PAGE_TOKEN });
    if (f.id) {
      const postId = f.post_id || f.id;
      const c = await postJson(`https://graph.facebook.com/v21.0/${postId}/comments`, { message: "الخبر كامل: " + tracked, access_token: env.FB_PAGE_TOKEN });
      await done(postId);
      await logT({ type: "photo", post_id: postId, comment_id: c.id || null, comment_error: c.error?.message || null, url: tracked, caption: message.slice(0, 200) });
      return json({ ok: true, post_id: postId, type: "photo", comment_id: c.id || null, comment_error: c.error?.message || null });
    }
    // photo failed (image not fetchable): fall through to a normal link post, the slot is not counted as photo
  }
  // keep the message short and link-free (Facebook limits reach of posts with extra external links)
  const message = captionLines({ title: sTitle, reason: captionReason({ saves, category: metaOf(html, "td:category"), egypt: /مصر/.test(String(desc || "")) }) });
  // 21 Dec 2026 (owner via main): three-day test on link posts. 65 posts, zero reader replies, and the link
  // buried in the first comment - so half the posts from today carry the link in the body and half keep the
  // comment, alternating across the day. The variant is written on every log row so the result can be split
  // by visitors (StatCounter) and by comments_from_others. The 12 Dec "link in the first comment" rule is
  // suspended for the test and comes back if the body link loses.
  const abKey = "fbab:" + dayKey.slice(6);
  const abN = Number((await stGet(env, abKey)) || 0);
  const variant = abN % 2 === 0 ? "link_in_body" : "link_in_comment";
  const bodyMessage = variant === "link_in_body" ? [message, tracked].filter(Boolean).join("\n\n") : message;
  const r = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/feed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: bodyMessage, access_token: env.FB_PAGE_TOKEN }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) return json({ ok: false, error: "graph error", detail: j.error?.message || r.status }, 502);
  await kvPut(env, abKey, String(abN + 1), { expirationTtl: 60 * 60 * 24 * 30 });
  let c = null;
  if (variant === "link_in_comment") c = await postJson(`https://graph.facebook.com/v21.0/${j.id}/comments`, { message: "الخبر كامل: " + tracked, access_token: env.FB_PAGE_TOKEN }).catch((e) => ({ error: { message: e.message } }));
  await done(j.id);
  await logT({ type: variant === "link_in_body" ? "link-body" : "link-comment", post_id: j.id, comment_id: (c && c.id) || null, comment_error: (c && c.error && c.error.message) || null, url: tracked, variant, caption: bodyMessage.slice(0, 200) });
  return json({ ok: true, post_id: j.id, type: variant === "link_in_body" ? "link-body" : "link-comment", variant, comment_id: (c && c.id) || null, comment_error: (c && c.error && c.error.message) || null });
}

// ---- Our own visitor counter (owner via main, 21 Dec 2026) -------------------------------------------
// StatCounter's 30-day trial ends on 24 Dec and its Basic plan keeps only 14 days of history, and the
// Cloudflare Web Analytics API needs an account token we do not have. This counter is the parallel number:
// one POST per page view from the site, bot user-agents dropped, one KV key per Cairo day. It never stores
// an IP or a user id - only a daily page-view total and the path counts, which is all a daily visitor number
// needs.
const BOT_UA = /bot|crawler|spider|crawling|slurp|headless|phantom|puppeteer|playwright|lighthouse|pingdom|uptime|monitor|curl|wget|python-requests|axios|node-fetch|go-http-client|java\/|okhttp|facebookexternalhit|whatsapp|telegrambot|preview|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|yandex|bingpreview|applebot|google-inspectiontool|chrome-lighthouse/i;
async function handleHit(env, req, url) {
  const ua = String(req.headers.get("user-agent") || "");
  if (!ua || BOT_UA.test(ua)) return json({ ok: true, skipped: "bot" });
  const path = String(url.searchParams.get("p") || "/").slice(0, 120);
  const day = cairoNow().date;
  const k = "hits:" + day;
  const cur = JSON.parse((await stGet(env, k)) || '{"pv":0,"paths":{}}');
  cur.pv = (cur.pv || 0) + 1;
  cur.paths = cur.paths || {};
  cur.paths[path] = (cur.paths[path] || 0) + 1;
  await kvPut(env, k, JSON.stringify(cur), { expirationTtl: 60 * 60 * 24 * 400 });
  return json({ ok: true });
}
async function hitsReport(env, url) {
  const days = Math.max(1, Math.min(30, +(url.searchParams.get("days") || 7)));
  const out = [];
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(now.getTime() - i * 86400e3);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);
    const rec = JSON.parse((await stGet(env, "hits:" + day)) || "null");
    out.push({ date: day, pv: rec ? rec.pv : 0, top: rec ? Object.entries(rec.paths || {}).sort((a, b) => b[1] - a[1]).slice(0, 5) : [] });
  }
  return json({ ok: true, source: "own counter (bot-filtered, no cookies)", days: out });
}

// ---- Web push, self-hosted (owner 12 Dec 2026) -------------------------------------------------------
// No third party and nothing for the owner to sign up for. The page registers /push-sw.js on load and asks
// for permission immediately; the browser hands back a subscription that is stored in KV. When an article
// publishes, the worker signs a VAPID JWT with the P-256 key in the PUSH_PRIVATE secret and sends a
// payload-less push to every subscription; the service worker wakes, fetches /push/latest and shows the
// notification. Payload-less push avoids aes128gcm encryption entirely and works in every modern browser.
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDec = (str) => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - str.length % 4) % 4)), (c) => c.charCodeAt(0));
async function vapidJwt(env, audience) {
  const pub = String(env.PUSH_PUBLIC || '');
  const privRaw = b64uDec(String(env.PUSH_PRIVATE || ''));
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: b64u(privRaw),
    x: b64u(b64uDec(pub).slice(1, 33)), y: b64u(b64uDec(pub).slice(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64u(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64u(new TextEncoder().encode(JSON.stringify({
    aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:push@td-arabi.com',
  })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(header + '.' + payload));
  return header + '.' + payload + '.' + b64u(sig);
}
async function handlePushSubscribe(env, req) {
  const body = await req.json().catch(() => ({}));
  const sub = body.subscription || body;
  if (!sub || !sub.endpoint || !sub.keys) return jsonCors(req, { ok: false, error: 'bad subscription' }, 400);
  const id = 'push:' + (await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint))).byteLength + ':' +
    b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint))).slice(0, 32);
  await kvPut(env, id, JSON.stringify({ endpoint: sub.endpoint, keys: sub.keys, at: new Date().toISOString(), ua: String(req.headers.get('user-agent') || '').slice(0, 120) }), { expirationTtl: 60 * 60 * 24 * 400 });
  const n = +(await stGet(env, 'push:count') || 0);
  await kvPut(env, 'push:count', String(n + 1));
  return jsonCors(req, { ok: true, id });
}
// Why a device did not get a push, in words the daily report can print (owner via main, 18 Dec 2026).
// A push service that answers 5xx or a fetch that never completes is the device/network side, not a
// dead subscription: say that plainly instead of "failed".
function pushFailReason(f) {
  const st = Number(f.status || 0);
  if (!st && f.error) {
    // A record with no usable endpoint is not a device that went offline. Say what it is, so a real
    // network failure is never hidden behind a data problem (owner via main, 20 Dec 2026).
    if (/Invalid URL/i.test(String(f.error))) return 'اشتراك تالف (بدون عنوان إرسال)';
    return 'الجهاز مش متصل أو الشبكة قطعت (' + String(f.error).slice(0, 40) + ')';
  }
  if (st === 404 || st === 410) return 'اشتراك منتهي';
  if (st === 401 || st === 403) {
    const d = Number(f.rejected_days || 0);
    if (f.pruned) return 'مفتاح مرفوض من ' + d + ' يوم فاتشال';
    return 'مفتاح الإرسال مرفوض' + (d > 0 ? ' من ' + d + ' يوم' : ' (أول مرة)') + ' — بيتشال بعد ٧ أيام';
  }
  if (st === 413) return 'حجم الرسالة كبير';
  if (st === 429) return 'تجاوز حد الإرسال عند المتصفح';
  if (st >= 500) return 'خدمة الإشعارات عند المتصفح رجّعت خطأ ' + st;
  return 'كود ' + st;
}

// Only a real device key is a subscription: push:<digest bytes>:<32 b64u chars>. Everything else
// under the push: prefix is bookkeeping (push:count, push:latest, push:lastsend, push:log,
// push:dailycap). The send loop used to read those as devices: the push:log array parsed into an
// object with no endpoint, new URL(undefined) threw "Invalid URL string.", and every send reported
// 2 phantom failures on top of the real ones - 44% looked like a network problem when it was this
// (owner via main, 20 Dec 2026).
const PUSH_SUB_KEY = /^push:\d+:[A-Za-z0-9_-]{32}$/;
const isPushSubKey = (n) => PUSH_SUB_KEY.test(String(n || ''));
// A rejected key (401/403) is a dead device only after the push service has refused it for 7 days
// running (owner via main, 20 Dec 2026): one refused day can be a device that is simply offline, and
// cutting a subscriber off over that is worse than carrying a dead key.
const PUSH_REJECT_DAYS = 7;
async function notePushReject(env, key) {
  try {
    const rk = 'pushrej:' + key;
    let rec = null;
    try { rec = JSON.parse((await stGet(env, rk)) || 'null'); } catch (e) { rec = null; }
    const now = Date.now();
    if (!rec || !rec.first) rec = { first: now, last: now, n: 1 };
    else { rec.last = now; rec.n = (+rec.n || 0) + 1; }
    const days = Math.floor((now - (+rec.first || now)) / 86400000);
    if (days >= PUSH_REJECT_DAYS) { await stDel(env, key); await stDel(env, rk); return { pruned: true, days }; }
    await kvPut(env, rk, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 60 });
    return { pruned: false, days };
  } catch (e) { return { pruned: false, days: 0 }; }
}
async function clearPushReject(env, key) {
  try { await stDel(env, 'pushrej:' + key); } catch (e) {}
}

// Live subscriptions. The old counter (push:count) only ever went up: it counted every device that
// ever accepted and never lost one, so /push/count read 22 while only 7 keys existed (owner caught the
// gap on 18 Dec 2026 when a send reported total 7). The truth is the key list, so count that.
async function pushSubCount(env) {
  let n = 0;
  try {
    const list = await env.SUBS.list({ prefix: 'push:' });
    for (const k of list.keys) {
      if (!isPushSubKey(k.name)) continue;
      if (await stGet(env, k.name)) n++;
    }
  } catch (e) { return +(await stGet(env, 'push:count') || 0); }
  return n;
}
async function pushSend(env, title, url) {
  if (!env.PUSH_PRIVATE || !env.PUSH_PUBLIC) return { ok: false, error: 'push keys not configured' };
  const list = await env.SUBS.list({ prefix: 'push:' });
  const subs = [];
  for (const k of list.keys) {
    if (!isPushSubKey(k.name)) continue;
    const v = await stGet(env, k.name);
    if (v) { try { subs.push({ key: k.name, ...JSON.parse(v) }); } catch (e) {} }
  }
  let sent = 0, gone = 0, failed = 0; const fails = [];
  for (const s of subs) {
    const r = await pushOne(env, s);
    if (r.ok) sent++;
    else if (r.gone) gone++;
    else { failed++; fails.push({ status: r.status || 0, error: String(r.error || r.body || '').slice(0, 120), rejected_days: r.rejected_days, pruned: !!r.pruned, aud: (() => { try { return new URL(s.endpoint).origin; } catch (e) { return ''; } })() }); }
  }
  // The reason a device did not get the push, kept for the last send only (owner asks for it, 18 Dec 2026).
  try { await kvPut(env, 'push:lastsend', JSON.stringify({ at: new Date().toISOString(), title: String(title || '').slice(0, 120), sent, gone, failed, total: subs.length, fails }), { expirationTtl: 60 * 60 * 24 * 14 }); } catch (e) {}
  // Per-article history the daily report reads: one row per send, newest first, bounded.
  try {
    let log = [];
    try { log = JSON.parse((await stGet(env, 'push:log')) || '[]'); } catch (e) { log = []; }
    log.unshift({ at: new Date().toISOString(), path: String((url || '')).replace(env.SITE || '', ''), title: String(title || '').slice(0, 120), sent, gone, failed, total: subs.length, reasons: [...new Set(fails.map(pushFailReason))] });
    await kvPut(env, 'push:log', JSON.stringify(log.slice(0, 200)));
  } catch (e) {}
  return { ok: true, sent, gone, failed, total: subs.length, fails };
}
function timingSafeEqualStr(a, b) {
  const x = String(a), y = String(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
// One payload-less push to one stored subscription. 404/410 means the browser dropped it: delete the key.
async function pushOne(env, s) {
  try {
    const aud = new URL(s.endpoint).origin;
    const jwt = await vapidJwt(env, aud);
    const r = await fetch(s.endpoint, {
      method: 'POST',
      headers: { TTL: '86400', Authorization: 'vapid t=' + jwt + ', k=' + env.PUSH_PUBLIC, 'content-length': '0' },
    });
    if (r.status === 201 || r.status === 200) {
      if (s.key && isPushSubKey(s.key)) await clearPushReject(env, s.key);
      return { ok: true, status: r.status };
    }
    if (r.status === 404 || r.status === 410) {
      if (s.key && isPushSubKey(s.key)) { await stDel(env, s.key); await clearPushReject(env, s.key); }
      return { ok: false, gone: true, status: r.status };
    }
    if (r.status === 401 || r.status === 403) {
      const rj = (s.key && isPushSubKey(s.key)) ? await notePushReject(env, s.key) : { pruned: false, days: 0 };
      return { ok: false, status: r.status, rejected_days: rj.days, pruned: rj.pruned, body: (await r.text().catch(() => '')).slice(0, 200) };
    }
    return { ok: false, status: r.status, body: (await r.text().catch(() => '')).slice(0, 200) };
  } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}
// One-time receipt from the private push test page. The service worker names its own endpoint and
// the key is recomputed here exactly as /push/subscribe builds it, so a receipt can only be written
// for a subscription that already exists (no arbitrary KV writes), and it overwrites one key.
async function handlePushReceipt(env, req) {
  try {
    const b = await req.json().catch(() => ({}));
    const endpoint = String(b.endpoint || "");
    const kind = String(b.kind || "");
    if (!endpoint || (kind !== "push" && kind !== "click")) return jsonCors(req, { ok: false, error: "bad receipt" }, 400);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
    const key = "push:" + digest.byteLength + ":" + b64u(digest).slice(0, 32);
    if (!(await stGet(env, key))) return jsonCors(req, { ok: false, error: "unknown subscription" }, 404);
    const rk = "pushrcpt:" + key;
    let rec = { key, arrivals: [], clicks: [] };
    try { const cur = await stGet(env, rk); if (cur) rec = JSON.parse(cur); } catch (e) {}
    const at = String(b.at || new Date().toISOString()).slice(0, 40);
    if (kind === "push") rec.arrivals = [...(rec.arrivals || []), at].slice(-10);
    else rec.clicks = [...(rec.clicks || []), at].slice(-10);
    rec.updated = new Date().toISOString();
    const saved = await kvPut(env, rk, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 7 });
    return jsonCors(req, { ok: saved, kind, count: (kind === "push" ? rec.arrivals : rec.clicks).length });
  } catch (e) { return jsonCors(req, { ok: false, error: String((e && e.message) || e) }, 500); }
}
// Test push to ONE subscription, never a broadcast: the caller must name the stored push: key.
async function handlePushTest(env, req) {
  try {
    // not a public endpoint: knowing a push: key is not authority. Closed unless the caller
    // presents the PUSH_TEST_TOKEN secret in x-push-test (owner 13 Dec 2026).
    const want = env.PUSH_TEST_TOKEN || '';
    const got = req.headers.get("x-push-test") || "";
    if (!want) return json({ ok: false, error: "test endpoint disabled" }, 403);
    if (got.length !== want.length || !timingSafeEqualStr(got, want)) return json({ ok: false, error: "forbidden" }, 403);
    const b = await req.json().catch(() => ({}));
    const key = String(b.key || '');
    if (!key.startsWith('push:') || key === 'push:count' || key === 'push:latest') return json({ ok: false, error: 'one push: key required' }, 400);
    if (!env.PUSH_PRIVATE || !env.PUSH_PUBLIC) return json({ ok: false, error: 'push keys not configured' }, 503);
    const v = await stGet(env, key);
    if (!v) return json({ ok: false, error: 'no such subscription' }, 404);
    const sub = JSON.parse(v);
    const r = await pushOne(env, { key, ...sub });
    return json({ ok: !!r.ok, key, result: r });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
}

// One notification per new article to our own subscribers (owner approved 15 Dec 2026 after the
// iPhone test). Guards: the URL must be a live article page, one send per article path, and a daily
// cap so a 25-article day cannot flood the phone. Cap lives in KV (push:dailycap) with a default.
const PUSH_DAILY_CAP_DEFAULT = 6;
async function handlePushNotify(env, req) {
  const b = await req.json().catch(() => ({}));
  const link = String(b.url || '');
  if (!link.startsWith(env.SITE + '/news/') || link.length > 300) return json({ ok: false, error: 'bad url' }, 400);
  const path = link.replace(env.SITE, '').split('?')[0].split('#')[0];
  const sentKey = 'pushsent:' + path;
  if (await stGet(env, sentKey)) return json({ ok: true, skipped: 'already sent', path });
  const day = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10); // Cairo day
  const dayKey = 'pushday:' + day;
  const cap = +(await stGet(env, 'push:dailycap') || PUSH_DAILY_CAP_DEFAULT);
  const used = +(await stGet(env, dayKey) || 0);
  if (used >= cap) return json({ ok: true, skipped: 'daily cap', cap, used, day });
  let title = String(b.title || '').slice(0, 160);
  try {
    const pg = await fetch(link, { headers: { 'user-agent': 'td-arabi-push' } });
    if (!pg.ok) return json({ ok: false, error: 'page not live', status: pg.status }, 404);
    if (!title) {
      const h = await pg.text();
      title = ((h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) || [])[1] || '').replace(/&amp;/g, '&');
    }
  } catch (e) { return json({ ok: false, error: 'page check failed' }, 502); }
  await kvPut(env, 'push:latest', JSON.stringify({ title, url: link, at: new Date().toISOString() }), { expirationTtl: 86400 * 7 });
  let r = { ok: false };
  try { r = await pushSend(env, title, link); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
  await kvPut(env, sentKey, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 30 });
  await kvPut(env, dayKey, String(used + 1), { expirationTtl: 60 * 60 * 24 * 3 });
  return json({ ok: !!r.ok, sent: r.sent || 0, gone: r.gone || 0, failed: r.failed || 0, total: r.total || 0, cap, used: used + 1, day, title });
}

// ---- Daily page carousel (17:30 Cairo). GitHub's scheduler cannot be trusted in this repo, so the worker
// owns the slot: a dedicated cron fires at 17:30 Cairo in both DST seasons and this window retries every
// tick until 18:30 if meta.json is not live yet. The fbcar:<date> key is the single source of truth, so a
// second attempt can never double-post.
async function fbCarouselCron(env, strict) {
  const { date, min } = cairoNow();
  if (min < 17 * 60 + 30 || min > 18 * 60 + 30) return { skipped: "outside 17:30-18:30 Cairo window", cairo_min: min };
  if (await stGet(env, "fbcar:" + date)) return { skipped: "already posted", date };
  const r = await handleFbCarousel(env, new Request("https://td-arabi.com/fbcarousel", { method: "POST", body: JSON.stringify({ date }) }));
  const out = await r.json().catch(() => ({ ok: false, error: "unreadable worker response" }));
  return Object.assign({ date, cairo_min: min, strict: !!strict }, out);
}
// ---- Facebook multi-image daily post (page "format" posts, e.g. the 7-tools carousel) ----
// Built by .github/workflows/fb-tools-post.yml; images and meta.json live at SITE/carousel/fb-<date>/.
async function handleFbCarousel(env, req) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const body = await req.json().catch(() => ({}));
  const now = cairoNow();
  const date = String(body.date || now.date);
  if (date !== now.date) return json({ ok: false, error: "date is not today (Cairo)" }, 400);
  if (now.min < 17 * 60 + 20 && body.force !== true) return json({ ok: false, error: "too early for the 17:30 slot", cairo_minutes: now.min }, 425);
  const key = "fbcar:" + date;
  const prev = await stGet(env, key);
  if (prev) return json({ ok: true, skipped: "already posted", post_id: prev });
  const base = `${env.SITE}/carousel/fb-${date}/`;
  const mr = await fetch(base + "meta.json?c=" + Date.now());
  if (!mr.ok) return json({ ok: false, error: "meta not live", status: mr.status }, 404);
  const meta = await mr.json().catch(() => ({}));
  const images = (meta.images || []).slice(0, 10).map((f) => base + String(f));
  const caption = newsFirstCaption(String(meta.caption || ""), meta.stories).slice(0, 2000);
  if (images.length < 2) return json({ ok: false, error: "too few images" }, 422);
  if (!caption) return json({ ok: false, error: "no caption" }, 422);
  const record = async (o) => { await kvPut(env, "fbcar-last", JSON.stringify(Object.assign({ date, at: new Date().toISOString() }, o)), { expirationTtl: 60 * 60 * 24 * 14 }); return json(o); };
  // every image must be live first: a missing one would leave a half-built post
  for (const u of images) {
    const h = await fetch(u, { method: "HEAD" }).catch(() => ({ ok: false, status: 0 }));
    if (!h.ok) return record({ ok: false, error: "image not live", image: u, status: h.status });
  }
  // 1) upload the photos unpublished, 2) one feed post carrying them all
  const up = await Promise.all(images.map((u) => postJson(`${igG}${env.FB_PAGE_ID}/photos`, { url: u, published: "false", access_token: env.FB_PAGE_TOKEN })));
  const ids = up.map((p) => p && p.id).filter(Boolean);
  let postId = null, mode = "multi", feedError = null;
  if (ids.length === images.length) {
    const form = new URLSearchParams();
    form.set("message", caption);
    form.set("access_token", env.FB_PAGE_TOKEN);
    ids.forEach((id, i) => form.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
    const r = await fetch(`${igG}${env.FB_PAGE_ID}/feed`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString() });
    const j = await r.json().catch(() => ({}));
    if (j.id) postId = j.id;
    else feedError = (j.error && j.error.message) || ("HTTP " + r.status);
  } else {
    feedError = "upload incomplete (" + ids.length + "/" + images.length + ")";
  }
  if (!postId) {
    // fallback: the cover photo plus the caption that lists the seven tools, so the slot is never missed
    mode = "fallback";
    const f = await postJson(`${igG}${env.FB_PAGE_ID}/photos`, { url: images[0], message: String(meta.fallback_caption || caption).slice(0, 2000), access_token: env.FB_PAGE_TOKEN });
    if (!f.id) return record({ ok: false, error: "fallback failed", detail: (f.error && f.error.message) || "graph", feed_error: feedError });
    postId = f.post_id || f.id;
  }
  let permalink = "";
  try { permalink = (await (await fetch(`${igG}${postId}?fields=permalink_url&access_token=${env.FB_PAGE_TOKEN}`)).json()).permalink_url || ""; } catch (e) {}
  await kvPut(env, key, postId, { expirationTtl: 60 * 60 * 24 * 30 });
  return record({ ok: true, post_id: postId, permalink, images: images.length, mode, feed_error: feedError });
}

// ---- Instagram daily carousel (built by .github/workflows/carousel.yml, posted here). One per Cairo day, fixed evening slot. ----
const cairoNow = () => {
  const f = (o) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", ...o }).format(new Date());
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  return { date: f({}), min: +hm.slice(0, 2) * 60 + +hm.slice(3, 5) };
};
const IG_SLOT_MIN = 20 * 60 + 30; // 20:30 Cairo
const igG = "https://graph.facebook.com/v21.0/";
// Two paths can put a story on the account: the scheduled story kinds (news-video.yml -> /videopost) and
// the trend-desk card (notify.mjs -> /igstory). The owner wants four stories a day at set times, never two
// back to back, so a story published in the last 45 minutes blocks the other path for that slot.
const STORY_GAP_MIN = 45;
async function igStoryRecent(env) {
  try {
    const j = JSON.parse((await stGet(env, "igstory:last")) || "null");
    const t = j && j.at ? Date.parse(j.at) : NaN;
    return !isNaN(t) && Date.now() - t < STORY_GAP_MIN * 60000;
  } catch (e) { return false; }
}
async function igStatus(env, id) {
  let st = "";
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    const s = await (await fetch(igG + id + "?fields=status_code&access_token=" + env.IG_PAGE_TOKEN)).json().catch(() => ({}));
    st = s.status_code; if (st === "FINISHED" || st === "ERROR" || st === "EXPIRED") break;
  }
  return st;
}
async function postJson(url, body) { return (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json().catch(() => ({})); }
const capNorm = (s) => String(s || "").replace(/\s+/g, " ").trim();
function capSame(a, b) {
  const x = capNorm(a), y = capNorm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const n = Math.min(x.length, y.length, 160);
  return n > 40 && x.slice(0, n) === y.slice(0, n);
}
async function igRecent(env, limit = 12) {
  const r = await (await fetch(igG + env.IG_USER_ID + "/media?fields=id,timestamp,caption,media_type,permalink&limit=" + limit + "&access_token=" + env.IG_PAGE_TOKEN)).json().catch(() => ({}));
  return Array.isArray(r.data) ? r.data : [];
}
// the publish call can answer with a rate-limit error after the post has already landed, so never trust it alone
function igFindIn(list, caption, sinceMs) {
  const now = Date.now();
  for (const m of list || []) {
    const t = Date.parse(m.timestamp || "");
    if (!t || now - t > sinceMs) continue;
    if (capSame(m.caption, caption)) return m;
  }
  return null;
}
async function igFindPosted(env, caption, sinceMs) {
  return igFindIn(await igRecent(env), caption, sinceMs);
}
// A KV read or write that fails (quota, 5xx) must not throw the whole handler into a bare 1101,
// and it must never be mistaken for "no record exists".
async function kvGet(env, key) {
  try { return { ok: true, value: await stGet(env, key) }; } catch (e) { return { ok: false, value: null, error: String((e && e.message) || e) }; }
}
// ---- KV write budget (owner via main, 21 Dec 2026) -------------------------------------------------
// The free tier allows 1,000 writes a day and the day ran out at 16:40 Cairo on 21 Dec: video uploads, the
// Facebook dedupe ledger and the batch landing report all started failing. Writes are budgeted by priority
// so the two that must never fail keep working:
//   high  video upload (media/cover/meta) and the Facebook ledger - always allowed
//   mid   the batch landing report - stops at 90% of the day
//   low   everything else (beat, sweeps, alerts, locks, logs) - stops at 75%
// The counter is flushed at most once per 10 writes, so counting itself costs about a tenth of what it saves.
const KV_LIMIT = 1000, KV_STOP = { high: 1.5, mid: 0.9, low: 0.75 };
let kvDay = "", kvSpent = -1, kvFlush = 0;
async function kvBudget(env) {
  const day = new Date().toISOString().slice(0, 10);
  if (kvDay !== day || kvSpent < 0) {
    let spent = 0;
    try { spent = +(await stGet(env, "kvbudget:" + day) || 0) || 0; } catch (e) { spent = 0; }
    kvDay = day; kvSpent = spent; kvFlush = 0;
  }
  return kvSpent;
}

// ---- state store: GitHub Releases first, KV as the fallback (owner via main, 21 Dec 2026) ----------
// KV allows 1,000 writes a day and the day ran out three times on 21 Dec: publish markers, the FB
// ledger, the beat and the batch log all stopped being written, and posts repeated. State now lives in
// one release ("state-2026") as a handful of JSON shards; KV is the fallback when GitHub cannot be
// reached, and it keeps the media blobs, which do not belong in a JSON shard.
const GH_STATE_REPO = "OsamaELfeky567/techdosenews", GH_STATE_TAG = "state-2026";
let ghRelId = 0;
let ghChain = Promise.resolve();          // writes are serialised so two callers cannot clobber a shard
const stOn = (env) => !!(env.GH_STATE_TOKEN && env.STATE_STORE !== "kv");
const stShard = (key) => {
  const k = String(key);
  if (k === "fbtest-log") return "fbtest";
  if (k === "batch-log" || k === "batch-last") return "batch";
  if (k.startsWith("beat")) return "beat";
  return (k.split(":")[0] || "misc").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "misc";
};
function ghHeaders(env, extra) {
  return { authorization: "Bearer " + env.GH_STATE_TOKEN, accept: "application/vnd.github+json", "user-agent": "td-bot-state", ...(extra || {}) };
}
async function stRelease(env, tag) {
  const t = tag || GH_STATE_TAG;
  if (!tag && ghRelId) return ghRelId;
  let r = await fetch("https://api.github.com/repos/" + GH_STATE_REPO + "/releases/tags/" + t, { headers: ghHeaders(env) });
  if (r.status === 404) {
    r = await fetch("https://api.github.com/repos/" + GH_STATE_REPO + "/releases", { method: "POST", headers: ghHeaders(env, { "content-type": "application/json" }), body: JSON.stringify({ tag_name: t, name: "publishing state", body: "State shards for the td-bot worker: publish markers, ledgers and the beat. Written by the worker; KV is the fallback.", prerelease: true }) });
  }
  if (!r.ok) throw new Error("release " + r.status);
  const j = await r.json();
  if (!tag) ghRelId = j.id;
  return j.id;
}
let stAssetsCache = { at: 0, rel: 0, map: null };
async function stAssets(env, rel) {
  if (stAssetsCache.map && stAssetsCache.rel === rel && Date.now() - stAssetsCache.at < 45000) return new Map(stAssetsCache.map);
  const r = await fetch("https://api.github.com/repos/" + GH_STATE_REPO + "/releases/" + rel + "/assets?per_page=100", { headers: ghHeaders(env) });
  if (!r.ok) throw new Error("assets " + r.status);
  const j = await r.json();
  const m = new Map();
  for (const a of (Array.isArray(j) ? j : [])) m.set(a.name, a.id);
  stAssetsCache = { at: Date.now(), rel, map: m };
  return m;
}
const stBodyCache = new Map();          // shard -> { at, map }
async function stReadShard(env, shard, tag) {
  const ck = (tag || GH_STATE_TAG) + "/" + shard;
  const hit = stBodyCache.get(ck);
  if (hit && Date.now() - hit.at < 4000) return { ...hit.map };
  const rel = await stRelease(env, tag);
  const ids = await stAssets(env, rel);
  // 22 Dec 2026: a shard is written as "<shard>.<epoch>.json" and the previous generation is deleted only
  // after the new one lands, because delete-then-upload lost beat.json when the upload failed. The legacy
  // "<shard>.json" name still reads, so nothing written before this change is lost.
  let id = ids.get(shard + ".json"), best = 0;
  for (const [name, aid] of ids) {
    const m = name.match(new RegExp("^" + shard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.(\\d+)\\.json$"));
    if (m && +m[1] > best) { best = +m[1]; id = aid; }
  }
  if (!id) return {};
  const r = await fetch("https://api.github.com/repos/" + GH_STATE_REPO + "/releases/assets/" + id, { headers: ghHeaders(env, { accept: "application/octet-stream" }) });
  if (!r.ok) throw new Error("asset read " + r.status);
  const txt = await r.text();
  let parsed = {};
  try { parsed = JSON.parse(txt) || {}; } catch (e) { parsed = {}; }
  stBodyCache.set(ck, { at: Date.now(), map: parsed });
  return { ...parsed };
}
async function stWriteShard(env, shard, map, tag) {
  const rel = await stRelease(env, tag);
  const ids = await stAssets(env, rel);
  const name = shard + "." + Date.now() + ".json";
  const u = await fetch("https://uploads.github.com/repos/" + GH_STATE_REPO + "/releases/" + rel + "/assets?name=" + encodeURIComponent(name), { method: "POST", headers: ghHeaders(env, { "content-type": "application/json" }), body: JSON.stringify(map) });
  if (!u.ok) throw new Error("asset upload " + u.status);
  // the new generation is on the release now; the older ones for this shard can go
  for (const [old, oid] of ids) {
    if (old === name) continue;
    if (old !== shard + ".json" && !new RegExp("^" + shard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.\\d+\\.json$").test(old)) continue;
    try { await fetch("https://api.github.com/repos/" + GH_STATE_REPO + "/releases/assets/" + oid, { method: "DELETE", headers: ghHeaders(env) }); } catch (e) {}
  }
  stBodyCache.set((tag || GH_STATE_TAG) + "/" + shard, { at: Date.now(), map: { ...map } });
  stAssetsCache = { at: 0, rel: 0, map: null };
  return true;
}
async function stGetSrc(env, key) {
  if (stOn(env)) {
    try {
      const map = await stReadShard(env, stShard(key));
      const e = map[key];
      if (!e) return { value: await env.SUBS.get(key), src: "kv" };   // not migrated yet
      if (e.e && e.e < Date.now()) return { value: null, src: "gh" };
      return { value: e.v, src: "gh" };
    } catch (err) { console.log("state read fell back to KV: " + (err && err.message)); return { value: await env.SUBS.get(key), src: "kv", error: String(err && err.message) }; }
  }
  return { value: await env.SUBS.get(key), src: "kv" };
}
// 22 Dec 2026: the sweep that moved every read onto the store rewrote the store's own fallback into a call
// to itself, so a key the shard did not have recursed until the invocation died. It reads KV directly again.
async function stGet(env, key) { return (await stGetSrc(env, key)).value; }
// Owner via main, 22 Dec 2026: three different faults in this path were each found hours late. Every cron
// tick writes a canary shard and reads it straight back; if the value is not what was just written, or the
// read came from the KV fallback instead of GitHub, the state store is not healthy and this says so at once.
async function stateCanary(env, cron) {
  const at = new Date().toISOString();
  const token = at + "|" + Math.random().toString(36).slice(2, 8);
  const out = { at, cron, token, ok: false };
  try {
    const wrote = await stPut(env, "canary:last", token, { expirationTtl: 172800 }, "high");
    const back = await stGetSrc(env, "canary:last");
    out.wrote = !!wrote;
    out.src = back.src;
    out.match = back.value === token;
    out.ok = !!(wrote && back.src === "gh" && back.value === token);
  } catch (e) { out.error = String(e && e.message).slice(0, 160); }
  if (!out.ok) {
    out.failed_at = new Date().toISOString();
    try { await stPut(env, "canary:fail", JSON.stringify(out), { expirationTtl: 604800 }, "high"); } catch (e) {}
    try {
      const chat = await stGet(env, "alert-chat");
      if (chat && env.BOT_TOKEN) await tg(env, "sendMessage", { chat_id: chat, text: "⚠️ state store canary failed\n" + JSON.stringify(out).slice(0, 300), disable_web_page_preview: true });
    } catch (e) {}
    console.log("state canary FAILED: " + JSON.stringify(out));
  } else {
    try { await stPut(env, "canary:ok", JSON.stringify(out), { expirationTtl: 604800 }, "low"); } catch (e) {}
  }
  return out;
}
async function stPut(env, key, value, opts, prio) {
  if (stOn(env)) {
    const run = async () => {
      const shard = stShard(key);
      const map = await stReadShard(env, shard);
      const now = Date.now();
      map[key] = { v: String(value) };
      if (opts && opts.expirationTtl) map[key].e = now + opts.expirationTtl * 1000;
      for (const k of Object.keys(map)) if (map[k] && map[k].e && map[k].e < now) delete map[k];
      return stWriteShard(env, shard, map);
    };
    const p = ghChain.then(run, run).catch((err) => { console.log("state write failed: " + (err && err.message)); return false; });
    ghChain = p.catch(() => {});
    if (await p) return true;
  }
  return kvPutRaw(env, key, value, opts, prio);
}
async function stDel(env, key) {
  if (stOn(env)) {
    const run = async () => {
      const shard = stShard(key);
      const map = await stReadShard(env, shard);
      if (!map[key]) return true;
      delete map[key];
      return stWriteShard(env, shard, map);
    };
    const p = ghChain.then(run, run).catch((err) => { console.log("state delete failed: " + (err && err.message)); return false; });
    ghChain = p.catch(() => {});
    const done = await p;
    try { await env.SUBS.delete(key); } catch (e) {}
    if (done) return true;
  }
  try { await stDel(env, key); return true; } catch (e) { return false; }
}
async function kvPut(env, key, value, opts, prio) { return stPut(env, key, value, opts, prio); }
async function kvPutRaw(env, key, value, opts, prio) {
  const p = KV_STOP[prio] ? prio : "low";
  let spent = 0;
  try { spent = await kvBudget(env); } catch (e) { spent = 0; }
  if (spent >= KV_LIMIT * KV_STOP[p]) {
    console.log("kv budget: " + p + " write skipped at " + spent + "/" + KV_LIMIT + " (" + key + ")");
    return false;
  }
  try { await env.SUBS.put(key, value, opts || {}); } catch (e) {
    console.log("kv write failed (" + key + "): " + (e && e.message));
    return false;
  }
  kvSpent = spent + 1;
  if (++kvFlush >= 10) {
    kvFlush = 0;
    try { await env.SUBS.put("kvbudget:" + kvDay, String(kvSpent), { expirationTtl: 172800 }); } catch (e) {}
  }
  return true;
}

async function handleIgCarousel(env, req) {
  if (!env.IG_PAGE_TOKEN || !env.IG_USER_ID) return json({ ok: false, error: "ig not configured" }, 503);
  const body = await req.json().catch(() => ({}));
  const date = String(body.date || "");
  if (date !== cairoNow().date) return json({ ok: false, error: "date is not today (Cairo)" }, 400);
  // Read-only probe: same state checks, nothing is created or posted. Needs the test token.
  const probe = body.probe === true && !!env.PUSH_TEST_TOKEN && req.headers.get("x-probe-token") === env.PUSH_TEST_TOKEN;
  const key = "igcar:" + date;
  const igcarLast = (o) => kvPut(env, "igcar-last", JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 14 });
  const guard = await kvGet(env, key);
  if (guard.value && !probe) return json({ ok: true, skipped: "already posted", media_id: guard.value, guard: "kv" });
  const base = `${env.SITE}/carousel/${date}/`;
  const mr = await fetch(base + "meta.json?c=" + Date.now());
  if (!mr.ok) return json({ ok: false, error: "meta not live", status: mr.status }, 404);
  const meta = await mr.json();
  const slides = (meta.slides || []).slice(0, 10);
  if (slides.length < 5) return json({ ok: false, error: "too few slides" }, 422);
  const caption = String(meta.caption || "").slice(0, 2000);
  // State checks. The KV guard can fail (quota, 5xx); the account itself is then the guard.
  const recent = await igRecent(env, 20).catch(() => null);
  const accountOk = Array.isArray(recent);
  const todayCarousel = accountOk ? carouselTodayFrom(recent, date) : null;
  const captionDup = accountOk ? igFindIn(recent, caption, 60 * 60 * 1000) : null;
  const decision = carouselGate({ kvGuardId: guard.value || null, kvOk: guard.ok, accountOk, todayCarousel, captionDup });
  if (probe) {
    return json({
      ok: true,
      probe: true,
      decision,
      kv_ok: guard.ok,
      account_ok: accountOk,
      slides: slides.length,
      recent: accountOk ? recent.slice(0, 6).map((m) => ({ id: m.id, media_type: m.media_type, timestamp: m.timestamp })) : null,
    });
  }
  if (decision.action === "hold") {
    await igcarLast({ date, ok: false, status: "held", error: decision.reason, at: new Date().toISOString() });
    return json({ ok: false, needs_verification: true, retry: false, status: "held", error: decision.reason });
  }
  if (decision.action === "skip") {
    if (decision.media_id) await kvPut(env, key, decision.media_id, { expirationTtl: 60 * 60 * 24 * 30 });
    await igcarLast({ date, ok: true, status: "skipped", media_id: decision.media_id || "", permalink: decision.permalink || "", guard: decision.guard, at: new Date().toISOString() });
    return json({ ok: true, skipped: decision.reason, guard: decision.guard, media_id: decision.media_id || "", permalink: decision.permalink || "" });
  }
  const fail = async (error, detail) => { await igcarLast({ date, ok: false, status: "failed", error, detail: String(detail || "").slice(0, 200), at: new Date().toISOString() }); return json({ ok: false, error, detail }, 502); };
  const kids = await Promise.all(slides.map((s) => postJson(igG + env.IG_USER_ID + "/media", { image_url: base + s, is_carousel_item: true, access_token: env.IG_PAGE_TOKEN })));
  if (kids.some((k) => !k.id)) return fail("child container error", kids.find((k) => !k.id)?.error?.message);
  for (const k of kids) { const st = await igStatus(env, k.id); if (st !== "FINISHED") return fail("child not ready", st); }
  const c = await postJson(igG + env.IG_USER_ID + "/media", { media_type: "CAROUSEL", children: kids.map((k) => k.id).join(","), caption, access_token: env.IG_PAGE_TOKEN });
  if (!c.id) return fail("carousel container error", c.error?.message);
  const st = await igStatus(env, c.id);
  if (st !== "FINISHED") return fail("carousel not ready", st);
  const p = await postJson(igG + env.IG_USER_ID + "/media_publish", { creation_id: c.id, access_token: env.IG_PAGE_TOKEN });
  // An ambiguous reply is never success and never retried here. One read, not a poll: the account is
  // not checked in a loop. If this single read does not show the post, the result stays unverified
  // and the routine read check settles it later.
  const landed = p.id ? null : await igFindPosted(env, caption, 15 * 60 * 1000).catch(() => null);
  let saved = false;
  if (p.id) saved = await kvPut(env, key, p.id, { expirationTtl: 60 * 60 * 24 * 30 });
  else if (landed && landed.id) saved = await kvPut(env, key, landed.id, { expirationTtl: 60 * 60 * 24 * 30 });
  const res = resolvePublish({ publishedId: p.id || "", publishedPermalink: p.permalink || "", landed, recordSaved: saved });
  let permalink = res.permalink;
  if (res.ok && !permalink && res.media_id) { try { permalink = (await (await fetch(igG + res.media_id + "?fields=permalink&access_token=" + env.IG_PAGE_TOKEN)).json()).permalink || ""; } catch {} }
  await igcarLast({ date, ok: res.ok, status: res.status, media_id: res.media_id || "", permalink, slides: slides.length, recovered: !!res.recovered, record_error: res.record_error || null, error: res.error || null, at: new Date().toISOString() });
  if (!res.ok) return json({ ok: false, needs_verification: true, retry: false, status: res.status, error: res.error });
  // one native Facebook photo post a day, no link: the cover slide with the headlines.
  // Only when its own guard could be read, so a failed write cannot post it twice.
  let fbNative = false;
  const fbg = await kvGet(env, "fbnative:" + date);
  if (env.FB_PAGE_TOKEN && fbg.ok && !fbg.value) {
    const st5 = (meta.stories || []).slice(0, 5);
    const top = st5.length ? st5[0].title : "";
    const rest = st5.slice(1).map((s, i) => `${i + 1}. ${s.title}`).join("\n");
    const msg = (top ? top + "\n\n" : "") + (rest ? "باقي أخبار النهاردة:\n" + rest + "\n\n" : "") + "أي خبر منهم يهمك أكثر؟ اكتب رقمه في التعليقات 👇";
    const f = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/photos`, { url: base + slides[0], message: msg, access_token: env.FB_PAGE_TOKEN });
    if (f.id) { fbNative = true; await kvPut(env, "fbnative:" + date, f.id, { expirationTtl: 172800 }); }
  }
  return json({ ok: true, status: res.status, media_id: res.media_id, permalink, fb_native: fbNative, recovered: !!res.recovered, record_error: res.record_error || null });
}

// Read back one IG media item (used to verify a story that was just published)
async function handleIgCheck(env, url) {
  const id = String(url.searchParams.get("id") || "");
  if (!id || !env.IG_PAGE_TOKEN) return json({ ok: false, error: "id required" }, 400);
  const r = await fetch(igG + id + "?fields=media_type,media_product_type,timestamp,permalink,thumbnail_url&access_token=" + env.IG_PAGE_TOKEN);
  return json({ ok: r.ok, status: r.status, media: await r.json().catch(() => null) });
}
// Delete a story posted in error (IG media id + FB story id). Best effort.
async function handleStoryDelete(env, req) {
  const b = await req.json().catch(() => ({}));
  const out = {};
  if (b.ig_id && env.IG_PAGE_TOKEN) {
    try { const r = await fetch(igG + b.ig_id + "?access_token=" + env.IG_PAGE_TOKEN, { method: "DELETE" }); out.ig = await r.json().catch(() => ({ status: r.status })); } catch (e) { out.ig_error = e.message; }
  }
  if (b.fb_id && env.FB_PAGE_TOKEN) {
    try { const r = await fetch(`https://graph.facebook.com/v21.0/${b.fb_id}?access_token=${env.FB_PAGE_TOKEN}`, { method: "DELETE" }); out.fb = await r.json().catch(() => ({ status: r.status })); } catch (e) { out.fb_error = e.message; }
  }
  return json(out);
}
// 21 Dec 2026 (owner via main): before deleting a duplicate post, check whether anyone actually reacted to
// it. Read-only: comments, shares and the reaction summary for one post id.
async function handleFbEngage(env, url) {
  if (!env.FB_PAGE_TOKEN) return json({ ok: false, error: "fb not configured" }, 503);
  const id = String(url.searchParams.get("post_id") || url.searchParams.get("id") || "");
  if (!id) return json({ ok: false, error: "post_id required" }, 400);
  const out = { ok: true, post_id: id };
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${id}?fields=created_time,message,shares,comments.summary(true).limit(0),reactions.summary(true).limit(0)&access_token=${env.FB_PAGE_TOKEN}`);
    const j = await r.json().catch(() => ({}));
    out.at = j.created_time || null;
    out.text = String(j.message || "").slice(0, 80);
    out.shares = j.shares ? j.shares.count : 0;
    out.comments = j.comments && j.comments.summary ? j.comments.summary.total_count : 0;
    out.reactions = j.reactions && j.reactions.summary ? j.reactions.summary.total_count : 0;
    // post impressions need a page-token metric that answers #100 here, so it is not asked for; the counts
    // above are the ones a duplicate decision needs.

    if (j.error) out.error = j.error.message;
  } catch (e) { out.error = String(e && e.message); }
  return json(out);
}
// 21 Dec 2026: the same retry that duplicated the evening brief on Instagram also posts to the page, so the
// page's newest posts and reels have to be listable to find duplicates. Read-only.
async function handleFbRecent(env, url) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const limit = Math.min(25, +(url.searchParams.get("limit") || 10));
  const out = { ok: true, reels: [], posts: [] };
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/video_reels?fields=id,created_time,description,permalink_url&limit=${limit}&access_token=${env.FB_PAGE_TOKEN}`);
    const j = await r.json().catch(() => ({}));
    out.reels = (j.data || []).map((v) => ({ id: v.id, at: v.created_time, url: v.permalink_url, text: String(v.description || "").slice(0, 80) }));
    if (j.error) out.reels_error = j.error.message;
  } catch (e) { out.reels_error = String(e && e.message); }
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/posts?fields=id,created_time,message,permalink_url&limit=${limit}&access_token=${env.FB_PAGE_TOKEN}`);
    const j = await r.json().catch(() => ({}));
    out.posts = (j.data || []).map((v) => ({ id: v.id, at: v.created_time, url: v.permalink_url, text: String(v.message || "").slice(0, 80) }));
    if (j.error) out.posts_error = j.error.message;
  } catch (e) { out.posts_error = String(e && e.message); }
  return json(out);
}
async function handleIgMedia(env, url) {
  if (!env.IG_PAGE_TOKEN || !env.IG_USER_ID) return json({ ok: false, error: "ig not configured" }, 503);
  const limit = Math.min(25, +(url.searchParams.get("limit") || 10));
  try {
    const r = await fetch(igG + env.IG_USER_ID + "/media?fields=id,media_type,media_product_type,timestamp,permalink,caption&limit=" + limit + "&access_token=" + env.IG_PAGE_TOKEN);
    const j = await r.json().catch(() => ({}));
    // 22 Dec 2026 (owner via main): media_product_type is FEED for every feed item, carousel or single
    // image, so a carousel read as a plain photo. media_type is the field that tells them apart.
    return json({ ok: r.ok, status: r.status, media: (j.data || []).map((m) => ({ id: m.id, type: m.media_type || m.media_product_type, product_type: m.media_product_type || null, at: m.timestamp, url: m.permalink, caption: String(m.caption || "").slice(0, 90) })), error: j.error?.message });
  } catch (e) { return json({ ok: false, error: String(e && e.message) }, 502); }
}
// Live Instagram stories on the account (id, time, permalink) - used to confirm a story
// really went up, and to find duplicates when a publish retried.
async function handleIgStories(env) {
  try {
    if (!env.IG_PAGE_TOKEN || !env.IG_USER_ID) return json({ ok: false, error: "ig not configured" }, 503);
    const r = await fetch(igG + env.IG_USER_ID + "/stories?fields=id,media_type,timestamp,permalink,media_url&access_token=" + env.IG_PAGE_TOKEN);
    const j = await r.json().catch(() => ({}));
    return json({ ok: r.ok, status: r.status, stories: j.data || [], error: j.error?.message });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 500); }
}
// Read-only Instagram insights: reach and views for the newest posts. Nothing is created, posted or changed.
// The Instagram agent has no other way to read reach/views, and this endpoint must never touch publishing.
// Metric names differ by API version and by media product type, so a few metric sets are tried per item and
// the set that answered is reported next to the numbers.
async function handleIgInsights(env, url, req) {
  if (!env.IG_PAGE_TOKEN || !env.IG_USER_ID) return json({ ok: false, error: "ig not configured" }, 503);
  const limit = Math.max(1, Math.min(10, +(url.searchParams.get("limit") || 8)));
  const T = env.IG_PAGE_TOKEN, U = env.IG_USER_ID;
  const acct = await (await fetch(`${igG}${U}?fields=username,followers_count,media_count&access_token=${T}`)).json().catch(() => ({}));
  if (acct.error) return json({ ok: false, error: "account read failed", detail: String(acct.error.message || "").slice(0, 200), code: acct.error.code ?? null }, 502);
  const media = await (await fetch(`${igG}${U}/media?fields=id,timestamp,caption,media_type,media_product_type,permalink&limit=${limit}&access_token=${T}`)).json().catch(() => ({}));
  if (!Array.isArray(media.data)) return json({ ok: false, error: "media read failed", detail: String(media.error?.message || "").slice(0, 200), code: media.error?.code ?? null }, 502);
  // `views` only exists from v22 on, and which metrics a media item answers depends on its product type,
  // so one probe on the newest item picks the version and metric set that work, and every other item
  // reuses that answer instead of burning a dozen calls each.
  const INS_VERSIONS = ["v25.0", "v24.0", "v23.0", "v22.0", "v21.0"];
  // Names differ by version: this app answers reels with `impressions, reach, replies, saved, likes,
  // comments, shares, total` and refuses `saves`, `plays` and `total_interactions`. Views only exists on
  // the newer versions, so the newest version that answers wins.
  const METRIC_SETS = [
    "reach,views,likes,comments,shares,saved",
    "reach,plays,likes,comments,shares,saved",
    "reach,video_views,likes,comments,shares,saved",
    "reach,likes,comments,shares,saved",
    "reach",
  ];
  const insightQuery = async (v, set, id) =>
    fetch(`https://graph.facebook.com/${v}/${id}/insights?metric=${set}&access_token=${T}`).then((x) => x.json()).catch(() => null);
  let chosen = null, probeErr = null;
  const probeTried = [];
  if (media.data.length) {
    for (const set of METRIC_SETS) {
      for (const v of INS_VERSIONS) {
        const r = await insightQuery(v, set, media.data[0].id);
        if (r && Array.isArray(r.data)) { chosen = { v, set }; break; }
        probeErr = (r && r.error && r.error.message) || "no data";
        probeTried.push(v + " " + set + ": " + String(probeErr).slice(0, 120));
      }
      if (chosen) break;
    }
  }
  const PER_METRIC = ["reach", "views", "likes", "comments", "shares", "saved", "total_interactions"];
  const pickValue = (d) => {
    const raw = (d.values && d.values[0] && d.values[0].value !== undefined) ? d.values[0].value
      : (d.total_value && d.total_value.value !== undefined ? d.total_value.value : null);
    return (raw === null || raw === undefined) ? null : ((typeof raw === "object") ? raw : +raw);
  };
  const one = async (m) => {
    const out = { id: m.id, timestamp: m.timestamp, media_type: m.media_type, media_product_type: m.media_product_type || null, permalink: m.permalink || null, caption: String(m.caption || "").slice(0, 90), reach: null, views: null, likes: null, comments: null, shares: null, saved: null, interactions: null, metrics: {}, metric_set: null, api_version: null, error: null };
    let lastErr = null;
    const r = chosen ? await insightQuery(chosen.v, chosen.set, m.id) : null;
    if (r && Array.isArray(r.data)) {
      out.metric_set = chosen.set; out.api_version = chosen.v;
      for (const d of r.data) { const v = pickValue(d); if (v !== null) out.metrics[d.name] = v; }
    } else {
      lastErr = (r && r.error && r.error.message) || "no data";
      // A carousel or a story can refuse one metric that a reel answers, and a refused metric must not
      // cost the post every other number: ask for each metric on its own and leave the refused ones null.
      const v = (chosen && chosen.v) || INS_VERSIONS[0];
      out.metric_set = "per-metric"; out.api_version = v;
      for (const name of PER_METRIC) {
        const rr = await insightQuery(v, name, m.id);
        if (rr && Array.isArray(rr.data) && rr.data.length) { const val = pickValue(rr.data[0]); if (val !== null) out.metrics[name] = val; }
      }
    }
    out.reach = out.metrics.reach ?? null;
    out.views = out.metrics.views ?? out.metrics.plays ?? out.metrics.video_views ?? null;
    out.likes = out.metrics.likes ?? null;
    out.comments = out.metrics.comments ?? null;
    out.shares = out.metrics.shares ?? null;
    out.saved = out.metrics.saved ?? out.metrics.saves ?? null;
    out.saves = out.saved;
    const eng = ["likes", "comments", "shares", "saved"].reduce((a, k) => a + (typeof out.metrics[k] === "number" ? out.metrics[k] : 0), 0);
    out.interactions = out.metrics.total_interactions ?? out.metrics.total ?? (out.likes === null && out.comments === null && out.shares === null && out.saved === null ? null : eng);
    if (!Object.keys(out.metrics).length) out.error = String(lastErr || "no metrics returned").slice(0, 160);
    return out;
  };
  const posts = await Promise.all(media.data.map(one));
  const sum = (k) => posts.reduce((a, p) => a + (typeof p[k] === "number" ? p[k] : 0), 0);
  const missing = posts.filter((p) => p.reach === null && p.views === null).length;
  const out = {
    ok: true,
    read_only: true,
    username: acct.username || null,
    followers: acct.followers_count ?? null,
    media_count: acct.media_count ?? null,
    count: posts.length,
    totals: { reach: sum("reach"), views: sum("views"), likes: sum("likes"), comments: sum("comments"), shares: sum("shares"), saved: sum("saved") },
    metric_set: chosen ? chosen.set : null,
    api_version: chosen ? chosen.v : null,
    probe_errors: probeTried.length ? probeTried.slice(-12) : undefined,
    posts,
    at: new Date().toISOString(),
  };
  if (posts.length && missing === posts.length) {
    // every item came back empty: almost always the token lacks instagram_manage_insights
    out.ok = false;
    out.error = "insights unavailable on this token";
    out.detail = String(probeErr || "").slice(0, 200);
    out.hint = "needs the instagram_manage_insights permission on a token that belongs to a user with a role on the IG account";
  }
  return jsonCors(req, out);
}
// One Instagram + Facebook story for a trend-desk article. Max 3 stories per Cairo day.
// Every step reports its own failure: a thrown exception here used to surface as a
// bare Cloudflare 1101 with no clue which call died (13 Dec 2026).
async function handleIgStory(env, req) {
  try { return await igStoryBody(env, req); }
  catch (e) { return json({ ok: false, error: String(e && e.message || e), step: 'uncaught' }, 500); }
}
async function igStoryBody(env, req) {
  const body = await req.json().catch(() => ({}));
  const imageUrl = String(body.image_url || "");
  const articleUrl = String(body.url || "");
  if (!imageUrl) return json({ ok: false, error: "image_url required" }, 400);
  if (!env.IG_PAGE_TOKEN || !env.IG_USER_ID) return json({ ok: false, error: "ig not configured" }, 503);
  const { date, min } = cairoNow();
  const dry = body.dry === true;
  const force = body.force === true; // explicit repost: skip the per-article dedupe
  // 19 Dec 2026 (owner via main): this card is the 13:30 story. It used to post any time between 07:00 and
  // 23:00 and put a story at 10:33 straight after the 09:00 one, no matter what the MEDIA windows said.
  if (!dry && (min < 13 * 60 + 30 || min > 14 * 60)) return json({ ok: true, skipped: "outside the 13:30-14:00 Cairo story window" });
  if (!dry && !force && (await igStoryRecent(env))) return json({ ok: true, skipped: "a story went out in the last " + STORY_GAP_MIN + " minutes" });
  const capKey = "igstory:" + date;
  const posted = Number((await stGet(env, capKey)) || 0);
  if (posted >= 3) return json({ ok: true, skipped: "daily cap (3)" });
  if (!force && articleUrl && (await stGet(env, "igstory:u:" + articleUrl))) return json({ ok: true, skipped: "already posted" });
  const res = { ok: false, image_url: imageUrl, url: articleUrl };
  const c = await postJson(igG + env.IG_USER_ID + "/media", { image_url: imageUrl, media_type: "STORIES", access_token: env.IG_PAGE_TOKEN });
  if (!c.id) res.ig_error = c.error?.message || "container error";
  else {
    const st = await igStatus(env, c.id);
    res.ig_status = st;
    if (dry) { res.ok = st === "FINISHED"; res.dry = true; return json(res); }
    if (st !== "FINISHED") res.ig_error = "not ready: " + st;
    else {
      let p = {};
      try { p = await postJson(igG + env.IG_USER_ID + "/media_publish", { creation_id: c.id, access_token: env.IG_PAGE_TOKEN }); }
      catch (e) { res.ig_error = "publish threw: " + e.message; }
      if (p.id) { res.ig_media_id = p.id; res.ok = true; } else res.ig_error = res.ig_error || p.error?.message || "publish error";
    }
  }
  if (env.FB_PAGE_TOKEN && env.FB_PAGE_ID) {
    try {
      const ph = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/photos`, { url: imageUrl, published: "false", access_token: env.FB_PAGE_TOKEN });
      if (!ph.id) res.fb_error = ph.error?.message || "fb upload error";
      else {
        const st = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/photo_stories`, { photo_id: ph.id, access_token: env.FB_PAGE_TOKEN });
        if (st.success || st.post_id) res.fb_story = st.post_id || "ok"; else res.fb_error = st.error?.message || "fb story error";
      }
    } catch (e) { res.fb_error = e.message; }
  }
  if (res.ok) {
    await kvPut(env, capKey, String(posted + 1), { expirationTtl: 172800 });
    if (articleUrl) await kvPut(env, "igstory:u:" + articleUrl, "1", { expirationTtl: 172800 });
    await kvPut(env, "igstory-last", JSON.stringify({ ...res, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 14 });
  }
  return json(res, res.ok ? 200 : 502);
}
// Telegram evening digest: top 5 of the day's carousel stories (notification ON; article posts are silent)
async function postTgDigest(env, date) {
  const key = "tgdigest:" + date;
  if (await stGet(env, key)) return { ok: true, skipped: "already posted" };
  const mr = await fetch(`${env.SITE}/carousel/${date}/meta.json?c=${Date.now()}`);
  if (!mr.ok) return { ok: false, error: "meta not live" };
  const meta = await mr.json();
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const items = (meta.stories || []).slice(0, 5);
  if (items.length < 3) return { ok: false, error: "too few stories" };
  const text = `<b>🗞 أهم ${items.length} أخبار التقنية اليوم</b>\n\n` + items.map((s, i) => `${i + 1}. <a href="${s.url}">${esc(s.title)}</a>`).join("\n\n") + `\n\n🌐 ${env.SITE}`;
  // 21 Dec 2026 (owner via main): the marker used to be written after the post, so once the daily KV
  // write limit was reached nothing recorded the post and the next tick sent the same digest again
  // (channel posts 140 and 146 were one digest twice). Arm the marker first: no record, no post.
  if (!(await kvPut(env, key, "pending", { expirationTtl: 172800 }, "high"))) return { ok: false, error: "state not writable" };
  let r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text, parse_mode: "HTML", disable_web_page_preview: true });
  if (!r?.ok) r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text: plainOf(text), disable_web_page_preview: true });
  if (!r?.ok) { try { await stDel(env, key); } catch (e) {} return { ok: false, error: "telegram error", detail: r?.description }; }
  await kvPut(env, key, String(r.result?.message_id || 1), { expirationTtl: 172800 });
  await kvPut(env, "tgdigest-last", JSON.stringify({ date, ok: true, message_id: r.result?.message_id || 1, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 14 });
  return { ok: true, message_id: r.result?.message_id };
}
async function handleTgDigest(env, req) {
  const body = await req.json().catch(() => ({}));
  const date = String(body.date || "");
  if (date !== cairoNow().date) return json({ ok: false, error: "date is not today (Cairo)" }, 400);
  const out = await postTgDigest(env, date);
  if (out.ok) return json(out);
  return json(out, out.error === "meta not live" ? 404 : out.error === "too few stories" ? 422 : 502);
}
// Weekly phone-price post on the Telegram channel: Thursday 19:00-21:00 Cairo, once per week. Reads the site's own
// dated price data (no store names). Up to 10 models: the best sellers first with their Egypt price (a single price
// when the stores agree, a range otherwise), then any model that only has Gulf ranges. A model is never dropped for
// having one price instead of a range.
const PRICE_CUR = { EG: "جنيه", SA: "ريال", AE: "درهم" };
const PRICE_CTRY = { EG: "مصر", SA: "السعودية", AE: "الإمارات" };
const PRICE_POST_MAX = 10;   // models per post
const PRICE_BEST_MAX = 8;    // leave room for the models that only have Gulf ranges
const priceNameKey = (brand, name) => {
  let t = String(name || "").toLowerCase();
  const b = String(brand || "").toLowerCase().trim();
  if (b && t.startsWith(b)) t = t.slice(b.length);
  return t.replace(/[^a-z0-9]/g, "");
};
function buildPhonePriceText(models, prices, best, site) {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const n = (x) => Number(x).toLocaleString("en-US");
  const list = Array.isArray(models) ? models : (models.models || []);
  const pm = (prices && prices.models) || {};
  const byBs = new Map(), byName = new Map();
  for (const m of list) {
    if (m.bs_key) byBs.set(String(m.bs_key).toLowerCase(), m);
    const nk = priceNameKey(m.brand, m.name_en);
    if (nk && !byName.has(nk)) byName.set(nk, m);
  }
  const blocks = [], seen = new Set();
  const gulf = (pr) => ["SA", "AE"].filter((c) => pr && pr[c] && pr[c].min && pr[c].max)
    .map((c) => `${PRICE_CTRY[c]}: ${n(pr[c].min)} - ${n(pr[c].max)} ${PRICE_CUR[c]}`);
  const push = (nameAr, slug, lines) => {
    if (!nameAr || !lines.length || blocks.length >= PRICE_POST_MAX) return;
    blocks.push({ nameAr, slug, lines });
  };
  // 1) best sellers: Egypt price from the daily table, plus Gulf ranges when the model also has them
  for (const it of ((best && best.items) || [])) {
    if (blocks.length >= PRICE_BEST_MAX) break;
    if (!it || !it.name_ar) continue;
    if (it.cond === "used") continue;   // used/refurbished ranges never go into the weekly post
    const lo = Number(it.low || it.avg || it.high || 0), hi = Number(it.high || it.avg || it.low || 0);
    if (!lo || !hi) continue;
    const m = byBs.get(String(it.key || "").toLowerCase()) || byName.get(priceNameKey(it.brand, it.name_en)) || null;
    const nk = priceNameKey(it.brand, it.name_en) || String(it.key || it.name_ar).toLowerCase();
    if (seen.has(nk)) continue;
    seen.add(nk);
    const lines = [lo === hi ? `مصر: ${n(lo)} جنيه` : `مصر: ${n(lo)} - ${n(hi)} جنيه`];
    if (m) lines.push(...gulf(pm[m.slug]));
    push(it.name_ar, m ? m.slug : null, lines);
  }
  // 2) models that only have Gulf ranges (kept so the post never loses the Saudi/UAE prices).
  // When the same model is also in the daily Egypt table, its Egypt price goes first.
  const egByKey = new Map();
  for (const it of ((best && best.items) || [])) {
    const nk = priceNameKey(it.brand, it.name_en); if (!nk) continue;
    const lo = Number(it.low || it.avg || it.high || 0), hi = Number(it.high || it.avg || it.low || 0);
    if (lo && hi) egByKey.set(nk, [lo, hi]);
  }
  for (const m of list) {
    if (blocks.length >= PRICE_POST_MAX) break;
    const pr = pm[m.slug]; if (!pr) continue;
    const nk = priceNameKey(m.brand, m.name_en) || String(m.slug).toLowerCase();
    if (seen.has(nk)) continue;
    const lines = [];
    const eg = egByKey.get(nk);
    if (eg) lines.push(eg[0] === eg[1] ? `مصر: ${n(eg[0])} جنيه` : `مصر: ${n(eg[0])} - ${n(eg[1])} جنيه`);
    lines.push(...gulf(pr));
    if (!lines.length) continue;
    seen.add(nk);
    push(m.name_ar, m.slug, lines);
  }
  if (blocks.length < 4) return null;
  const body = blocks.map((b) => `📱 ` + (b.slug ? `<a href="${site}/phones/${b.slug}/">${esc(b.nameAr)}</a>` : esc(b.nameAr)) + `\n` + b.lines.join("\n")).join("\n\n");
  return `<b>💰 أسعار الهواتف الأسبوع ده</b>\nأكثر الموبايلات مبيعًا ومدى أسعارها (آخر تحديث ${prices.as_of}):\n\n` + body + `\n\nالأسعار تقريبية وبتتغير، والتفاصيل والمقارنات: ${site}/prices/`;
}
// Loads the three public price files and builds the weekly post text (shared by the Thursday job and the preview).
async function pricePostText(env) {
  const [pr, md, bs] = await Promise.all([
    fetch(`${env.SITE}/data/phones/prices.json?c=${Date.now()}`),
    fetch(`${env.SITE}/data/phones/models.json?c=${Date.now()}`),
    fetch(`${env.SITE}/data/phones/best-sellers.json?c=${Date.now()}`).catch(() => null),
  ]);
  if (!pr.ok || !md.ok) return { error: "data not live" };
  const prices = await pr.json(), models = await md.json();
  const best = bs && bs.ok ? await bs.json().catch(() => null) : null;
  const asOf = [prices.as_of, best && best.as_of].filter(Boolean).sort().pop();
  if (!asOf || (Date.now() - Date.parse(asOf + "T00:00:00Z")) > 4 * 86400000) return { stale: true, as_of: asOf };
  const text = buildPhonePriceText(models, prices, best, env.SITE);
  return { text, as_of: prices.as_of, best_as_of: best && best.as_of, models: text ? (text.match(/📱/g) || []).length : 0 };
}
async function weeklyPhonePrices(env) {
  const { date, min } = cairoNow();
  if (new Date(date + "T12:00:00Z").getUTCDay() !== 4 || min < 19 * 60 || min >= 21 * 60) return { skipped: "outside slot" };
  const key = "phoneweek:" + date;
  if (await stGet(env, key)) return { skipped: "posted" };
  const d = await pricePostText(env);
  if (d.error) return d;
  if (d.stale) return { skipped: "prices stale", as_of: d.as_of };
  if (!d.text) return { skipped: "too few prices" };
  const r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text: d.text, parse_mode: "HTML", disable_web_page_preview: true });
  if (!r?.ok) return { error: "telegram", detail: r?.description };
  await kvPut(env, key, String(r.result?.message_id || 1), { expirationTtl: 60 * 60 * 24 * 8 });
  return { ok: true, message_id: r.result?.message_id, models: d.models };
}
// cron: start the carousel workflow from 20:30 Cairo if today's carousel is not posted (retries every ~30 min, max 3 runs, until 22:30)
async function igCarouselCron(env) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  const { date, min } = cairoNow();
  if (min < IG_SLOT_MIN || min > 22 * 60 + 30) return { skipped: "outside slot" };
  if (await stGet(env, "igcar:" + date)) return { skipped: "posted" };
  const dk = "igcar-disp:" + date, d = JSON.parse((await stGet(env, dk)) || '{"n":0,"t":0}');
  if (d.n >= 3 || Date.now() - d.t < 28 * 60000) return { skipped: "wait", n: d.n };
  const repo = "OsamaELfeky567/techdosenews";
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/carousel.yml/dispatches`, { method: "POST", headers: { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" }, body: JSON.stringify({ ref: "main" }) });
  await kvPut(env, dk, JSON.stringify({ n: d.n + 1, t: Date.now() }), { expirationTtl: 172800 });
  if (r.status !== 204) await kvPut(env, "igcar-last", JSON.stringify({ date, ok: false, error: "dispatch " + r.status, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 14 });
  return { dispatched: r.status, n: d.n + 1 };
}


// cron: the Telegram daily digest, once per Cairo day, built from the day's carousel meta.
// The carousel workflow posts it right after the carousel; this is the safety net for a day that workflow did
// not run (GitHub's own cron is dead in this repo). The marker makes a second post impossible, and the 6-minute
// wait after the carousel lets the workflow's own call go first.
async function tgDigestCron(env) {
  const { date, min } = cairoNow();
  if (min < 20 * 60 + 45 || min > 23 * 60 + 20) return { skipped: "outside slot" };
  if (await stGet(env, "tgdigest:" + date)) return { skipped: "posted" };
  const car = JSON.parse((await stGet(env, "igcar-last")) || "null");
  if (!car || car.date !== date || !car.ok) return { skipped: "carousel not posted" };
  if (car.at && Date.now() - Date.parse(car.at) < 6 * 60000) return { skipped: "waiting for the workflow" };
  const r = await postTgDigest(env, date);
  return r.ok ? { posted: r.message_id || true } : { error: r.error, detail: r.detail };
}

// ---- Daily Reels and Stories (built by .github/workflows/news-video.yml, stored in KV, posted to IG/FB/Telegram). ----
// kinds: evening (21:30 Reel + Telegram), midday (12:30 Reel, every day except Mon/Fri), am (09:00 story), noon (13:30 story), pm (17:00 story), tease (21:40 story).
// Week coverage widened 11 Dec (owner): Friday morning story, Saturday afternoon story, and a light midday Reel on Wed+Sat. A slot with no fresh story renders nothing at all, so the gap stays empty rather than carrying a weak post.
// The licensed music track lives in KV ("music-news-intro") and is only handed to the workflow with a one-day HMAC token, so it is never a public file.
const MEDIA = {
  // 20 Dec 2026 23:54 (owner via main, from the Instagram agent): ten posts a day - three reels (10:00,
  // 13:00 and the 21:05 evening brief), the 20:30 carousel, and six stories. Only reels, the carousel and
  // stories: no plain feed photos (their reach measured 0-2 against 109 for reels).
  // The 45-minute rule between any two posts moved three story times off the requested grid: 13:30 sat 30
  // minutes after the 13:00 reel, 19:30 collided with the 20:30 carousel, and 21:45 sat 28 minutes before
  // the evening reel. They are 13:50, 17:45 and 19:15 so every gap is at least 45 minutes.
  reel10: { type: "reel", from: 10 * 60, to: 10 * 60 + 40, days: [0, 1, 2, 3, 4, 5, 6] },
  reel13: { type: "reel", from: 13 * 60, to: 13 * 60 + 40, days: [0, 1, 2, 3, 4, 5, 6] },
  evening: { type: "reel", from: 21 * 60 + 5, to: 23 * 60 + 15, days: [0, 1, 2, 3, 4, 6], tg: true },
  weekly: { type: "reel", from: 21 * 60 + 5, to: 23 * 60 + 15, days: [5], tg: true },
  midday: { type: "reel", from: 12 * 60 + 30, to: 15 * 60, days: [] },
  am: { type: "story", from: 9 * 60, to: 9 * 60 + 30, days: [0, 1, 2, 3, 4, 5, 6] },
  s11: { type: "story", from: 11 * 60, to: 11 * 60 + 30, days: [0, 1, 2, 3, 4, 5, 6] },
  noon: { type: "story", from: 13 * 60 + 50, to: 14 * 60 + 20, days: [0, 1, 2, 3, 4, 5, 6] },
  s16: { type: "story", from: 16 * 60, to: 16 * 60 + 30, days: [0, 1, 2, 3, 4, 5, 6] },
  s19: { type: "story", from: 17 * 60 + 45, to: 18 * 60 + 15, days: [0, 1, 2, 3, 4, 5, 6] },
  tease: { type: "story", from: 19 * 60 + 15, to: 19 * 60 + 45, days: [0, 1, 2, 3, 4, 5, 6] },
};
const cairoDow = () => ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 })[new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", weekday: "short" }).format(new Date())];
async function vidToken(env, date, kind) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.BROADCAST_SECRET + ":vid"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(date + ":" + kind)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}
async function vidAuth(env, url) {
  const d = url.searchParams.get("date") || "", kind = url.searchParams.get("kind") || "evening", t = url.searchParams.get("t") || "";
  return MEDIA[kind] && d === cairoNow().date && t === (await vidToken(env, d, kind)) ? { date: d, kind } : null;
}
async function handleVideoStore(env, req, url) {
  const a = await vidAuth(env, url);
  if (!a) return json({ ok: false, error: "bad token or date" }, 403);
  const { date, kind } = a;
  if (url.pathname === "/music") { const m = await env.SUBS.get("music-news-intro", { type: "stream" }); return m ? new Response(m, { headers: { "content-type": "audio/mpeg" } }) : json({ ok: false, error: "no music" }, 404); }
  if (url.pathname === "/videoupload") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength < 30000 || buf.byteLength > 24 * 1024 * 1024) return json({ ok: false, error: "bad size", size: buf.byteLength }, 422);
    // 21 Dec 2026: this answered ok:true even when the KV write failed (the daily write limit), so the
    // workflow logged a successful upload and then /videopost said "media not uploaded" three times.
    const stored = await kvPut(env, `media:${date}:${kind}`, buf, { expirationTtl: 60 * 60 * 24 * 400 }, "high");
    if (!stored) return json({ ok: false, error: "storage write failed", size: buf.byteLength }, 503);
    return json({ ok: true, size: buf.byteLength });
  }
  if (url.pathname === "/videocover") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength < 5000 || buf.byteLength > 2 * 1024 * 1024) return json({ ok: false, error: "bad size" }, 422);
    const stored = await kvPut(env, `cover:${date}:${kind}`, buf, { expirationTtl: 60 * 60 * 24 * 400 }, "high");
    if (!stored) return json({ ok: false, error: "storage write failed" }, 503);
    return json({ ok: true });
  }
  if (url.pathname === "/videometa") {
    const b = await req.json().catch(() => ({}));
    const stored = await kvPut(env, `mmeta:${date}:${kind}`, JSON.stringify({ caption: String(b.caption || "").slice(0, 2000), stories: (b.stories || []).slice(0, 6) }), { expirationTtl: 60 * 60 * 24 * 400 }, "high");
    if (!stored) return json({ ok: false, error: "storage write failed" }, 503);
    return json({ ok: true });
  }
  return json({ ok: false }, 404);
}
// ---- Media storage fallback (owner via main, 21 Dec 2026) ------------------------------------------
// The KV free tier's daily write limit kills every upload from about 16:30 Cairo, so half a day's slots
// had no media at all. A failed KV write now falls back to a GitHub release asset (no KV write, no money)
// and the worker serves it from there under the same /v/ path, so Instagram, Telegram and TikTok cannot
// tell the difference. The workflow uploads the asset; this side only reads it.
const GH_MEDIA = "https://github.com/OsamaELfeky567/techdosenews/releases/download";
function ghMediaUrl(date, kind, ext) { return GH_MEDIA + "/media-" + String(date).slice(0, 4) + "/" + date + "-" + kind + "." + ext; }
async function ghMediaExists(url) { try { const r = await fetch(url, { method: "HEAD" }); return r.ok; } catch (e) { return false; } }
async function ghMediaServe(url, fallbackType, req) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    if (!buf || buf.byteLength < 1000) return null;
    const res = mediaResponse(buf, req, fallbackType);
    res.headers.set("x-media-source", "github");
    return res;
  } catch (e) { return null; }
}
// A stored buffer goes out with the type its own bytes say, not the extension the caller asked for: a story
// slot stores a JPEG, so /v/latest-tease.mp4 used to answer image bytes labelled video/mp4.
function mediaType(buf) { return buf && buf.byteLength > 2 && new Uint8Array(buf)[0] === 0xFF && new Uint8Array(buf)[1] === 0xD8 ? "image/jpeg" : "video/mp4"; }
function mediaResponse(buf, req, fallback) {
  const type = mediaType(buf) || fallback;
  return new Response(req && req.method === "HEAD" ? null : buf, { headers: { "content-type": type, "content-length": String(buf.byteLength), "cache-control": "no-store" } });
}
async function handleMediaFile(env, url, req) {
  let m = url.pathname.match(/^\/c\/(\d{4}-\d{2}-\d{2})-(\w+)\.jpg$/);
  if (m) {
    const v = await env.SUBS.get(`cover:${m[1]}:${m[2]}`, { type: "arrayBuffer" });
    if (v) return mediaResponse(v, req, "image/jpeg");
    const g = await ghMediaServe(ghMediaUrl(m[1], m[2], "cover.jpg"), "image/jpeg", req);
    if (g) return g;
    return new Response("not found", { status: 404 });
  }
  // 21 Dec 2026 (for the TikTok agent, via main): a date in the URL means the platform has to be handed a new
  // link every day, and a stale link is indistinguishable from a broken one. /v/latest-<kind>.mp4 serves the
  // newest stored media for that kind (today, then up to two days back) without a new KV write per day.
  m = url.pathname.match(/^\/v\/latest-(\w+)\.(mp4|jpg)$/);
  if (m) {
    const kind = m[1], wantMp4 = m[2] === "mp4";
    for (let i = 0; i < 3; i++) {
      const d = new Date(Date.now() + 2 * 3600e3 - i * 86400e3).toISOString().slice(0, 10);
      let v = await env.SUBS.get(`media:${d}:${kind}`, { type: "arrayBuffer" });
      if (!v) {
        const g = await ghMediaServe(ghMediaUrl(d, kind, wantMp4 ? "mp4" : "jpg"), wantMp4 ? "video/mp4" : "image/jpeg", req);
        if (g) { g.headers.set("x-media-date", d); return g; }
        continue;
      }
      const r = mediaResponse(v, req, wantMp4 ? "video/mp4" : "image/jpeg");
      r.headers.set("x-media-date", d);
      return r;
    }
    return new Response("not found", { status: 404 });
  }
  m = url.pathname.match(/^\/v\/(\d{4}-\d{2}-\d{2})-(\w+)\.(mp4|jpg)$/);
  if (m) {
    const v = await env.SUBS.get(`media:${m[1]}:${m[2]}`, { type: "arrayBuffer" });
    if (v) return mediaResponse(v, req, m[3] === "mp4" ? "video/mp4" : "image/jpeg");
    const other = m[3] === "mp4" ? "jpg" : "mp4";
    const g = await ghMediaServe(ghMediaUrl(m[1], m[2], m[3]), "video/mp4", req) || await ghMediaServe(ghMediaUrl(m[1], m[2], other), "image/jpeg", req);
    if (g) return g;
    return new Response("not found", { status: 404 });
  }
  m = url.pathname.match(/^\/vmeta\/(\d{4}-\d{2}-\d{2})\/(\w+)$/);
  if (m) { const v = await stGet(env, `mmeta:${m[1]}:${m[2]}`); if (!v) return new Response("not found", { status: 404 }); return new Response(v, { headers: { "content-type": "application/json" } }); }
  return new Response("not found", { status: 404 });
}
// Narration proxy: streams the mp3 from the audio-<year> release tag with the right content type
// and passes Range through so seeking works. Cached at the edge for a day.
const AUDIO_UPSTREAM = "https://github.com/OsamaELfeky567/techdosenews/releases/download";
async function handleAudioProxy(req, url) {
  const name = url.pathname.slice("/audio/".length);
  if (!/^[A-Za-z0-9._-]+\.mp3$/.test(name)) return new Response("bad name", { status: 400 });
  const year = new Date().getUTCFullYear();
  const range = req.headers.get("range") || "";
  for (const tag of [`audio-${year}`, `audio-${year - 1}`, `audio-${year + 1}`]) {
    const up = await fetch(`${AUDIO_UPSTREAM}/${tag}/${name}`, { headers: range ? { range } : {}, redirect: "follow" });
    if (up.status === 404) continue;
    if (up.status !== 200 && up.status !== 206) return new Response("upstream " + up.status, { status: 502 });
    const h = new Headers({ "content-type": "audio/mpeg", "accept-ranges": "bytes", "cache-control": "public, max-age=86400" });
    for (const k of ["content-length", "content-range", "etag", "last-modified"]) { const v = up.headers.get(k); if (v) h.set(k, v); }
    return new Response(req.method === "HEAD" ? null : up.body, { status: up.status, headers: h });
  }
  return new Response("not found", { status: 404 });
}
async function igPublishMedia(env, params, res) {
  const c = await postJson(igG + env.IG_USER_ID + "/media", { ...params, access_token: env.IG_PAGE_TOKEN });
  if (!c.id) { res.ig_error = c.error?.message || "container"; return; }
  let st = "";
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 4000)); const s = await (await fetch(igG + c.id + "?fields=status_code,status&access_token=" + env.IG_PAGE_TOKEN)).json().catch(() => ({})); st = s.status_code; if (st === "FINISHED" || st === "ERROR" || st === "EXPIRED") { res.ig_status = s.status; break; } }
  if (st !== "FINISHED") { res.ig_error = "not ready " + st; return; }
  const p = await postJson(igG + env.IG_USER_ID + "/media_publish", { creation_id: c.id, access_token: env.IG_PAGE_TOKEN });
  if (p.id) { res.ig = p.id; delete res.ig_error; try { res.ig_permalink = (await (await fetch(igG + p.id + "?fields=permalink&access_token=" + env.IG_PAGE_TOKEN)).json()).permalink; } catch {} } else res.ig_error = p.error?.message || "publish";
}
// Upload + finish + cover for one reel id. Runs for a fresh id and for a resumed one, so a retry
// after a partial success finishes the same video instead of starting another (20 Dec 2026).
async function publishReelMedia(env, id, caption, mediaUrl, date, kind) {
  try {
    const up = await (await fetch(`https://rupload.facebook.com/video-upload/v21.0/${id}`, { method: "POST", headers: { Authorization: "OAuth " + env.FB_PAGE_TOKEN, file_url: mediaUrl } })).json().catch(() => ({}));
    if (!up.success) return { ok: false, error: "upload " + JSON.stringify(up).slice(0, 120) };
    await new Promise((r) => setTimeout(r, 15000));
    const f = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "finish", video_id: id, video_state: "PUBLISHED", description: caption, access_token: env.FB_PAGE_TOKEN });
    if (!f.success) return { ok: false, error: f.error?.message || "finish" };
    let cover;
    try {
      const cv = await env.SUBS.get(`cover:${date}:${kind}`, { type: "arrayBuffer" });
      if (cv) {
        await new Promise((r) => setTimeout(r, 8000));
        const fd = new FormData();
        fd.append("source", new Blob([cv], { type: "image/jpeg" }), "cover.jpg");
        fd.append("is_preferred", "true");
        fd.append("access_token", env.FB_PAGE_TOKEN);
        const tr = await (await fetch(`${igG}${id}/thumbnails`, { method: "POST", body: fd })).json().catch(() => ({}));
        cover = tr.success ? "ok" : (tr.error?.message || "fail").slice(0, 80);
      }
    } catch (e) { cover = "err"; }
    return { ok: true, cover };
  } catch (e) { return { ok: false, error: String(e.message).slice(0, 150) }; }
}

// Look for a video already on the page with the same caption, so an attempt whose reply was lost is
// adopted instead of being posted twice (20 Dec 2026).
async function fbFindVideoByCaption(env, caption) {
  const head = String(caption || "").trim().slice(0, 40);
  if (!head) return null;
  try {
    const r = await (await fetch(`${igG}${env.FB_PAGE_ID}/videos?fields=id,created_time,description&limit=15&access_token=${env.FB_PAGE_TOKEN}`)).json();
    for (const v of r.data || []) {
      const age = (Date.now() - Date.parse(v.created_time)) / 60000;
      if (!(age <= 60)) continue;
      if (String(v.description || "").trim().slice(0, 40) === head) return { id: v.id, created_time: v.created_time };
    }
  } catch (e) {}
  return null;
}

async function handleVideoPost(env, req) {
  const body = await req.json().catch(() => ({}));
  const date = String(body.date || ""), kind = String(body.kind || "evening"), cfg = MEDIA[kind];
  if (!cfg) return json({ ok: false, error: "bad kind" }, 400);
  if (date !== cairoNow().date) return json({ ok: false, error: "date is not today (Cairo)" }, 400);
  const key = `mpost:${date}:${kind}`;
  const res = JSON.parse((await stGet(env, key)) || "{}");
  let mraw = await stGet(env, `mmeta:${date}:${kind}`);
  if (!mraw) { try { const r = await fetch(ghMediaUrl(date, kind, "json")); if (r.ok) mraw = await r.text(); } catch (e) {} }
  const hasMedia = (await env.SUBS.get(`media:${date}:${kind}`, { type: "stream" }))
    || await ghMediaExists(ghMediaUrl(date, kind, "mp4")) || await ghMediaExists(ghMediaUrl(date, kind, "jpg"));
  if (!mraw || !hasMedia) return json({ ok: false, error: "media not uploaded" }, 404);
  const meta = JSON.parse(mraw), W = "https://td-bot.td-arabi.workers.dev";
  const isReel = cfg.type === "reel", mediaUrl = `${W}/v/${date}-${kind}.${isReel ? "mp4" : "jpg"}`;
  const save = () => kvPut(env, key, JSON.stringify(res), { expirationTtl: 60 * 60 * 24 * 14 });
  // Instagram
  if (!res.ig && env.IG_PAGE_TOKEN) {
    // the trend-desk card may have covered this slot a few minutes ago; one story per slot, not two
    if (!isReel && (await igStoryRecent(env))) res.ig_skipped = "a story went out in the last " + STORY_GAP_MIN + " minutes";
    else {
      try { await igPublishMedia(env, isReel ? { media_type: "REELS", video_url: mediaUrl, ...((await env.SUBS.get(`cover:${date}:${kind}`, { type: "stream" })) ? { cover_url: `${W}/c/${date}-${kind}.jpg` } : { thumb_offset: 4000 }), caption: meta.caption, share_to_feed: true } : { media_type: "STORIES", image_url: mediaUrl }, res); } catch (e) { res.ig_error = String(e.message).slice(0, 150); }
      if (!isReel && res.ig) await kvPut(env, "igstory:last", JSON.stringify({ at: Date.now(), source: "slot:" + kind, id: res.ig }), { expirationTtl: 60 * 60 * 24 * 3 });
    }
    await save();
  }
  // Facebook (idempotent: one video per slot, a retry resumes instead of creating another)
  if (!res.fb && env.FB_PAGE_TOKEN) {
    try {
      const ensured = await ensureFbVideo({
        store: env.SUBS, date, kind, caption: meta.caption || "",
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        verify: (cap) => fbFindVideoByCaption(env, cap),
        create: isReel
          ? async ({ onId }) => {
              const st = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "start", access_token: env.FB_PAGE_TOKEN });
              if (!st.video_id) return { definite: !!st.error, error: st.error?.message || "start" };
              await onId(st.video_id);
              return { id: st.video_id };
            }
          : async ({ onId }) => {
              const ph = await postJson(`${igG}${env.FB_PAGE_ID}/photos`, { url: mediaUrl, published: false, access_token: env.FB_PAGE_TOKEN });
              if (!ph.id) return { definite: !!ph.error, error: ph.error?.message || "photo" };
              await onId(ph.id);
              return { id: ph.id };
            },
      });
      // A slot whose earlier create may have landed is left deferred for review, never recreated.
      if (ensured.deferred) { res.fb_deferred = true; res.fb_error = "deferred for review: " + ensured.reason; }
      else if (ensured.error) { res.fb_error = ensured.error; if (ensured.definite) res.fb_definite = true; }
      else if (ensured.needs_review) { res.fb_needs_review = true; res.fb_how = ensured.how; }
      if (ensured.deferred || ensured.error) { /* nothing to finish */ }
      else if (isReel) {
        const fin = await publishReelMedia(env, ensured.id, meta.caption, mediaUrl, date, kind);
        if (fin.ok) { res.fb = ensured.id; res.fb_how = ensured.how; if (fin.cover) res.fb_cover = fin.cover; delete res.fb_error; }
        else { res.fb_pending = ensured.id; res.fb_error = fin.error; }
      } else {
        const s = await postJson(`${igG}${env.FB_PAGE_ID}/photo_stories`, { photo_id: ensured.id, access_token: env.FB_PAGE_TOKEN });
        if (s.success || s.post_id) { res.fb = s.post_id || ensured.id; res.fb_how = ensured.how; delete res.fb_error; }
        else res.fb_error = s.error?.message || "story";
      }
    } catch (e) { res.fb_error = String(e.message).slice(0, 150); }
    await save();
  }
  // Telegram channel (evening Reel only)
  if (cfg.tg && !res.tg) {
    // 21 Dec 2026 (owner via main): three copies of the same evening brief (142, 143, 145) came from the
    // workflow retrying /videopost while the "posted" record could not be written to KV. Arm a marker
    // first: when the state cannot be recorded the post is skipped, never repeated.
    const tgPrev = await stGet(env, `tgvid:${date}:${kind}`).catch(() => null);
    const tgArm = tgPrev ? null : await kvPut(env, `tgvid:${date}:${kind}`, "pending", { expirationTtl: 60 * 60 * 24 * 3 }, "high");
    if (tgPrev) res.tg_skipped = "already posted (marker)";
    else if (!tgArm) res.tg_skipped = "state not writable (KV)";
    else try {
      const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const capHead = "<b>🎧 نشرة التقنية المسائية</b>";
      const capTail = "🌐 " + env.SITE + "\n\nMusic: \"News Intro\" by \"Wavelayers\" Licensed free through RouteNote Licensing";
      // 21 Dec 2026 (owner via main): Telegram sends no referrer, so channel visits counted as "direct".
      // Every story link in the brief carries UTM tags too.
      const tgUtm = (u) => {
        try { const x = new URL(String(u)); x.searchParams.set("utm_source", "telegram"); x.searchParams.set("utm_medium", "social"); x.searchParams.set("utm_campaign", "brief"); return x.toString(); }
        catch (e) { return String(u); }
      };
      const capLines = (meta.stories || []).map((s, i) => `${i + 1}. <a href="${esc(tgUtm(s.url))}">${esc(s.title)}</a>`);
      const cap = capText(capHead, capLines, capTail, 1024);
      let r = await tg(env, "sendVideo", { chat_id: env.CHANNEL, video: mediaUrl, caption: cap, parse_mode: "HTML", supports_streaming: true });
      if (!r?.ok) r = await tg(env, "sendVideo", { chat_id: env.CHANNEL, video: mediaUrl, caption: plainOf(cap).slice(0, 1024), supports_streaming: true });
      if (r?.ok) res.tg = r.result?.message_id || 1;
      else { res.tg_error = r?.description || "tg"; try { await stDel(env, `tgvid:${date}:${kind}`); } catch (e) {} }
    } catch (e) { res.tg_error = String(e.message).slice(0, 150); }
    await save();
  }
  res.at = new Date().toISOString();
  await save();
  await kvPut(env, "vid-last:" + kind, JSON.stringify({ date, ...res }), { expirationTtl: 60 * 60 * 24 * 14 });
  return json({ ok: !!(res.ig || res.fb || res.ig_skipped), ...res });
}
async function mediaCron(env) {
  if (!env.GH_DISPATCH_TOKEN || !env.BROADCAST_SECRET) return { skipped: "no token" };
  const { date, min } = cairoNow(), dow = cairoDow(), out = {};
  for (const [kind, cfg] of Object.entries(MEDIA)) {
    if (!cfg.days.includes(dow) || min < cfg.from || min > cfg.to) continue;
    const done = JSON.parse((await stGet(env, `mpost:${date}:${kind}`)) || "{}");
    if (done.ig || done.fb) { out[kind] = "posted"; continue; }
    if (cfg.after) { const afters = Array.isArray(cfg.after) ? cfg.after : [cfg.after]; let ready = false; for (const a of afters) { const pre = JSON.parse((await stGet(env, `mpost:${date}:${a}`)) || "{}"); if (pre.ig || pre.fb) { ready = true; break; } } if (!ready) { out[kind] = "waiting for " + afters.join(" or "); continue; } }
    // 21 Dec 2026: the "posted" record lives in KV, and when the daily write limit is reached it cannot be
    // written - so this loop re-dispatched the same evening brief every 14 minutes and Instagram got it three
    // times in half an hour. The media itself is the reliable signal: if it exists (KV or the GitHub release
    // the fallback writes), the slot has already been produced and is not dispatched again.
    const mediaThere = !!(await env.SUBS.get(`media:${date}:${kind}`, { type: "stream" }))
      || await ghMediaExists(ghMediaUrl(date, kind, "mp4")) || await ghMediaExists(ghMediaUrl(date, kind, "jpg"));
    if (mediaThere) { out[kind] = "media already stored"; continue; }
    const dk = `mdisp:${date}:${kind}`, d = JSON.parse((await stGet(env, dk)) || '{"n":0,"t":0}');
    // a slot that missed because the story pool was one short should go out as soon as the next
    // article lands, not 28 minutes later (12 Dec: the third story published 12s after an attempt).
    if (d.n >= 10 || Date.now() - d.t < 10 * 60000) { out[kind] = "wait " + d.n; continue; }
    const r = await fetch(`https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/news-video.yml/dispatches`, { method: "POST", headers: { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" }, body: JSON.stringify({ ref: "main", inputs: { token: await vidToken(env, date, kind), date, kind } }) });
    await kvPut(env, dk, JSON.stringify({ n: d.n + 1, t: Date.now() }), { expirationTtl: 172800 });
    if (r.status !== 204) await kvPut(env, "vid-last:" + kind, JSON.stringify({ date, ok: false, error: "dispatch " + r.status, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 14 });
    out[kind] = "dispatched " + r.status;
  }
  return out;
}

// ---- Telegram channel auto-post (same safety rules as /fbpost) ----
async function handleTgPost(env, req) {
  const body = await req.json().catch(() => ({}));
  const link = String(body.url || "");
  if (!link.startsWith(env.SITE + "/news/") || link.length > 300) return json({ ok: false, error: "bad url" }, 400);
  const key = "tgpost:" + link;
  if (await stGet(env, key)) return json({ ok: true, skipped: "already posted" });
  // every article also becomes the latest push payload, and the push goes out here (one article, one push)
  try {
    const pg = await fetch(link, { headers: { "user-agent": "td-arabi-push" } });
    if (pg.ok) {
      const h = await pg.text();
      const t = (h.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) || [])[1] || '';
      if (t) await kvPut(env, "push:latest", JSON.stringify({ title: t.replace(/&amp;/g, '&').replace(/&quot;/g, '"'), url: link, at: new Date().toISOString() }), { expirationTtl: 86400 * 7 });
    }
  } catch (e) {}
  try { const pr = await pushSend(env); console.log('push:', JSON.stringify(pr)); } catch (e) { console.log('push failed:', e.message); }
  const pub = await publicLive(env, link, "td-arabi-tg-poster");
  if (!pub.live) { const q = await queueDeferred(env, "tg", link); return json({ ok: false, error: "page not live yet", status: pub.status || null, retry: true, queued: q }, 409); }
  const page = await pageHtml(env, link, "td-arabi-tg-poster");
  if (!page.ok) return json({ ok: false, error: "page not live", status: page.status || null, via: page.via }, 404);
  const html = page.html;
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const title = metaOf(html, "og:title"), desc = metaOf(html, "og:description"), img = metaOf(html, "og:image");
  // Same rule on Telegram (owner via main, 18 Dec 2026): the og:description is a template shared by
  // every price article, so the channel post carries the headline, the link and the site line only.
  const tgReason = captionReason({ saves: metaOf(html, "td:saves"), category: metaOf(html, "td:category"), egypt: /مصر/.test(String(desc || "")) });
  // Owner via main, 21 Dec 2026: the headline opens the post - no promotional line above it.
  // 21 Dec 2026 (owner via main): Telegram strips the referrer, so every visit from the channel landed in
  // StatCounter as "direct" and our most important source was invisible. The posted link now carries UTM
  // tags; the dedupe key above stays the clean URL.
  const tgLink = (() => {
    try {
      const u = new URL(link);
      u.searchParams.set("utm_source", "telegram");
      u.searchParams.set("utm_medium", "social");
      u.searchParams.set("utm_campaign", "article");
      return u.toString();
    } catch (e) { return link; }
  })();
  const text = `<b>${esc(title)}</b>\n\n${esc(tgReason)}\n\n🔗 ${tgLink}\n\n📘 فيسبوك: https://www.facebook.com/tdarabi\n🌐 الموقع: ${env.SITE}`;
  let r = img && !/og-image\.png$/.test(img) ? await tg(env, "sendPhoto", { chat_id: env.CHANNEL, photo: img, caption: text, parse_mode: "HTML", disable_notification: true }) : null;
  if (!r?.ok) r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text, parse_mode: "HTML", disable_notification: true });
  if (!r?.ok) r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text: plainOf(text), disable_notification: true });
  if (!r?.ok) return json({ ok: false, error: "telegram error", detail: r?.description }, 502);
  await kvPut(env, key, String(r.result?.message_id || 1), { expirationTtl: 60 * 60 * 24 * 90 });
  return json({ ok: true, message_id: r.result?.message_id });
}




// ---------- new-section announcement: channel + Facebook page + Instagram ----------
// Guarded without a secret: the section id must exist in the site's own /data/sections.json and its
// announcement window (announce_at .. +3 days) must be open. Each section posts once (KV marker).
// Only the page/business accounts are used - never a personal profile, never a DM broadcast.
async function handleAnnounce(env, req) {
  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").slice(0, 40);
  if (!id) return json({ ok: false, error: "id required" }, 400);
  const only = String(body.only || "").split(",").map((x) => x.trim()).filter(Boolean); // retry one network without re-posting the others
  const key = "ann:" + id;
  const prev = await stGet(env, key);
  if (prev && !only.length) return json({ ok: true, skipped: "already announced", at: prev });
  const sr = await fetch(`${env.SITE}/data/sections.json?ts=${Date.now()}`, { headers: { "user-agent": "td-arabi-announcer" } });
  if (!sr.ok) return json({ ok: false, error: "sections.json not readable", status: sr.status }, 502);
  const data = await sr.json().catch(() => ({}));
  const sec = (data.sections || []).find((x) => x && x.id === id);
  if (!sec) return json({ ok: false, error: "unknown section" }, 404);
  const t0 = Date.parse(sec.announce_at || "");
  const now = Date.now();
  if (!t0 || now < t0 || now > t0 + 3 * 864e5) return json({ ok: false, error: "announcement window closed" }, 409);
  const link = String(sec.url || "");
  if (!link.startsWith("/")) return json({ ok: false, error: "bad section url" }, 400);
  const full = env.SITE + link;
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const title = String(sec.title_ar || "").slice(0, 200), desc = String(sec.desc_ar || "").slice(0, 400);
  const image = env.SITE + "/img/og-image.png";
  const out = {};

  // Telegram channel
  const want = (t) => !only.length || only.includes(t);
  const text = `<b>${esc(title)}</b>\n\n${esc(desc)}\n\n🔗 ${full}\n\n📘 فيسبوك: https://www.facebook.com/tdarabi\n🌐 الموقع: ${env.SITE}`;
  if (want("telegram")) {
    let r = await tg(env, "sendPhoto", { chat_id: env.CHANNEL, photo: image, caption: text, parse_mode: "HTML", disable_notification: true });
    if (!r?.ok) r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text, parse_mode: "HTML", disable_notification: true });
    if (!r?.ok) r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text: plainOf(text), disable_notification: true });
    out.telegram = r?.ok ? { ok: true, message_id: r.result?.message_id } : { ok: false, error: r?.description };
  }

  // Facebook page (page token only)
  if (want("facebook") && env.FB_PAGE_TOKEN && env.FB_PAGE_ID) {
    const f = await postJson(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/feed`, { message: `${title}\n\n${desc}`, link: full, access_token: env.FB_PAGE_TOKEN });
    out.facebook = f.id ? { ok: true, id: f.id } : { ok: false, error: f.error?.message };
  } else if (want("facebook")) out.facebook = { ok: false, error: "fb not configured" };

  // Instagram (image required by the API)
  if (want("instagram") && env.IG_PAGE_TOKEN && env.IG_USER_ID) {
    const caption = `${title}\n\n${desc}\n\nالتفاصيل: ${full}`.slice(0, 2000);
    const c = await postJson(igG + env.IG_USER_ID + "/media", { image_url: image, caption, access_token: env.IG_PAGE_TOKEN });
    if (!c.id) out.instagram = { ok: false, error: c.error?.message };
    else {
      const st = await igStatus(env, c.id);
      if (st !== "FINISHED") out.instagram = { ok: false, error: "container not ready", status: st };
      else {
        const pub = await postJson(igG + env.IG_USER_ID + "/media_publish", { creation_id: c.id, access_token: env.IG_PAGE_TOKEN });
        out.instagram = pub.id ? { ok: true, id: pub.id } : { ok: false, error: pub.error?.message };
      }
    }
  } else if (want("instagram")) out.instagram = { ok: false, error: "ig not configured" };

  const anyOk = !!(out.telegram?.ok || out.facebook?.ok || out.instagram?.ok);
  if (anyOk) await kvPut(env, key, new Date().toISOString(), { expirationTtl: 60 * 60 * 24 * 365 });
  return json({ ok: anyOk, section: id, ...out });
}

// ---------- daily free / open-source tools post (Facebook page + Telegram channel) ----------
async function dailyTools(env, force) {
  const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t) => cairo.find((p) => p.type === t).value;
  const day = `${g("year")}-${g("month")}-${g("day")}`, hour = +g("hour");
  const dkey = "daily:" + day;
  if (!force && (hour < 19 || (await stGet(env, dkey)))) return { skipped: true };
  if (await stGet(env, dkey)) return { skipped: "already posted" };
  const poolRes = await fetch(env.SITE + "/data/daily-tools.json?c=" + Date.now());
  if (!poolRes.ok) return { error: "pool unavailable" };
  const pool = await poolRes.json();
  const n0 = Math.floor(Date.now() / 86400000), picks = [];
  for (let i = 0; i < pool.length && picks.length < 3; i++) {
    const t = pool[(n0 * 3 + i) % pool.length];
    try {
      const gh = await fetch("https://api.github.com/repos/" + t.repo, { headers: { "user-agent": "td-arabi-daily" } });
      if (gh.ok) { const j = await gh.json(); if (j.archived) continue; }
      const u = await fetch(t.url, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0" } });
      if (u.status === 404 || u.status >= 500) continue;
      picks.push(t);
    } catch { /* skip tools that cannot be verified */ }
  }
  if (picks.length < 3) return { error: "not enough verified tools" };
  const text = "🛠 أدوات مجانية ومفتوحة المصدر النهارده:\n" + picks.map((t) => `• ${t.name}: ${t.desc}. ${t.url}`).join("\n") + "\nأدوات ببلاش على تيليجرام كمان: " + env.SITE + "/free-tools/";
  const res = { day, tools: picks.map((t) => t.name) };
  // Telegram channel
  const r = await tg(env, "sendMessage", { chat_id: env.CHANNEL, text, disable_web_page_preview: true });
  res.telegram = !!r?.ok;
  // Facebook page: counts in the 4 posts/day cap
  const dayKey = "fbday:" + day, dayCount = +(await stGet(env, dayKey) || 0);
  if (env.FB_PAGE_TOKEN && dayCount < 4) {
    const f = await fetch(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/feed`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: text, link: env.SITE + "/free-tools/", access_token: env.FB_PAGE_TOKEN }) });
    const fj = await f.json().catch(() => ({}));
    res.facebook = !!fj.id;
    if (fj.id) { await kvPut(env, dayKey, String(dayCount + 1), { expirationTtl: 172800 }); await kvPut(env, "fblast", String(Date.now()), { expirationTtl: 172800 }); }
  }
  if (res.telegram || res.facebook) await kvPut(env, dkey, JSON.stringify(res), { expirationTtl: 172800 });
  return res;
}


// ---------- self-dispatch: starts the article workflow when GitHub's own cron has not (needs GH_DISPATCH_TOKEN secret) ----------
// minMin must stay below the cron's own tick (14 minutes apart here): a gate equal to the wanted interval
// makes every other tick skip and doubles the real interval.
// Paced dispatch for generate.yml (20 Dec 2026, owner via main): the same six-article cap, spread across
// 07:00-21:00 instead of landing before noon. A slot that publishes nothing does not advance the count,
// so the next tick retries it. Generation and the workflow are untouched.
// Cairo minute of the newest article published today (null when today has none yet).
function newestTodayMinute(idx, todayCairo) {
  let best = null;
  for (const a of idx || []) {
    if (!a || !a.date) continue;
    const m = cairoMinute(a.date);
    if (countToday([a], todayCairo) !== 1) continue;
    if (best === null || m > best) best = m;
  }
  return best;
}

async function readArticleIndex() {
  // Two tries with a fresh cache-buster. Returning null (not []) is what keeps a failed read from being
  // mistaken for an empty day: run 752 was dispatched at 20:34Z after the cap was reached for exactly that.
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(RAWREPO + "data/articles/index.json?t=" + Date.now() + "-" + i, { headers: { "user-agent": "td-bot" }, cf: { cacheTtl: 0 } });
      if (!r.ok) continue;
      const j = await r.json().catch(() => null);
      if (Array.isArray(j) && j.length) return j;
    } catch (e) { /* try again */ }
  }
  return null;
}

// GitHub's own cron is dead in this repo (the same reason the article dispatcher exists), so the batch
// committer is dispatched from here. 21 Dec 2026 (owner via main): commit-batch.yml is the single point where
// everything publishes, and it must never depend on a schedule that does not fire.
// ---------- batch landing report (owner via main, 21 Dec 2026) ----------
// The 45-minute "nothing was pushed" alarm is blind when the pushes succeed empty: on 21 Dec every producer
// committed locally, stage-changes.sh then diffed a clean tree, uploaded no artifact, and an article logged
// "published" while its page stayed 404. commit-batch.mjs POSTs its numbers here after every run, so
// "applied patches but committed nothing" and "a patch did not apply" reach the owner. A pre-fix run's patch
// reverted this once - if /batchlog starts answering 404, that is what happened.
async function handleBatchReport(env, req) {
  let b = {};
  try { b = await req.json(); } catch (e) {}
  const row = {
    t: new Date().toISOString(),
    applied: Number(b.applied || 0),
    failed: Number(b.failed || 0),
    files: Number(b.files || 0),
    committed: !!b.committed,
    head: b.head || null,
    error: b.error ? String(b.error).slice(0, 160) : null,
  };
  // 21 Dec 2026: with the KV daily write limit reached this threw and answered 500, so the batch looked
  // like it had failed although it had already pushed. Answer 200 with stored:false instead.
  let stored = true;
  try {
    const hist = JSON.parse((await stGet(env, "batch-log")) || "[]");
    hist.unshift(row);
    await kvPut(env, "batch-log", JSON.stringify(hist.slice(0, 20)), { expirationTtl: 7 * 86400 }, "mid");
    await kvPut(env, "batch-last", JSON.stringify(row), { expirationTtl: 7 * 86400 }, "mid");
  } catch (e) { stored = false; console.log("batch report not stored:", e && e.message); }
  // 21 Dec 2026 (owner via main): these alerts reached the owner's own chat five times overnight, which is
  // not acceptable - a technical alert is the operator's, not his. Nothing is sent from here any more; the
  // row is kept in KV and read by the monitors, which report to main.
  const empty = row.applied > 0 && !row.committed && !row.error;
  const applyFail = row.failed > 0;
  if (empty || applyFail) {
    console.log("batch guard (no message sent): " + JSON.stringify(row));
    await kvPut(env, "batch-last-bad", JSON.stringify(row), { expirationTtl: 3 * 86400 });
  }
  return json({ ok: true, stored, row });
}

// Owner via main, 21 Dec 2026: figures-pick.yml is scheduled for Monday 06:23Z (08:23 Cairo) and GitHub's own
// cron never fires in this repo, so the worker owns it. Once per Cairo Monday, at or after 08:23, and never a
// second time that day. It only writes the candidate file - nothing is published from here.
async function figuresDispatch(env) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  try {
    const now = new Date(Date.now() + 2 * 3600e3);      // Cairo wall clock
    const day = now.toISOString().slice(0, 10);
    if (now.getUTCDay() !== 1) return { skipped: "not monday" };
    const hhmm = now.getUTCHours() * 100 + now.getUTCMinutes();
    if (hhmm < 823) return { skipped: "before 08:23 Cairo" };
    const key = "figpick:" + day;
    if (await stGet(env, key)) return { skipped: "already dispatched today" };
    const r = await fetch(`https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/figures-pick.yml/dispatches`, {
      method: "POST",
      headers: { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" },
      body: JSON.stringify({ ref: "main" }),
    });
    if (r.status === 204) await kvPut(env, key, new Date().toISOString(), { expirationTtl: 8 * 86400 });
    return { dispatched: r.status, day };
  } catch (e) { return { error: String((e && e.message) || e).slice(0, 120) }; }
}

async function batchDispatch(env) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  const k = "batch-disp";
  const last = Number((await stGet(env, k)) || 0);
  if (Date.now() - last < 10 * 60000) return { skipped: "recent", ago_min: Math.round((Date.now() - last) / 60000) };
  await kvPut(env, k, String(Date.now()), { expirationTtl: 172800 });
  const r = await fetch(`https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/commit-batch.yml/dispatches`, {
    method: "POST",
    headers: { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" },
    body: JSON.stringify({ ref: "main" }),
  });
  return { dispatched: r.status };
}

async function pacedDispatch(env) {
  try {
    const { date, min } = cairoNow();
    const idx = await readArticleIndex();
    const count = countToday(idx, date);
    const newestMinute = newestTodayMinute(idx, date);
    const age = newestAgeMinutes(idx);
    const p = pace({ minute: min, indexOk: idx !== null, newestMinute, newestAgeMin: age });
    if (!p.allow) return { skipped: p.reason, count, minute: min, age };
    // Pool fallback (owner, 20 Dec 23:54): when nothing new has landed for a while, ask the trend desk for
    // fresh candidates instead of just waiting. Rate-limited so it cannot spin.
    let trend = null;
    if (p.wantTrend && env.GH_DISPATCH_TOKEN) {
      const k = "trend-dispatch";
      const last = Number((await stGet(env, k)) || 0);
      if (Date.now() - last > 45 * 60000) {
        await kvPut(env, k, String(Date.now()), { expirationTtl: 172800 });
        trend = await autoDispatch(env, "trend-desk.yml", 0).catch((e) => ({ error: String(e && e.message) }));
      }
    }
    return Object.assign({ pace: { age, count, wantTrend: p.wantTrend }, trend }, await autoDispatch(env, "generate.yml", 30));
  } catch (e) { return { error: String((e && e.message) || e).slice(0, 120) }; }
}

// Owner via main, 21 Dec 2026: two producer runs 72 seconds apart lost an article. The GitHub runs list
// lags a fresh dispatch, so "is a run active" missed the second one; a KV lock written at dispatch time is
// the only thing both dispatchers see immediately (this worker's cron and the keeper).
const GEN_LOCK_MIN = 9;
async function genLockAge(env) {
  try {
    const v = await stGet(env, "gen:lock");
    if (!v) return null;
    const age = (Date.now() - Number(v)) / 60000;
    return age < GEN_LOCK_MIN ? Math.max(0, Math.round(age)) : null;
  } catch (e) { return null; }
}
async function genLockSet(env) {
  try { await kvPut(env, "gen:lock", String(Date.now()), { expirationTtl: 1800 }); } catch (e) {}
}
async function autoDispatch(env, wf = "generate.yml", minMin = 28) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  if (wf === "generate.yml") { const held = await genLockAge(env); if (held !== null) return { skipped: "producer lock held", lock_age_min: held }; }
  const repo = "OsamaELfeky567/techdosenews", H = { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" };
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/runs?per_page=1`, { headers: H });
  if (!r.ok) return { error: "runs " + r.status };
  const run = (await r.json()).workflow_runs?.[0];
  // Owner via main, 21 Dec 2026: two producer runs 12 minutes apart lost an article - the second run's patch
  // replaced the first run's index and the first article's page was never pushed. One producer at a time:
  // while a run is queued or running, or while a patch is still waiting to be committed, nothing new starts.
  if (wf === "generate.yml" && run && ["queued", "in_progress", "pending", "waiting", "requested"].includes(run.status)) {
    return { skipped: "a producer run is still active", run: run.id, status: run.status };
  }
  if (wf === "generate.yml") {
    try {
      const ar = await fetch(`https://api.github.com/repos/${repo}/actions/artifacts?per_page=20`, { headers: H });
      if (ar.ok) {
        const arts = (await ar.json()).artifacts || [];
        // Owner via main, 21 Dec 2026: this guard starved publishing - ANY producer's patch (a price rebuild,
        // a narration) blocked the article generator, and the site went 60+ minutes with no article while the
        // generator kept being told "a patch is waiting". A patch younger than 12 minutes is really waiting;
        // anything older has missed its batch window, and generating wins.
        // Owner via main, 21 Dec 2026 (second time today): the guard still starved publishing, because the
        // phone-price, narration and probe producers all upload pending-changes too, so "a patch is waiting" was
        // almost always true. Only OUR OWN waiting patch - one whose run is generate.yml - can hold the generator.
        const candidates = arts.filter((x) => x.name === "pending-changes" && !x.expired && Date.now() - Date.parse(x.created_at) < 30 * 60000);
        let ownWaiting = 0;
        for (const art of candidates.slice(0, 6)) {
          const runId = art.workflow_run && art.workflow_run.id;
          if (!runId) continue;
          try {
            const rr = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}`, { headers: H });
            if (!rr.ok) continue;
            const jr = await rr.json();
            if (/generate/i.test(String(jr.name || jr.path || ""))) ownWaiting++;
          } catch (e) {}
        }
        if (ownWaiting) return { skipped: "an earlier generate patch is waiting for the batch committer", artifacts: ownWaiting };
      }
    } catch (e) {}
  }
  // A run that ended as ai_failed was spent on a temporary 429 / "high demand", not on a real miss:
  // retry it in ~12 minutes instead of waiting for the next 40-minute tick (owner via main, 17 Dec 2026).
  let min = minMin;
  if (wf === "generate.yml" && run && run.status === "completed") {
    try {
      const rr = await fetch(`https://raw.githubusercontent.com/${repo}/main/.run/result.json?t=${Date.now()}`, { headers: { "user-agent": "td-bot" } });
      if (rr.ok) { const j = await rr.json(); if (j && j.status === "ai_failed") min = Math.min(min, 12); }
    } catch (e) {}
  }
  // Owner via main, 19 Dec 2026: publishing must never stop for more than an hour. A run that ended without
  // an article (no candidate passed the gates) is retried on the next tick instead of waiting out the cadence.
  // The published index is the judge, not the run's own status: only a new article clears the retry.
  // Hard limits on that retry (owner via main, same day): at most once an hour, one candidate, and only while
  // at least 60 calls of the day's pool are left - an empty run costs ~29, so retrying every tick would burn
  // the rest of the day and leave nothing for tomorrow's morning.
  let force = false;
  if (wf === "generate.yml" && run && run.status === "completed") {
    try {
      const ar = await fetch(RAWREPO + "data/articles/index.json?t=" + Date.now(), { headers: { "user-agent": "td-bot" } });
      if (ar.ok) {
        const idx = await ar.json();
        const newest = (Array.isArray(idx) ? idx : []).reduce((m, a) => { const t = Date.parse(a.date || ""); return t > m ? t : m; }, 0);
        force = !!(newest && (Date.now() - newest) / 60000 > 55);
      }
    } catch (e) {}
  }
  if (force) {
    const lastForce = JSON.parse((await stGet(env, "gen:force:at")) || "null");
    if (lastForce && Date.now() - lastForce < 60 * 60000) force = false;
  }
  if (force) {
    try {
      const b = await (await fetch(RAWREPO + "data/ai-budget.json?t=" + Date.now(), { headers: { "user-agent": "td-bot" } })).json();
      const todayCairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
      const used = b && b.day === todayCairo ? +(b.calls || 0) : 0;
      const left = (+((b && b.budget) || 600)) - used;
      if (!(left >= 60)) force = false;
    } catch (e) { force = false; }
  }
  if (force) {
    min = 0;
    await kvPut(env, "gen:force:at", String(Date.now()), { expirationTtl: 7200 });
  }
  if (run && (Date.now() - new Date(run.created_at).getTime() < min * 60000 || run.status !== "completed")) return { skipped: "recent run", min };
  const d = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
    method: "POST", headers: H,
    body: JSON.stringify(force ? { ref: "main", inputs: { max_try: "1" } } : { ref: "main" }),
  });
  if (wf === "generate.yml" && (d.status === 204 || d.status === 201)) await genLockSet(env);
  return { dispatched: d.status, forced: force || undefined };
}

// ---------- pipeline guard: a workflow that keeps failing must be visible in the same hour ----------
// 11 Dec 2026: one bad character in generate.yml (a colon inside a step name) made 30 runs fail in a row
// and the site was dark for two and a half hours, with nothing telling anyone. This checks the last four
// generate.yml runs on every cron tick and DMs the owner one alert (at most once an hour) when three or
// more of them failed. It never dispatches and never changes the workflow.
async function pipelineGuard(env) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  const repo = "OsamaELfeky567/techdosenews";
  const H = { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" };
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/generate.yml/runs?per_page=4`, { headers: H });
  if (!r.ok) return { error: "runs " + r.status };
  const runs = (await r.json()).workflow_runs || [];
  if (!runs.length) return { skipped: "no runs" };
  const fails = runs.filter(x => x.conclusion === "failure");
  if (fails.length < 3) return { ok: true, fails: fails.length };
  const key = "pipeline-alert-at";
  const last = await stGet(env, key);
  if (last && Date.now() - Date.parse(last) < 3600e3) return { ok: false, fails: fails.length, alerted: "recent" };
  const text = "⚠️ خط النشر واقع: آخر " + runs.length + " لفات من generate.yml، منهم " + fails.length + " فاشلة.\n" +
    "آخر لفة فاشلة: #" + fails[0].run_number + " الساعة " + new Date(fails[0].created_at).toLocaleString("en-GB", { timeZone: "Africa/Cairo" }) + " (القاهرة)\n" +
    "افتح Actions وشوف الخطأ، والموقع مش بينشر طول ما ده شغال.";
  // 19 Dec 2026 (owner via main): this alert belongs to the owner, not to the channel. Four of them sat in
  // @TDArabi_News on 18-19 Dec where every subscriber could read them. It goes to the owner's own chat with
  // the bot - ALERT_CHAT (worker var) or the "alert-chat" KV key - and NEVER falls back to the channel.
  // 21 Dec 2026 (owner via main): a technical alert is the operator's, never the owner's. It is recorded for
  // the monitors to read and report to main; nothing is sent to his chat from here.
  await kvPut(env, key, new Date().toISOString(), { expirationTtl: 86400 });
  await kvPut(env, "pipeline-alert", JSON.stringify({ at: new Date().toISOString(), fails: fails.length, runs: runs.length, newest: fails[0].run_number, text }), { expirationTtl: 3 * 86400 });
  console.log("pipeline guard (no message sent): " + text.replace(/\n/g, " | "));
  return { ok: false, fails: fails.length, alerted: "recorded for the monitors", newest: fails[0].run_number };
}

// ---------- one-off, 19 Dec 2026: four pipeline alerts sat in the public channel ----------
// pipelineGuard posted them before it was moved to the owner's chat (743bdf9b), so 112-115 were readable by
// every subscriber. This runs once from the cron with the bot's own token: it stores the channel owner's
// chat as "alert-chat" (what pipelineGuard DMs), deletes those four, DMs the owner one line, and records the
// outcome under "leak-cleanup-v1" (read it at /alert-status). Idempotent: the KV key stops a second pass.
// One-time KV -> GitHub state migration (owner via main, 21 Dec 2026). Runs from the cron a few keys
// per tick, because a Worker invocation has a small subrequest budget and every state write is two or
// three GitHub calls. Media and reel blobs stay in KV; only state keys move.
async function stateMigrateStep(env) {
  if (!stOn(env)) return { skipped: "kv mode" };
  if (await stGet(env, "migrated:kv-to-gh")) return { skipped: "done" };
  const cur = await stGet(env, "migrate:cursor");
  let page;
  try { page = await env.SUBS.list({ cursor: cur || undefined, limit: 2 }); } catch (e) { return { error: "kv list failed" }; }
  let n = 0, kept = 0;
  for (const k of (page.keys || [])) {
    const name = k.name;
    if (/^(media:|cover:|reel:|music-|kvbudget)/.test(name)) continue;
    try {
      // 22 Dec 2026: KV stopped being written when the quota ran out, so its copy of a key can be older
      // than the one already in the shard. The migration copies what GitHub does not have and never
      // overwrites it - it wrote a stale batch-last over the live one and /batchlog went backwards.
      const shard = stShard(name);
      const have = await stReadShard(env, shard);
      if (have[name]) { kept++; continue; }
      const v = await env.SUBS.get(name);
      if (v !== null) { await stPut(env, name, v); n++; }
    } catch (e) {}
  }
  if (page.cursor) await stPut(env, "migrate:cursor", page.cursor);
  else { await stPut(env, "migrated:kv-to-gh", new Date().toISOString()); await stDel(env, "migrate:cursor"); }
  return { migrated: n, kept, more: !!page.cursor };
}
async function leakCleanup(env) {
  if (await stGet(env, "leak-cleanup-v1")) return { skipped: "done" };
  const out = { at: new Date().toISOString(), owner: null, deleted: [], dm: null };
  try {
    const a = await tg(env, "getChatAdministrators", { chat_id: env.CHANNEL });
    const list = (a && a.result) || [];
    const owner = list.find((x) => x.status === "creator") || list.find((x) => !x.user.is_bot);
    if (!owner) out.owner_error = (a && a.description) || "no owner in the admin list";
    for (const id of [112, 113, 114, 115]) {
      const d = await tg(env, "deleteMessage", { chat_id: env.CHANNEL, message_id: id });
      out.deleted.push({ id, ok: !!(d && d.ok), error: d && d.ok ? undefined : ((d && d.description) || "unknown") });
    }
    if (owner) {
      const chatId = String(owner.user.id);
      await kvPut(env, "alert-chat", chatId);
      out.owner = "set";
      const s = await tg(env, "sendMessage", {
        chat_id: chatId,
        text: "تنبيهات خط النشر بقت توصلك هنا في الشات ده بدل القناة العامة ✅\nوالتنبيهات القديمة اللي كانت في القناة اتشالت.",
        disable_web_page_preview: true,
      });
      out.dm = !!(s && s.ok);
      if (!out.dm) out.dm_error = (s && s.description) || "unknown";
    }
  } catch (e) { out.error = String((e && e.message) || e); }
  await kvPut(env, "leak-cleanup-v1", JSON.stringify(out), { expirationTtl: 60 * 60 * 24 * 30 });
  console.log("leak cleanup:", JSON.stringify(out));
  return out;
}

// ---------- layer 2: slot+15 dispatcher. Own cron trigger; dispatches only when the slot is empty ----------
// Publish slots come from data/slots.json in the repo, so the workflow and this worker can never drift apart
// again (11 Dec: the worker dispatched 04/09/13 while the workflow only accepted 05/11/17, and two slots a day
// were rejected as "outside the scheduled slots"). Falls back to the owner's list if the fetch fails.
const SLOT_FALLBACK = [4, 7, 9, 11, 13, 15, 17];
let slotCache = { at: 0, hours: SLOT_FALLBACK };
async function slotHours() {
  if (Date.now() - slotCache.at < 10 * 60e3) return slotCache.hours;
  try {
    const r = await fetch(RAWREPO + "data/slots.json?t=" + Date.now());
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j.article_slots_utc) && j.article_slots_utc.length) {
        slotCache = { at: Date.now(), hours: j.article_slots_utc.map(Number).filter(h => h >= 0 && h < 24) };
        return slotCache.hours;
      }
    }
  } catch (e) {}
  slotCache = { at: Date.now(), hours: slotCache.hours.length ? slotCache.hours : SLOT_FALLBACK };
  return slotCache.hours;
}
async function slotDispatch(env) {
  if (!env.GH_DISPATCH_TOKEN) return { skipped: "no token" };
  { const held = await genLockAge(env); if (held !== null) return { skipped: "producer lock held", lock_age_min: held }; }
  const repo = "OsamaELfeky567/techdosenews";
  const H = { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" };
  const now = Date.now();
  const d = new Date(now);
  const SLOT_HOURS_UTC = await slotHours();
  let slot = null;
  for (const h of SLOT_HOURS_UTC) { const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, 17); if (t <= now && (slot === null || t > slot)) slot = t; }
  if (slot === null) slot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - 1, 20, 17);
  const iso = new Date(slot).toISOString();
  const rec = async (o) => { try { await kvPut(env, "slot-dispatch-last", JSON.stringify(Object.assign({ slot: iso, at: new Date().toISOString() }, o)), { expirationTtl: 86400 }); } catch (e) {} return o; };
  const idx = await gj(RAWREPO + "data/articles/index.json?t=" + now);
  const arts = Array.isArray(idx) ? idx : [];
  const newest = arts.reduce((m, a) => Math.max(m, new Date(a.date).getTime() || 0), 0);
  if (newest >= slot - 5 * 60e3) return rec({ skipped: "slot already published" });
  const runs = await gj(`https://api.github.com/repos/${repo}/actions/workflows/generate.yml/runs?per_page=5`, { headers: H });
  const live = (runs?.workflow_runs || []).filter((r) => r.status !== "completed" && new Date(r.created_at).getTime() >= slot - 5 * 60e3);
  if (live.length) return rec({ skipped: "run already queued or running" });
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/generate.yml/dispatches`, { method: "POST", headers: H, body: JSON.stringify({ ref: "main", inputs: { via: "dispatcher" } }) });
  if (res.status === 204 || res.status === 201) await genLockSet(env);
  return rec({ dispatched: res.status });
}

// ---------- token health: how long the Meta tokens have left (needs FB_APP_ID + FB_APP_SECRET) ----------
// Sanitised on purpose: no token strings, no app id, no full scope list leave this endpoint.
async function tokenHealth(env) {
  const out = { checked_at: new Date().toISOString(), configured: !!(env.FB_APP_ID && env.FB_APP_SECRET), tokens: {} };
  if (!out.configured) { out.note = "FB_APP_ID/FB_APP_SECRET not set"; return out; }
  const appTok = env.FB_APP_ID + "|" + env.FB_APP_SECRET;
  const now = Math.floor(Date.now() / 1000);
  const need = { page: "pages_manage_posts", ig: "instagram_content_publish" };
  for (const name of ["page", "ig"]) {
    const tok = name === "page" ? env.FB_PAGE_TOKEN : env.IG_PAGE_TOKEN;
    if (!tok) { out.tokens[name] = { present: false }; continue; }
    let d = {};
    try {
      const r = await fetch("https://graph.facebook.com/v21.0/debug_token?input_token=" + encodeURIComponent(tok) + "&access_token=" + encodeURIComponent(appTok));
      d = (await r.json()).data || {};
    } catch (e) { out.tokens[name] = { present: true, valid: false, error: "debug failed" }; continue; }
    const exp = d.expires_at;
    out.tokens[name] = {
      present: true,
      valid: !!d.is_valid,
      type: d.type || null,
      expires_at: exp === undefined ? null : exp,
      days_left: exp === 0 ? "never" : (exp ? Math.round((exp - now) / 86400) : null),
      can_publish: Array.isArray(d.scopes) ? d.scopes.includes(need[name]) : null,
      error: d.error ? "invalid token" : null,
    };
  }
  return out;
}

// ---------- dashboard stats (aggregates only, refreshed by the cron; served at GET /stats) ----------
const RAWREPO = "https://raw.githubusercontent.com/OsamaELfeky567/techdosenews/main/";
const TGCHAT = "-1005865407809";
async function gj(url, init) { try { const r = await fetch(url, init); return r.ok ? await r.json() : null; } catch { return null; } }
async function gt(url) { try { const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } }); return r.ok ? await r.text() : null; } catch { return null; } }
function parseCsv(t) {
  const rows = (t || "").trim().split(/\r?\n/).map((l) => l.split(",").map((x) => x.replace(/^"|"$/g, "")));
  return rows.slice(1).filter((r) => r.length >= 5).map((r) => ({ date: r[1], pv: +r[2], sessions: +r[3], visitors: +r[4] }));
}
// ---------- referrer host counter (owner request 16 Dec 2026) ----------
// Host only: no path, no query, no IP, no cookie. One KV counter per day per host, 45-day expiry.
async function collectRefs(env) {
  const day = (offset = 0) => new Date(Date.now() + 2 * 3600e3 - offset * 864e5).toISOString().slice(0, 10);
  const days = [];
  for (let i = 0; i < 7; i++) days.push(day(i));
  const out = { window_days: 7, today: {}, ai_7d: {} };
  try {
    const list = await env.SUBS.list({ prefix: "ref:", limit: 1000 });
    for (const k of list.keys) {
      const parts = k.name.split(":");
      if (parts.length < 3) continue;
      const d = parts[1], host = parts.slice(2).join(":");
      if (!days.includes(d) || !AI_REF_HOSTS.includes(host)) continue;
      const n = +(await stGet(env, k.name)) || 0;
      out.ai_7d[host] = (out.ai_7d[host] || 0) + n;
      if (d === days[0]) out.today[host] = (out.today[host] || 0) + n;
    }
  } catch (e) { /* stats must never fail because of the counter */ }
  return out;
}
async function handleRef(env, req) {
  let host = "";
  try { const txt = (await req.text()).slice(0, 200); host = String((JSON.parse(txt) || {}).h || ""); } catch (e) { return jsonCors(req, { ok: false }, 400); }
  host = host.toLowerCase().replace(/^www\./, "").trim();
  if (!AI_REF_HOSTS.includes(host)) return jsonCors(req, { ok: true, skipped: 1 });
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const key = `ref:${day}:${host}`;
  try {
    const n = +(await stGet(env, key)) || 0;
    await kvPut(env, key, String(n + 1), { expirationTtl: 60 * 60 * 24 * 45 });
  } catch (e) { return jsonCors(req, { ok: false }, 200); }
  return jsonCors(req, { ok: true });
}
const AI_REF_HOSTS = ["chatgpt.com", "openai.com", "perplexity.ai", "copilot.microsoft.com", "gemini.google.com", "claude.ai"];
async function collectStats(env) {
  const now = Date.now(), out = { updated: new Date(now).toISOString().slice(0, 19) + "Z", notes: [] };
  const [idx, runs, gsc, base] = await Promise.all([
    gj(RAWREPO + "data/articles/index.json?t=" + now), gj("https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/generate.yml/runs?per_page=40", { headers: { "user-agent": "td-bot" } }),
    gj(RAWREPO + "data/gsc-status.json?t=" + now), gj(RAWREPO + "data/baseline/2026-11-26.json?t=" + now)]);
  const arts = Array.isArray(idx) ? idx : [];
  const ageH = (a) => (now - new Date(a.date).getTime()) / 36e5;
  const perDay = {}; for (const a of arts) perDay[a.date.slice(0, 10)] = (perDay[a.date.slice(0, 10)] || 0) + 1;
  // Audience number the owner asks for every day: devices that accepted web push (self-hosted, not
  // OneSignal - see the note above handlePushNotify). Read from the same counter /push/count serves.
  out.push = { subscribers: await pushSubCount(env), source: "self-hosted web push (live keys)" };
  out.site = { articles_total: arts.length, last_24h: arts.filter((a) => ageH(a) < 24).length, last_7d: arts.filter((a) => ageH(a) < 168).length,
    gaming_total: arts.filter((a) => a.category === "gaming").length, per_day: Object.fromEntries(Object.entries(perDay).sort().slice(-14)) };
  if (runs?.workflow_runs) {
    const r = runs.workflow_runs.filter((x) => now - new Date(x.created_at).getTime() < 864e5);
    Object.assign(out.site, { runs_24h: r.length, runs_ok_24h: r.filter((x) => x.conclusion === "success").length, runs_failed_24h: r.filter((x) => x.conclusion === "failure").length, last_run: r[0]?.created_at || null });
  }
  const cairo = new Date(now + 2 * 36e5), fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const tdy = cairo.toISOString().slice(0, 10), yst = new Date(cairo - 864e5).toISOString().slice(0, 10);
  const sm = (rows) => ({ pv: rows.reduce((a, x) => a + x.pv, 0), sessions: rows.reduce((a, x) => a + x.sessions, 0), visitors_sum: rows.reduce((a, x) => a + x.visitors, 0) });
  const prev = JSON.parse((await stGet(env, "stats:latest")) || "null") || {};
  try {
    const daily = parseCsv(await gt(`https://statcounter.com/p13370055/csv/stats/?download&granularity=daily&guest=1&graph-sig=${fmt(new Date(cairo - 29 * 864e5))}_${fmt(cairo)}`));
    if (!daily.length) throw new Error("empty statcounter csv");
    out.traffic = { source: "StatCounter (guest)", daily, today: sm(daily.filter((x) => x.date === tdy)), yesterday: sm(daily.filter((x) => x.date === yst)), last_7d: sm(daily.slice(-7)), last_30d: sm(daily) };
  } catch (e) {
    // the StatCounter guest link expires and starts redirecting to its login page: keep the last good
    // numbers, dated, instead of throwing away the whole snapshot (articles, runs, followers)
    out.traffic = prev.traffic
      ? { ...prev.traffic, stale: true, as_of: prev.updated || null }
      : { source: "StatCounter (guest)", stale: true, as_of: null, error: String((e && e.message) || e).slice(0, 120), daily: [], today: { pv: null, sessions: null, visitors_sum: null }, yesterday: { pv: null, sessions: null, visitors_sum: null }, last_7d: { pv: null, sessions: null, visitors_sum: null }, last_30d: { pv: null, sessions: null, visitors_sum: null } };
    out.notes.push("أرقام الزيارات آخر قراءة " + (prev.updated || "غير متاحة") + " — رابط ستاتكونتر الضيف بيحوّل لتسجيل الدخول");
  }
  // facebook
  const G = "https://graph.facebook.com/v19.0/", P = env.FB_PAGE_ID, T = env.FB_PAGE_TOKEN, fb = { available: !!T };
  if (T) {
    const p = (await gj(`${G}${P}?fields=followers_count,fan_count&access_token=${T}`)) || {};
    fb.followers = p.followers_count ?? null; fb.fans = p.fan_count ?? null;
    let posts = [], url = `${G}${P}/posts?fields=id,created_time,shares,reactions.summary(true).limit(0),comments.summary(true).limit(100){created_time}&limit=50&access_token=${T}`;
    for (let i = 0; i < 3 && url; i++) { const j = await gj(url); if (!j?.data) break; posts = posts.concat(j.data); url = j.paging?.next; }
    const win = (h) => posts.filter((x) => now - new Date(x.created_time.replace("+0000", "Z")).getTime() < h * 36e5);
    const cm = (h) => posts.reduce((n, x) => n + (x.comments?.data || []).filter((c) => now - new Date(c.created_time.replace("+0000", "Z")).getTime() < h * 36e5).length, 0);
    const rxn = (h) => win(h).reduce((n, x) => n + (x.reactions?.summary?.total_count || 0), 0);
    fb.posts = { total: posts.length, last_24h: win(24).length, last_7d: win(168).length };
    fb.comments = { last_24h: cm(24), last_7d: cm(168), last_30d: cm(720) };
    fb.reactions_on_posts = { last_24h: rxn(24), last_7d: rxn(168) };
    fb.shares_on_posts = posts.reduce((n, x) => n + (x.shares?.count || 0), 0);
    const ins = {};
    for (const m of ["page_follows", "page_media_view", "page_views_total", "page_post_engagements", "page_total_media_view_unique", "page_daily_follows_unique"]) {
      const j = await gj(`${G}${P}/insights?metric=${m}&period=day&since=${Math.floor(now / 1000) - 31 * 86400}&access_token=${T}`);
      const vals = j?.data?.[0]?.values;
      if (vals?.length) ins[m] = vals.filter((v) => typeof v.value === "number").map((v) => ({ end: v.end_time.slice(0, 10), value: v.value }));
    }
    fb.insights = ins;
    if (!Object.keys(ins).length) out.notes.push("ملاحظة: Meta لا توفر بعد إحصائيات الوصول والمشاهدات لصفحة فيسبوك الجديدة. المتابعون والبوستات والتعليقات والتفاعلات حية.");
  }
  out.facebook = fb;
  if (env.IG_PAGE_TOKEN && env.IG_USER_ID) {
    const ig = await gj(`https://graph.facebook.com/v21.0/${env.IG_USER_ID}?fields=username,followers_count,media_count&access_token=${env.IG_PAGE_TOKEN}`);
    out.instagram = { ...(ig && !ig.error ? { username: ig.username, followers: ig.followers_count, media_count: ig.media_count } : { error: "ig read failed" }), last_carousel: JSON.parse((await stGet(env, "igcar-last")) || "null") };
  }
  const tgm = env.BOT_TOKEN ? await gj(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMemberCount?chat_id=${TGCHAT}`) : null;
  out.telegram = tgm?.ok ? { members: tgm.result } : {};
  out.gsc = gsc || {}; if (base) out.baseline = base;
  out.referrers = await collectRefs(env);
  // YouTube: TWO channels, never one "YouTube" number (owner via main, 16 Dec 2026). This used to
  // scrape UCOvbtKmi6YOa1bHOCdXRIIA, which is أخوكم stickman, and label it YouTube - so the TD site's
  // daily log carried the Stickman subscriber count. data/youtube-stats.json is written by generate.yml
  // from the API and names each channel by handle; the worker only reads it.
  try {
    const ys = await gj(RAWREPO + "data/youtube-stats.json?t=" + now);
    const ch = (ys && ys.channels) || {};
    const pick = (k, fb2) => {
      const c = ch[k] || {};
      return { channel_id: c.id || fb2.id, handle: c.handle || fb2.handle, label: c.label || fb2.label,
        subscribers: typeof c.subscribers === "number" ? c.subscribers : null,
        views: typeof c.views === "number" ? c.views : null, videos: typeof c.videos === "number" ? c.videos : null };
    };
    const ageH2 = ys && ys.updated ? (now - new Date(ys.updated).getTime()) / 36e5 : null;
    out.youtube = { td: pick("td", YT_TD), stickman: pick("stickman", YT_STICKMAN), as_of: (ys && ys.updated) || null,
      stale: ageH2 === null || ageH2 > 12, source: "YouTube API via data/youtube-stats.json" };
  } catch (e) {
    out.youtube = { td: { ...YT_TD, subscribers: null }, stickman: { ...YT_STICKMAN, subscribers: null }, error: "yt stats read failed" };
  }
  // One KV write per Cairo day keeps the 7-day change possible without burning the write quota.
  try {
    const snapKey = "followers:snap";
    let snap = JSON.parse((await stGet(env, snapKey)) || "{}");
    const cur = { fb: fb.followers ?? null, ig: out.instagram?.followers ?? null, tg: out.telegram?.members ?? null, yt_td: out.youtube?.td?.subscribers ?? null };
    if (!snap[tdy]) {
      snap[tdy] = cur;
      snap = Object.fromEntries(Object.keys(snap).sort().slice(-60).map((k) => [k, snap[k]]));
      await kvPut(env, snapKey, JSON.stringify(snap));
    }
    const days = Object.keys(snap).sort().filter((k) => k <= tdy);
    const base = days.length > 7 ? days[days.length - 8] : null;
    const d = (a, b) => (typeof a === "number" && typeof b === "number" ? a - b : null);
    out.followers_7d = { since: base, fb: base ? d(cur.fb, snap[base].fb) : null, ig: base ? d(cur.ig, snap[base].ig) : null, tg: base ? d(cur.tg, snap[base].tg) : null, yt_td: base ? d(cur.yt_td, snap[base].yt_td) : null };
    out.followers_now = cur;
  } catch (e) { out.followers_7d = null; }
  // Daily data log: one row per Cairo day, the owner's reviewable table. Written only when a
  // number in today's row actually changed, so it costs a handful of KV writes a day at most.
  try {
    let log = JSON.parse((await stGet(env, "log:daily")) || "[]");
    const row = { date: tdy, pv: out.traffic?.today?.pv ?? null, sessions: out.traffic?.today?.sessions ?? null, visitors: out.traffic?.today?.visitors_sum ?? null,
      articles_today: perDay[tdy] || 0, articles_24h: out.site.last_24h ?? null,
      fb: fb.followers ?? null, ig: out.instagram?.followers ?? null, tg: out.telegram?.members ?? null,
      yt_td: out.youtube?.td?.subscribers ?? null, tt: null, x: null,
      at: out.updated };
    const i = log.findIndex((r) => r.date === tdy);
    const same = i >= 0 && ["pv", "sessions", "visitors", "articles_today", "articles_24h", "fb", "ig", "tg", "yt_td"].every((k) => (log[i][k] ?? null) === (row[k] ?? null));
    // at most one refresh an hour, and always when an article count moved: keeps the log cheap
    const fresh = i < 0 || Date.now() - Date.parse(log[i].at || 0) > 55 * 60e3;
    const moved = i >= 0 && (log[i].articles_today !== row.articles_today || log[i].articles_24h !== row.articles_24h);
    if (!same && (fresh || moved)) {
      if (i >= 0) log[i] = row; else log.push(row);
      log = log.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-400);
      await kvPut(env, "log:daily", JSON.stringify(log));
    }
    out.daily_log_rows = log.length;
  } catch (e) { out.notes.push("سجل البيانات اليومي مش اتكتب: " + String((e && e.message) || e).slice(0, 80)); }
  let hist = JSON.parse((await stGet(env, "stats:history")) || "[]");
  const pt = { t: out.updated.slice(0, 16) + "Z", fb_followers: fb.followers ?? null, tg_members: out.telegram.members ?? null, articles: arts.length, pv_today: out.traffic.today.pv };
  if (!hist.length || hist[hist.length - 1].t.slice(0, 13) !== pt.t.slice(0, 13)) { hist.push(pt); hist = hist.slice(-24 * 60); await kvPut(env, "stats:history", JSON.stringify(hist)); }
  out.history = hist.slice(-72);
  // write only when something actually moved: /stats is polled by monitors and the admin page,
  // and an unconditional put here burned the daily KV write quota (13 Dec 2026)
  { const prev = await stGet(env, "stats:latest");
    const next = JSON.stringify(out);
    const pv = prev ? JSON.parse(prev) : null;
    const same = pv && JSON.stringify({ ...pv, updated: null, history: null }) === JSON.stringify({ ...out, updated: null, history: null });
    if (!same) await kvPut(env, "stats:latest", next); }
  return out;
}
async function handleStats(env, ctx) {
  let t = await stGet(env, "stats:latest"), stale = true;
  if (t) { stale = Date.now() - new Date(JSON.parse(t).updated).getTime() > 45 * 60 * 1000; }
  if (!t) t = JSON.stringify(await collectStats(env)); else if (stale) ctx.waitUntil(collectStats(env));
  return new Response(t, { headers: { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "public, max-age=60" } });
}


// Facebook text must end on a whole sentence: a fixed character cut left posts like
// "أعلنت منصة Xbox عن ضم مجموعة جديدة من" (owner report, 16 Dec 2026).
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

function parseCount(v) {
  if (v === null || v === undefined) return null;
  const m = String(v).replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  let n = parseFloat(m[1]); if (!isFinite(n)) return null;
  const u = (m[2] || "").toUpperCase();
  if (u === "K") n *= 1e3; else if (u === "M") n *= 1e6; else if (u === "B") n *= 1e9;
  return Math.round(n);
}

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// The site calls the worker from its own origin (td-arabi.com) and the push service worker does the
// same, so these endpoints need CORS. Without it every subscribe attempt died as "Failed to fetch"
// (found 14 Dec 2026 while testing the opt-in in a clean browser profile).
const CORS_ORIGINS = new Set(["https://td-arabi.com", "https://www.td-arabi.com"]);
function corsHeaders(req) {
  const o = String(req.headers.get("origin") || "");
  return {
    "access-control-allow-origin": CORS_ORIGINS.has(o) ? o : "https://td-arabi.com",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}
const jsonCors = (req, o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...corsHeaders(req) } });



// ---- Scheduled Facebook Reels (owner decision 16 Dec 2026) -------------------
// The Reels API has no scheduled publish, so the video and its cover are stored here now and the
// 3-step publish runs at the target minute: a wake a minute before calls /reel/publish, and the
// 14-minute cron is the fallback so a missed wake still goes out the same hour.
const REEL_KEY = (id, kind) => `reel:${id}:${kind}`;
// the job id itself is the credential: 24+ random characters, never published anywhere
const reelOk = (req, env, id) => reelIdOk(id);
const reelIdOk = (id) => /^[a-z0-9][a-z0-9-]{23,63}$/.test(id);

async function handleReelUpload(env, req, url) {
  const id = String(url.searchParams.get("id") || "");
  if (!reelOk(req, env, id)) return json({ ok: false, error: "forbidden" }, 403);
  const kind = url.searchParams.get("kind") === "cover" ? "cover" : "video";
  const buf = await req.arrayBuffer();
  if (!buf || !buf.byteLength) return json({ ok: false, error: "empty body" }, 400);
  await kvPut(env, REEL_KEY(id, kind), buf);
  return json({ ok: true, id, kind, bytes: buf.byteLength });
}

async function handleReelJob(env, req) {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || "");
  if (!reelOk(req, env, id)) return json({ ok: false, error: "forbidden" }, 403);
  const publish_at = String(b.publish_at || "");
  if (!publish_at || isNaN(Date.parse(publish_at))) return json({ ok: false, error: "bad publish_at" }, 400);
  const prev = JSON.parse((await env.SUBS.get(REEL_KEY(id, "meta"))) || "null");
  const job = { id, publish_at, caption: String(b.caption || ""), created_at: new Date().toISOString(), status: (prev && prev.status === "published") ? "published" : "pending", video_id: prev && prev.video_id || null };
  await kvPut(env, REEL_KEY(id, "meta"), JSON.stringify(job));
  await reelIndexAdd(env, id);
  return json({ ok: true, job });
}

async function handleReelList(env, req, url) {
  if (!reelOk(req, env, String(url.searchParams.get("id") || ""))) return json({ ok: false, error: "forbidden" }, 403);
  const out = [];
  const idx = JSON.parse((await env.SUBS.get("reel:index")) || "[]");
  for (const id of idx) {
    const m = JSON.parse((await env.SUBS.get(REEL_KEY(id, "meta"))) || "null");
    const hasVideo = !!(await env.SUBS.get(REEL_KEY(id, "video")));
    const hasCover = !!(await env.SUBS.get(REEL_KEY(id, "cover")));
    if (m) out.push({ ...m, hasVideo, hasCover });
  }
  return json({ ok: true, jobs: out });
}

async function publishReel(env, id) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return { ok: false, error: "fb not configured" };
  const raw = await env.SUBS.get(REEL_KEY(id, "meta"));
  if (!raw) return { ok: false, error: "no job" };
  const job = JSON.parse(raw);
  if (job.status === "published") return { ok: true, skipped: "already published", video_id: job.video_id };
  const vid = await env.SUBS.get(REEL_KEY(id, "video"), { type: "arrayBuffer" });
  if (!vid || !vid.byteLength) return { ok: false, error: "no video stored" };
  const st = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "start", access_token: env.FB_PAGE_TOKEN });
  if (!st.video_id) return { ok: false, error: "start", detail: String(st.error?.message || "").slice(0, 140) };
  const up = await (await fetch(`https://rupload.facebook.com/video-upload/v21.0/${st.video_id}`, {
    method: "POST",
    headers: { Authorization: "OAuth " + env.FB_PAGE_TOKEN, offset: "0", file_size: String(vid.byteLength) },
    body: vid,
  })).json().catch(() => ({}));
  if (!up.success) return { ok: false, error: "upload", detail: JSON.stringify(up).slice(0, 160) };
  await new Promise((r) => setTimeout(r, 15000));
  const fin = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "finish", video_id: st.video_id, video_state: "PUBLISHED", description: job.caption, access_token: env.FB_PAGE_TOKEN });
  if (!fin.success) return { ok: false, error: "finish", detail: String(fin.error?.message || "").slice(0, 140) };
  job.status = "published"; job.video_id = st.video_id; job.published_at = new Date().toISOString();
  const cv = await env.SUBS.get(REEL_KEY(id, "cover"), { type: "arrayBuffer" });
  if (cv && cv.byteLength) {
    try {
      await new Promise((r) => setTimeout(r, 8000));
      const fd = new FormData();
      fd.append("source", new Blob([cv], { type: "image/jpeg" }), "cover.jpg");
      fd.append("is_preferred", "true");
      fd.append("access_token", env.FB_PAGE_TOKEN);
      const tr = await (await fetch(`${igG}${st.video_id}/thumbnails`, { method: "POST", body: fd })).json().catch(() => ({}));
      job.cover = tr.success ? "ok" : String(tr.error?.message || "fail").slice(0, 80);
    } catch (e) { job.cover = "err"; }
  }
  await kvPut(env, REEL_KEY(id, "meta"), JSON.stringify(job));
  return { ok: true, video_id: st.video_id, cover: job.cover || null, published_at: job.published_at };
}


// ---- Facebook Reels + page numbers for the Facebook platform team (owner via main, 19 Dec 2026) ----
// The page token in the old vault entry is dead (OAuth 190/460); the worker holds the working one, so
// these two endpoints are the supported route: post a reel by date, read the page's numbers.
//   GET  /fbreel?                      -> status: is a reel posted today, and the last record
//   POST /fbreel?date=YYYY-MM-DD&caption=<urlencoded>[&dry=1]   body: raw mp4
//   POST /fbreel  {"job_id":"<reel job id>"}                    -> publish a reel already stored by /reel/upload
//   POST /fbreel  {"video_url":"https://...","caption":"..."}   -> publish from a URL instead of raw bytes
//   GET  /fbstats?days=7
// 20 Dec 2026: the Facebook agent read a 404 on /fbreel and reported the endpoint did not exist - GET was
// never routed, so a plain status check looked like a missing endpoint. GET answers that, and a stored reel
// job or a video URL can be published without shipping the bytes through the request body.
// 21 Dec 2026 (owner via main): one reel a day was all this allowed, because the dedupe key was the date
// alone - the Facebook agent had a second, ready reel and could not publish it. The key is now date + slot
// (?slot=am|pm|evening, or ?seq=2). A call with no slot keeps the old key exactly, so nothing that works
// today breaks; a slot call gets its own key and its own record.
function reelSlotKey(date, slot) { return slot && slot !== "default" ? "fbreel:" + date + ":" + slot : "fbreel:" + date; }
async function handleFbReelStatus(env, url) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const today = cairoNow().date;
  const slot = String(url.searchParams.get("slot") || url.searchParams.get("seq") || "").trim();
  const todayRec = await stGet(env, reelSlotKey(today, slot));
  const last = JSON.parse((await stGet(env, "fbreel-last")) || "null");
  return json({ ok: true, endpoint: "POST /fbreel", today, slot: slot || "default", posted_today: !!todayRec, today_record: todayRec ? JSON.parse(todayRec) : null, last });
}
async function handleFbReel(env, req, url) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const now = cairoNow();
  const isJson = (req.headers.get("content-type") || "").toLowerCase().includes("application/json");
  const body = isJson ? await req.json().catch(() => ({})) : {};
  const date = String(body.date || url.searchParams.get("date") || now.date);
  // 21 Dec 2026 (owner via main): a slot makes the dedupe key date + slot; no slot keeps the old behaviour.
  const slot = String(body.slot || body.seq || url.searchParams.get("slot") || url.searchParams.get("seq") || "").trim();
  const slotKey = reelSlotKey(date, slot);
  const caption = String(body.caption || url.searchParams.get("caption") || "").slice(0, 2000);
  const dry = String(body.dry || url.searchParams.get("dry") || "") === "1";
  const jobId = String(body.job_id || url.searchParams.get("job_id") || "");
  if (date !== now.date) return json({ ok: false, error: "date is not today (Cairo)", today: now.date }, 400);
  // a reel already uploaded to /reel/upload: publish those exact bytes, caption from the stored job
  if (jobId) {
    const r = await publishReel(env, jobId);
    if (r.ok) {
      const rec = { date, slot: slot || "default", post_id: r.video_id, video_id: r.video_id, job_id: jobId, at: new Date().toISOString() };
      await kvPut(env, slotKey, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 30 });
      await kvPut(env, "fbreel-last", JSON.stringify(rec));
    }
    return json(r, r.ok ? 200 : 502);
  }
  if (!caption) return json({ ok: false, error: "no caption" }, 422);
  const key = slotKey;
  const prev = await stGet(env, key);
  if (prev) { const p = JSON.parse(prev); return json({ ok: true, skipped: "already posted", slot: slot || "default", post_id: p.post_id, video_id: p.video_id }); }
  let buf = null;
  if (body.video_url) {
    const vr = await fetch(String(body.video_url)).catch(() => null);
    if (!vr || !vr.ok) return json({ ok: false, error: "video_url fetch failed", status: vr ? vr.status : null }, 502);
    buf = await vr.arrayBuffer().catch(() => null);
  } else if (!isJson) {
    buf = await req.arrayBuffer().catch(() => null);
  }
  if (!buf || buf.byteLength < 20000) return json({ ok: false, error: "empty or too small body", bytes: buf ? buf.byteLength : 0, hint: "send raw mp4 bytes, or JSON {job_id} or {video_url, caption}" }, 400);
  const st = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "start", access_token: env.FB_PAGE_TOKEN });
  if (!st.video_id) return json({ ok: false, error: "start", detail: String(st.error?.message || "").slice(0, 160) }, 502);
  const up = await (await fetch(`https://rupload.facebook.com/video-upload/v21.0/${st.video_id}`, {
    method: "POST",
    headers: { Authorization: "OAuth " + env.FB_PAGE_TOKEN, offset: "0", file_size: String(buf.byteLength) },
    body: buf,
  })).json().catch(() => ({}));
  if (!up.success) return json({ ok: false, error: "upload", detail: JSON.stringify(up).slice(0, 200) }, 502);
  if (dry) return json({ ok: true, dry: true, video_id: st.video_id, bytes: buf.byteLength });
  await new Promise((r) => setTimeout(r, 15000));
  const fin = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "finish", video_id: st.video_id, video_state: "PUBLISHED", description: caption, access_token: env.FB_PAGE_TOKEN });
  if (!fin.success) return json({ ok: false, error: "finish", detail: String(fin.error?.message || "").slice(0, 200) }, 502);
  const post_id = fin.post_id || `${env.FB_PAGE_ID}_${st.video_id}`;
  const rec = { date, slot: slot || "default", post_id, video_id: st.video_id, bytes: buf.byteLength, at: new Date().toISOString() };
  await kvPut(env, key, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 30 });
  await kvPut(env, "fbreel-last", JSON.stringify(rec));
  return json({ ok: true, post_id, video_id: st.video_id });
}

// A post whose article is gone is worse than no post: the reader lands on a dead page (owner via main,
// 20 Dec 2026). /fbpost/delete removes one post by article URL or post id, and the cron sweeps any post
// from the last two days whose page now answers 404.
async function fbDeletePost(env, postId) {
  if (!env.FB_PAGE_TOKEN || !postId) return { ok: false, error: "no token or id" };
  const r = await fetch(`${igG}${postId}?access_token=${env.FB_PAGE_TOKEN}`, { method: "DELETE" });
  const j = await r.json().catch(() => ({}));
  const ok = r.ok && !j.error;
  return { ok, detail: ok ? null : String(j.error?.message || r.status).slice(0, 160) };
}
async function handleFbDelete(env, url, req) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const articleUrl = String(body.url || url.searchParams.get("url") || "");
  let postId = String(body.post_id || url.searchParams.get("post_id") || "");
  const key = articleUrl ? "fbpost:" + articleUrl : "";
  if (!postId && key) postId = String((await stGet(env, key)) || "");
  if (!postId) return json({ ok: false, error: "no post recorded for that url" }, 404);
  const r = await fbDeletePost(env, postId);
  if (!r.ok) return json({ ok: false, error: "graph delete failed", detail: r.detail, post_id: postId }, 502);
  if (key) { try { await stDel(env, key); } catch (e) {} }
  try {
    const k = "fbtest-log";
    const a = JSON.parse((await stGet(env, k)) || "[]");
    a.push({ type: "deleted", post_id: postId, url: articleUrl, day: new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at: new Date().toISOString() });
    await kvPut(env, k, JSON.stringify(a.slice(-60)), { expirationTtl: 60 * 60 * 24 * 60 });
  } catch (e) {}
  return json({ ok: true, deleted: postId, url: articleUrl || null });
}
// One sweep for every platform (owner via main, 20 Dec 2026): the same article goes to Facebook,
// Telegram and X, so one deleted article kills three links, and a per-platform sweep let the other two
// live on. The candidate list is every recorded post (FB log rows, tgpost: and xpost: markers); a
// candidate whose path has left data/articles/index.json is confirmed dead (public 404 + repo copy gone)
// and then removed everywhere it was posted.
async function tgDeleteMessage(env, id) {
  const mid = +id;
  if (!mid) return { ok: false, error: "no message id" };
  try {
    const r = await tg(env, "deleteMessage", { chat_id: env.CHANNEL, message_id: mid });
    return { ok: !!r?.ok, error: r?.ok ? null : String(r?.description || "telegram error").slice(0, 120) };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 120) }; }
}
// Buffer owns the X post, so only Buffer can take it down. A schema change answers with a GraphQL
// error, which is reported as-is and never as a success.
async function xDeletePost(env, postId) {
  if (!env.BUFFER_API_KEY) return { ok: false, error: "x not configured" };
  if (!postId) return { ok: false, error: "no post id" };
  // The payload type is DeletePostPayload, and its fields have moved before, so the selection is
  // tried in order: the first one Buffer accepts is the one used. A rejected selection fails before
  // anything runs, so a retry can never delete twice.
  let lastErr = null;
  for (const field of ["post { id }", "id", "__typename"]) {
    try {
      const d = await bufferGql(env, `mutation { deletePost(input: { id: "${xLit(postId)}" }) { ${field} } }`);
      if (!d || !d.deletePost) { lastErr = "buffer returned no result"; continue; }
      // Buffer answers the same for an id that does not exist, so this is "accepted", not "confirmed
      // gone" (probed with a fake id, 20 Dec 2026). It is recorded that way and never reported as done.
      return { ok: true, via: field, unverified: true };
    } catch (e) { lastErr = String(e.message || e).slice(0, 140); }
  }
  return { ok: false, error: lastErr };
}
// Manual counterpart of the sweep, for one link: POST /xpost/delete {url|post_id}. Buffer's answer is
// reported as it came back - a refused delete is never reported as done.
async function handleXDelete(env, req) {
  const body = await req.json().catch(() => ({}));
  const link = String(body.url || "");
  let id = String(body.post_id || "");
  let key = "";
  if (!id && link) { key = "xpost:" + link; id = String((await stGet(env, key)) || ""); }
  if (!id) return json({ ok: false, error: "no post recorded for that url" }, 404);
  const r = await xDeletePost(env, id);
  if (!r.ok) return json({ ok: false, error: "buffer delete failed", detail: r.error || null, post_id: id }, 502);
  if (key) { try { await stDel(env, key); } catch (e) {} }
  return json({ ok: true, deleted: id, url: link || null, confirmed: !r.unverified, note: r.unverified ? "buffer accepts an unknown id too, so the delete is accepted but not confirmed" : null });
}
// A post that was held back because its page was not live yet goes into a queue, not into the bin
// (owner via main, 20 Dec 2026): without it a deferred X post was lost for good and nothing noticed.
// The cron retries every tick for up to 6 hours, then records a final failure that shows in the report.
// Each platform's own "already posted" marker still guards against a double post.
const SOCIALQ_TTL_MS = 6 * 3600e3;
async function queueDeferred(env, platform, link) {
  try {
    const k = "socialq:" + platform + ":" + link;
    if (await stGet(env, k)) return k;
    await kvPut(env, k, JSON.stringify({ platform, url: link, at: Date.now(), tries: 0 }), { expirationTtl: 60 * 60 * 24 * 2 });
    return k;
  } catch (e) { return null; }
}
async function retryDeferredSocial(env) {
  const out = { tried: 0, sent: [], dropped: [], waiting: 0 };
  let keys = [];
  try { keys = (await env.SUBS.list({ prefix: "socialq:" })).keys.map((k) => k.name); } catch (e) { return out; }
  const now = Date.now();
  for (const k of keys.slice(0, 10)) {
    let rec = null;
    try { rec = JSON.parse((await stGet(env, k)) || "null"); } catch (e) { rec = null; }
    if (!rec || !rec.url || !rec.platform) { try { await stDel(env, k); } catch (e) {} continue; }
    if (now - (+rec.at || now) > SOCIALQ_TTL_MS) {
      try {
        const f = JSON.parse((await stGet(env, "socialq-failed")) || "[]");
        f.push({ platform: rec.platform, url: rec.url, tries: +rec.tries || 0, last_error: rec.last_error || null, queued_at: new Date(+rec.at || now).toISOString(), gave_up_at: new Date().toISOString() });
        await kvPut(env, "socialq-failed", JSON.stringify(f.slice(-50)), { expirationTtl: 60 * 60 * 24 * 30 });
        await stDel(env, k);
      } catch (e) {}
      out.dropped.push({ platform: rec.platform, url: rec.url });
      continue;
    }
    // one check per tick: the cron runs every 14 minutes, so waiting here would only stall the tick
    const pub = await publicLive(env, rec.url, "td-arabi-retry", 1);
    if (!pub.live) { rec.tries = (+rec.tries || 0) + 1; out.waiting++; try { await kvPut(env, k, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 2 }); } catch (e) {} continue; }
    out.tried++;
    const req = new Request("https://td-arabi.com/retry", { method: "POST", body: JSON.stringify({ url: rec.url }) });
    let r = null;
    try {
      if (rec.platform === "x") r = await (await handleXPost(env, req)).json().catch(() => null);
      else if (rec.platform === "tg") r = await (await handleTgPost(env, req)).json().catch(() => null);
      else if (rec.platform === "fb") r = await (await handleFbPost(env, req)).json().catch(() => null);
    } catch (e) { r = { ok: false, error: String(e.message || e) }; }
    const done = r && (r.ok === true) && !(r.skipped === "paced");
    if (done) { out.sent.push({ platform: rec.platform, url: rec.url, id: r.post_id || r.message_id || null, skipped: r.skipped || null }); try { await stDel(env, k); } catch (e) {} }
    else { rec.tries = (+rec.tries || 0) + 1; rec.last_error = (r && (r.error || r.skipped)) || "no result"; try { await kvPut(env, k, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 2 }); } catch (e) {} }
  }
  if (out.sent.length || out.dropped.length) { try { await kvPut(env, "socialq-last", JSON.stringify({ ...out, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {} }
  return out;
}
async function socialDeadLinkSweep(env) {
  // Owner via main, 21 Dec 2026 11:28 Cairo: this sweep deleted three live posts today (every article was 200).
  // Deletion is OFF until the two-confirmation logic below is in place. Record only, touch nothing.
  const DELETE_ENABLED = false;
  const out = { checked: 0, dead: [], fb: [], tg: [], x: [], x_failed: [], index: "ok" };
  const live = await liveArticlePaths(env);
  if (!live) { out.index = "unreadable"; return out; }
  const cands = new Set();
  const postedAt = new Map(); // url -> newest time we posted it; a fresh post is never judged
  // 21 Dec 2026: the sweep's own test page (queue-probe) was a real fbtest-log row, so it came back as a
  // confirmed-dead link every 14 minutes and buried the alert list. Test URLs are never candidates.
  const TEST_PATH = /queue-probe|not-a-real-page/i;
  const add = (u) => { const c = String(u || "").split("?")[0].split("#")[0]; if (TEST_PATH.test(c)) return; if (c.startsWith(env.SITE + "/news/")) cands.add(c); };
  try { for (const row of JSON.parse((await stGet(env, "fbtest-log")) || "[]")) { if (row.type !== "deleted" && row.url) { add(row.url); const c = String(row.url).split("?")[0].split("#")[0]; const t = Date.parse(row.at || 0) || 0; if (!postedAt.has(c) || t > postedAt.get(c)) postedAt.set(c, t); } } } catch (e) {}
  for (const prefix of ["tgpost:", "xpost:"]) {
    try { const l = await env.SUBS.list({ prefix }); for (const k of l.keys) add(k.name.slice(prefix.length)); } catch (e) {}
  }
  // Only a link whose article has left the index is worth a network check.
  // A link we posted in the last 30 minutes is never a suspect: a page that is still deploying answers 404 for
  // a minute or two, and that is exactly what deleted three live posts today.
  const suspects = [...cands].filter((u) => {
    const p = pathOfLink(env, u);
    if (live.has(p.endsWith("/") ? p : p + "/")) return false;
    const t = postedAt.get(u) || 0;
    return !t || Date.now() - t > 30 * 60000;
  });
  for (const link of suspects.slice(0, 12)) {
    out.checked++;
    const verdict = await linkIsDead(env, link);
    // Two confirmations, at least 10 minutes apart, both 404/410 with the same code on our own domain.
    // One answer - or an unsure one - records the candidate and changes nothing.
    if (!verdict.dead) { try { await stDel(env, "deadcand:" + link); } catch (e) {} out.unsure = (out.unsure || 0) + (verdict.unsure ? 1 : 0); continue; }
    let prev = null;
    try { prev = JSON.parse((await stGet(env, "deadcand:" + link)) || "null"); } catch (e) { prev = null; }
    const confirmed = !!(prev && prev.code === verdict.code && Date.now() - Date.parse(prev.at) >= 10 * 60000);
    if (!confirmed) {
      try { await kvPut(env, "deadcand:" + link, JSON.stringify({ at: new Date().toISOString(), code: verdict.code, final_url: verdict.final_url }), { expirationTtl: 86400 }); } catch (e) {}
      out.pending = (out.pending || []).concat([{ url: link, code: verdict.code, final_url: verdict.final_url, note: "first confirmation, waiting 10 minutes" }]);
      continue;
    }
    out.dead.push({ url: link, code: verdict.code, final_url: verdict.final_url });
    // Owner via main, 21 Dec 2026: the sweep is an alert, never a cleaner. Every confirmed-dead link is written
    // here for the agent to report and for the owner to decide; nothing is deleted.
    try {
      const prevAlerts = JSON.parse((await stGet(env, "deadlink-alerts")) || "[]");
      prevAlerts.push({ at: new Date().toISOString(), url: link, code: verdict.code, final_url: verdict.final_url, posts: [] });
      await kvPut(env, "deadlink-alerts", JSON.stringify(prevAlerts.slice(-50)), { expirationTtl: 60 * 60 * 24 * 30 });
    } catch (e) {}
    // Facebook: every recorded post id for this link
    const ids = new Set();
    try { const k = await stGet(env, "fbpost:" + link); if (k) ids.add(String(k)); } catch (e) {}
    try { for (const row of JSON.parse((await stGet(env, "fbtest-log")) || "[]")) { if (row.post_id && String(row.url || "").split("?")[0] === link) ids.add(String(row.post_id)); } } catch (e) {}
    for (const id of ids) {
      if (!DELETE_ENABLED) { out.fb.push("would-delete:" + id); continue; }
      const r = await fbDeletePost(env, id);
      if (!r.ok) continue;
      out.fb.push(id);
      try {
        const log = JSON.parse((await stGet(env, "fbtest-log")) || "[]");
        log.push({ type: "deleted", post_id: id, url: link, code: verdict.code, final_url: verdict.final_url, day: new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), at: new Date().toISOString(), by: "social dead-link sweep" });
        await kvPut(env, "fbtest-log", JSON.stringify(log.slice(-60)), { expirationTtl: 60 * 60 * 24 * 60 });
      } catch (e) {}
    }
    if (DELETE_ENABLED) { try { await stDel(env, "fbpost:" + link); } catch (e) {} }
    // Telegram
    const tgId = await stGet(env, "tgpost:" + link).catch(() => null);
    if (tgId && !DELETE_ENABLED) { out.tg.push("would-delete:" + tgId); }
    if (tgId && DELETE_ENABLED) {
      const r = await tgDeleteMessage(env, tgId);
      if (r.ok) { out.tg.push(String(tgId)); try { await stDel(env, "tgpost:" + link); } catch (e) {} }
    }
    // X through Buffer
    const xId = await stGet(env, "xpost:" + link).catch(() => null);
    if (xId && xId !== "1" && !DELETE_ENABLED) { out.x.push("would-delete:" + xId); }
    if (xId && xId !== "1" && DELETE_ENABLED) {
      const r = await xDeletePost(env, xId);
      if (r.ok) { out.x.push(String(xId) + (r.unverified ? " (accepted, unconfirmed)" : "")); try { await stDel(env, "xpost:" + link); } catch (e) {} }
      else out.x_failed.push({ post_id: String(xId), error: r.error || null });
    }
  }
  try { await kvPut(env, "social-sweep", JSON.stringify({ ...out, at: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {}
  return out;
}
async function handleFbStats(env, url, req) {
  if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return json({ ok: false, error: "fb not configured" }, 503);
  const days = Math.max(1, Math.min(28, +(url.searchParams.get("days") || 7)));
  const until = Math.floor(Date.now() / 1000);
  const since = until - days * 86400;
  const T = env.FB_PAGE_TOKEN, P = env.FB_PAGE_ID;
  const page = await (await fetch(`${igG}${P}?fields=followers_count,fan_count&access_token=${T}`)).json().catch(() => ({}));
  const sum = (ins, metric) => {
    const d = (ins.data || []).find((x) => x.name === metric);
    if (!d) return null;
    return (d.values || []).reduce((a, v) => a + (+v.value || 0), 0);
  };
  // Metric names differ by API version and by how much history the page has, so try the modern set and
  // then the older names before reporting a null.
  let ins = await (await fetch(`${igG}${P}/insights?metric=page_impressions_unique,page_post_engagements,page_follows&period=day&since=${since}&until=${until}&access_token=${T}`)).json().catch(() => ({}));
  if (!(ins.data || []).length) ins = await (await fetch(`${igG}${P}/insights?metric=page_impressions,page_engaged_users,page_fan_adds&period=day&since=${since}&until=${until}&access_token=${T}`)).json().catch(() => ({}));
  // 20 Dec 2026 (owner via main): the page shows a login wall to anyone reading it, so the Facebook agent
  // could not confirm a single caption. The post's own text comes back here instead of a browser.
  // 21 Dec 2026 (Facebook agent via main): ?days=7 returned 24 posts and stopped at 18 Dec 21:18, because
  // the feed was read as a single page of 25. Follow paging.next until the window is covered, with a hard
  // cap so a long window can never loop. The next link carries the token, so it is never echoed back.
  const feedData = [];
  {
    let next = `${igG}${P}/posts?fields=id,created_time,message,permalink_url,shares,comments.summary(true),reactions.summary(true)&limit=100&since=${since}&access_token=${T}`;
    const seen = new Set();
    for (let page = 0; page < 12 && next; page++) {
      const r = await (await fetch(next)).json().catch(() => ({}));
      if (r && r.error) { feedData.push({ __error: String(r.error.message || "feed error").slice(0, 140) }); break; }
      for (const d of (r && r.data) || []) { if (d && d.id && !seen.has(d.id)) { seen.add(d.id); feedData.push(d); } }
      next = (r && r.paging && r.paging.next) ? r.paging.next : null;
    }
  }
  const feedErrors = feedData.filter((d) => d.__error).map((d) => d.__error);
  const posts = feedData.filter((d) => !d.__error).map((p) => ({
    post_id: p.id,
    created_time: p.created_time,
    message: p.message || null,
    permalink_url: p.permalink_url || null,
    reach: null,
    reactions: p.reactions && p.reactions.summary ? p.reactions.summary.total_count : null,
    comments: p.comments && p.comments.summary ? p.comments.summary.total_count : null,
    shares: p.shares ? p.shares.count : null,
  }));
  // Who commented, not just how many (owner via main, 20 Dec 2026): a post that shows only a count
  // cannot tell the page's own comment from a real reader's, and the link-free test is unreadable
  // without that. One extra edge read per post that has comments; the text is cut to 100 characters.
  await Promise.all(posts.filter((p) => p.comments > 0).map(async (p) => {
    const r = await (await fetch(`${igG}${p.post_id}/comments?fields=from{id,name},message,created_time&limit=25&access_token=${T}`)).json().catch(() => null);
    if (!r || !Array.isArray(r.data)) { p.comments_detail = null; p.comments_error = String((r && r.error && r.error.message) || "no data").slice(0, 120); return; }
    p.comments_detail = r.data.map((c) => ({
      from_id: (c.from && c.from.id) || null,
      from_name: (c.from && c.from.name) || null,
      is_page: !!(c.from && String(c.from.id) === String(P)),
      text: String(c.message || "").slice(0, 100),
      at: c.created_time || null,
    }));
    // 21 Dec 2026 (Facebook agent via main): how many comments came from someone other than the page.
    // comments stays the raw Graph total; this is the number that says whether a reader actually replied.
    p.comments_from_others = p.comments_detail.filter((c) => !c.is_page).length;
  }));
  // Reach per post: this app refuses post_impressions_unique ("#100 The value must be a valid insights
  // metric"), so probe a few names on the newest post and use whichever answers. A metric that answers
  // nothing leaves reach null - never 0, because a wrong zero is a number someone would act on.
  // 21 Dec 2026 (owner via main): Meta answers "#100 The value must be a valid insights metric" for every
  // post-level name this app tried. Probe a wider list - post-level first, then the page-level names - and
  // keep a record of what each one answered, so the next report carries the real reason instead of a null.
  const REACH_METRICS = ["post_impressions_unique", "post_reach", "post_impressions"];
  const PAGE_METRICS = ["page_impressions_unique", "page_post_engagements"];
  let reachMetric = null, reachErr = null;
  const probe = [];
  if (posts.length) {
    for (const m of REACH_METRICS) {
      const r = await (await fetch(`${igG}${posts[0].post_id}/insights?metric=${m}&access_token=${T}`)).json().catch(() => null);
      const ok = !!(r && Array.isArray(r.data) && r.data.length && r.data[0].values && r.data[0].values[0]);
      probe.push({ scope: "post", metric: m, ok, error: ok ? null : String((r && r.error && r.error.message) || "no data").slice(0, 120) });
      if (ok) { reachMetric = m; break; }
      reachErr = (r && r.error && r.error.message) || "no data";
    }
    // field expansion sometimes answers where the insights edge refuses
    if (!reachMetric) {
      const r = await (await fetch(`${igG}${posts[0].post_id}?fields=insights.metric(post_impressions_unique,post_reach)&access_token=${T}`)).json().catch(() => null);
      const d = r && r.insights && Array.isArray(r.insights.data) ? r.insights.data : null;
      const ok = !!(d && d.length && d[0].values && d[0].values[0]);
      probe.push({ scope: "post-field", metric: "insights.metric(...)", ok, error: ok ? null : String((r && r.error && r.error.message) || "no data").slice(0, 120) });
      if (ok) reachMetric = "field:" + d[0].name;
    }
    for (const m of (reachMetric ? [] : PAGE_METRICS)) {
      const r = await (await fetch(`${igG}${P}/insights?metric=${m}&period=day&since=${since}&until=${until}&access_token=${T}`)).json().catch(() => null);
      const ok = !!(r && Array.isArray(r.data) && r.data.length && r.data[0].values && r.data[0].values.length);
      probe.push({ scope: "page", metric: m, ok, error: ok ? null : String((r && r.error && r.error.message) || "no data").slice(0, 120) });
    }
  }
  if (reachMetric && !String(reachMetric).startsWith("field:")) {
    await Promise.all(posts.slice(0, 10).map(async (p) => {
      const r = await (await fetch(`${igG}${p.post_id}/insights?metric=${reachMetric}&access_token=${T}`)).json().catch(() => null);
      const v = r && r.data && r.data[0] && r.data[0].values && r.data[0].values[0] && r.data[0].values[0].value;
      if (v !== undefined && v !== null) p.reach = +v;
    }));
  }
  // 21 Dec 2026 (Facebook agent via main): the page's own profile fields, so the team can see whether an
  // x.com link is declared on the page at all without asking the owner. Read-only, and no existing field
  // changes shape.
  const profile = await (await fetch(`${igG}${P}?fields=website,link,about,emails&access_token=${T}`)).json().catch(() => ({}));
  const out = {
    ok: true,
    days,
    page: {
      website: profile.website || null,
      link: profile.link || null,
      about: profile.about || null,
      emails: Array.isArray(profile.emails) ? profile.emails : (profile.emails ? [profile.emails] : []),
      error: profile.error ? String(profile.error.message || "").slice(0, 160) : null,
    },
    followers: page.followers_count ?? page.fan_count ?? null,
    followers_delta: sum(ins, "page_follows"),
    reach: sum(ins, "page_impressions_unique"),
    engagements: sum(ins, "page_post_engagements"),
    reach_metric: reachMetric,
    reach_probe: probe,
    posts,
    since: new Date(since * 1000).toISOString(),
    until: new Date(until * 1000).toISOString(),
  };
  if (page.error) out.error = String(page.error.message || "").slice(0, 160);
  if (ins.error) out.insights_error = String(ins.error.message || "").slice(0, 160);
  if (posts.length && !reachMetric) {
    // say it in words: the number is missing, not zero
    out.post_reach_available = false;
    out.post_reach_note = "per-post reach is not available on this API version for this page: " + String(reachErr || "").slice(0, 140);
  } else if (reachMetric) {
    out.post_reach_available = true;
  }
  return jsonCors(req, out);
}

// called from the cron: publish anything whose minute has come and that is still pending
async function reelDue(env) {
  const idx = JSON.parse((await env.SUBS.get("reel:index")) || "[]");
  const done = [];
  for (const id of idx) {
    const raw = await env.SUBS.get(REEL_KEY(id, "meta"));
    if (!raw) continue;
    const job = JSON.parse(raw);
    if (job.status === "published") continue;
    if (Date.parse(job.publish_at) > Date.now()) continue;
    const r = await publishReel(env, id).catch((e) => ({ ok: false, error: String(e.message || e) }));
    done.push({ id, ...r });
  }
  return done;
}

async function handleReelPublish(env, req, url) {
  const id = String(url.searchParams.get("id") || "");
  if (!reelOk(req, env, id)) return json({ ok: false, error: "forbidden" }, 403);
  // dry=1 runs the upload half only (start + transfer) and never publishes: a safe rehearsal
  if (url.searchParams.get("dry") === "1") {
    const raw = await env.SUBS.get(REEL_KEY(id, "meta"));
    if (!raw) return json({ ok: false, error: "no job" }, 404);
    const vid = await env.SUBS.get(REEL_KEY(id, "video"), { type: "arrayBuffer" });
    if (!vid || !vid.byteLength) return json({ ok: false, error: "no video stored" }, 404);
    const st = await postJson(`${igG}${env.FB_PAGE_ID}/video_reels`, { upload_phase: "start", access_token: env.FB_PAGE_TOKEN });
    if (!st.video_id) return json({ ok: false, error: "start", detail: String(st.error?.message || "").slice(0, 140) }, 502);
    const up = await (await fetch(`https://rupload.facebook.com/video-upload/v21.0/${st.video_id}`, { method: "POST", headers: { Authorization: "OAuth " + env.FB_PAGE_TOKEN, offset: "0", file_size: String(vid.byteLength) }, body: vid })).json().catch(() => ({}));
    return json({ ok: !!up.success, dry: true, video_id: st.video_id, uploaded: !!up.success, detail: up.success ? null : JSON.stringify(up).slice(0, 160) }, up.success ? 200 : 502);
  }
  const r = await publishReel(env, id);
  return json(r, r.ok ? 200 : 502);
}

async function reelIndexAdd(env, id) {
  const idx = JSON.parse((await stGet(env, "reel:index")) || "[]");
  if (!idx.includes(id)) { idx.push(id); await kvPut(env, "reel:index", JSON.stringify(idx.slice(-40))); }
}

// Public, read-only dashboard for the owner. Renders the same numbers /stats already serves,
// so it needs no extra fetch of its own and cannot break the admin panel on the site.
// the two channels this account runs, so nothing has to guess which "YouTube" a number belongs to
const YT_TD = { id: "UCCwdA7MxZ_O1vhlrem2j6zA", handle: "@tdarabi", label: "TD بالعربي" };
const YT_STICKMAN = { id: "UCOvbtKmi6YOa1bHOCdXRIIA", handle: "@MuslimStickmanAR", label: "أخوكم stickman" };
const LOG_COLS = [["date", "التاريخ"], ["pv", "مشاهدات"], ["sessions", "جلسات"], ["visitors", "زوار"], ["articles_today", "مقالات النهاردة"], ["articles_24h", "مقالات ٢٤ ساعة"], ["fb", "فيسبوك"], ["ig", "إنستجرام"], ["tg", "تليجرام"], ["yt_td", "يوتيوب TD (@tdarabi)"], ["tt", "تيك توك"], ["x", "X"], ["at", "وقت التسجيل"]];

async function readLog(env) {
  try { const v = JSON.parse((await stGet(env, "log:daily")) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}

async function handleAdminLog(env) {
  const d = await adminData(env);
  return new Response(JSON.stringify({ updated: d.stats_at, projects_file_at: d.file_at, projects: d.projects }, null, 1), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" } });
}

async function handleAdminCsv(env, url) {
  const want = ((url.searchParams.get("date")) || "").trim();
  const wantProj = ((url.searchParams.get("project")) || "").trim();
  const bad = (msg, code) => new Response(msg, { status: code, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  if (want && !/^\d{4}-\d{2}-\d{2}$/.test(want)) return bad("bad date", 400);
  const d = await adminData(env);
  let list = d.projects;
  if (wantProj) {
    list = d.projects.filter((p) => p.key === wantProj);
    if (!list.length) return bad("unknown project", 404);
  }
  const multi = list.length > 1;
  const cols = [["date", "التاريخ"]];
  const per = list.map((p) => ({ p, cols: adminCols(p) }));
  for (const it of per) for (const c of it.cols) cols.push([it.p.key + "." + c[0], multi ? it.p.title + " · " + c[1] : c[1]]);
  const byDate = new Map();
  for (const it of per) {
    for (const r of (it.p.daily || [])) {
      if (!r || !r.date) continue;
      if (want && r.date !== want) continue;
      const o = byDate.get(r.date) || { date: r.date };
      for (const c of it.cols) o[it.p.key + "." + c[0]] = r.metrics ? (r.metrics[c[0]] ?? null) : (r[c[0]] ?? null);
      byDate.set(r.date, o);
    }
  }
  const rows = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const esc = (v) => { const t = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const lines = [cols.map((c) => esc(c[1])).join(",")].concat(rows.map((r) => cols.map((c) => esc(r[c[0]])).join(",")));
  // BOM so Excel opens the Arabic headers correctly
  const body = "\ufeff" + lines.join("\r\n") + "\r\n";
  const name = (wantProj ? "td-arabi-" + wantProj : "td-arabi-all-projects") + (want ? "-" + want : "") + ".csv";
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="' + name + '"', "cache-control": "no-store" } });
}

const ADMIN_USER = "td";
function ctEq(a, b) {
  const x = String(a || ""), y = String(b || "");
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return d === 0;
}
function adminAuthed(req, env) {
  const pw = env.ADMIN_PASS;
  if (!pw) return true;
  const h = req.headers.get("authorization") || "";
  if (!/^Basic /i.test(h)) return false;
  let dec = "";
  try { dec = atob(h.slice(6).trim()); } catch (e) { return false; }
  const i = dec.indexOf(":");
  if (i < 0) return false;
  const okUser = ctEq(dec.slice(0, i), ADMIN_USER), okPass = ctEq(dec.slice(i + 1), pw);
  return okUser && okPass;
}
function adminGate(req, env) {
  if (adminAuthed(req, env)) return null;
  return new Response("\u0645\u062d\u062a\u0627\u062c \u062a\u0633\u062c\u064a\u0644 \u062f\u062e\u0648\u0644", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="TD admin", charset="UTF-8"', "content-type": "text/plain; charset=UTF-8", "cache-control": "no-store" },
  });
}

// ---- multi-project admin panel (owner via main, 16 Dec 2026) ------------------------------------
// One login, one page, one section per project. Nothing below hardcodes a source: TD's block is built
// from the live stats snapshot, and every other project is read from data/projects.json, where each
// owning agent writes its own block. A section renders whatever metrics it finds, so a fourth project
// needs a block in that file and no code change here.
function adminTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const c = new Date(d.getTime() + 2 * 3600e3); // Cairo is UTC+2, no DST since 2023
  const p = (n) => String(n).padStart(2, "0");
  return c.getUTCFullYear() + "-" + p(c.getUTCMonth() + 1) + "-" + p(c.getUTCDate()) + " " + p(c.getUTCHours()) + ":" + p(c.getUTCMinutes());
}

function adminNum(v) { return (v === null || v === undefined || v === "") ? "—" : Number(v).toLocaleString("en-US"); }

async function readProjectsFile(env) {
  try {
    const j = await gj(RAWREPO + "data/projects.json?t=" + Date.now());
    return j && Array.isArray(j.projects) ? j : { projects: [] };
  } catch (e) { return { projects: [], error: String((e && e.message) || e).slice(0, 90) }; }
}

function tdAdminProject(stats, log) {
  const s = stats || {}, tr = s.traffic || {}, today = tr.today || {}, site = s.site || {};
  const fb = s.facebook || {}, ig = s.instagram || {}, tg = s.telegram || {}, ytd = (s.youtube && s.youtube.td) || {};
  const last = log.length ? log[log.length - 1] : {};
  return {
    key: "td", title: "TD بالعربي", subtitle: "td-arabi.com", order: 10,
    site: [
      { key: "visitors", label: "زوار النهاردة", value: today.visitors_sum ?? null },
      { key: "pv", label: "مشاهدات", value: today.pv ?? null },
      { key: "sessions", label: "جلسات", value: today.sessions ?? null },
      { key: "articles_today", label: "مقالات النهاردة", value: last.articles_today ?? null },
      { key: "articles_24h", label: "مقالات ٢٤ ساعة", value: site.last_24h ?? null },
    ],
    platforms: [
      { key: "fb", name: "فيسبوك", handle: "tdarabi", metrics: [{ key: "followers", label: "متابعين", value: fb.followers ?? null }] },
      { key: "ig", name: "إنستجرام", handle: "@td_arabi", metrics: [{ key: "followers", label: "متابعين", value: ig.followers ?? null }] },
      { key: "tg", name: "تليجرام", handle: "@TDArabi_News", metrics: [{ key: "members", label: "أعضاء", value: tg.members ?? null }] },
      { key: "yt_td", name: "يوتيوب", handle: ytd.handle || "@tdarabi", metrics: [
        { key: "subscribers", label: "مشتركين", value: ytd.subscribers ?? null },
        { key: "views", label: "مشاهدات", value: ytd.views ?? null },
        { key: "videos", label: "فيديوهات", value: ytd.videos ?? null }] },
      { key: "tt", name: "تيك توك", handle: "@td_arabi", metrics: [{ key: "followers", label: "متابعين", value: null }], note: "مفيش API — رقم يدوي" },
      { key: "x", name: "X", handle: "@td_arabi", metrics: [{ key: "followers", label: "متابعين", value: null }], note: "مفيش API — رقم يدوي" },
    ],
    daily_cols: [["visitors", "زوار"], ["pv", "مشاهدات"], ["sessions", "جلسات"], ["articles_today", "مقالات النهاردة"], ["articles_24h", "مقالات ٢٤ ساعة"], ["fb", "فيسبوك"], ["ig", "إنستجرام"], ["tg", "تليجرام"], ["yt_td", "يوتيوب"]],
    daily: log.map((r) => ({ date: r.date, metrics: { pv: r.pv, sessions: r.sessions, visitors: r.visitors, articles_today: r.articles_today, articles_24h: r.articles_24h, fb: r.fb, ig: r.ig, tg: r.tg, yt_td: r.yt_td } })),
  };
}

// File blocks may leave YouTube numbers null: fill them from the live channel stats by platform key
// (yt_td, yt_stickman, ...), so a channel number is never typed twice and never guessed.
function enrichFromStats(project, stats) {
  const yt = (stats && stats.youtube) || {};
  for (const pl of (project.platforms || [])) {
    const m = /^yt_(\w+)$/.exec(pl.key || "");
    const ch = m && yt[m[1]];
    if (!ch) continue;
    if (!pl.handle && ch.handle) pl.handle = ch.handle;
    for (const mt of (pl.metrics || [])) {
      if (mt.value === null || mt.value === undefined) {
        if (typeof ch[mt.key] === "number") mt.value = ch[mt.key];
        else if (mt.key === "subscribers" && typeof ch.subscribers === "number") mt.value = ch.subscribers;
      }
    }
  }
  return project;
}

function adminProjects(stats, file, log) {
  const out = [tdAdminProject(stats, log)];
  for (const raw of (file.projects || [])) {
    if (!raw || !raw.key) continue;
    const p = enrichFromStats(JSON.parse(JSON.stringify(raw)), stats);
    const i = out.findIndex((x) => x.key === p.key);
    if (i >= 0) {
      const base = out[i], have = new Set((base.platforms || []).map((x) => x.key));
      base.platforms = (base.platforms || []).concat((p.platforms || []).filter((x) => x && !have.has(x.key)));
      if (!(base.daily || []).length && Array.isArray(p.daily)) base.daily = p.daily;
      continue;
    }
    out.push(p);
  }
  return out.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}

function adminCols(p) {
  if (Array.isArray(p.daily_cols) && p.daily_cols.length) return p.daily_cols;
  const cols = [];
  for (const pl of (p.platforms || [])) for (const m of (pl.metrics || [])) cols.push([pl.key + "_" + m.key, pl.name + " " + m.label]);
  for (const it of (p.site || [])) cols.push([it.key, it.label]);
  return cols;
}

// the panel reads the channel stats file itself, so a channel number is current even when the hourly
// stats snapshot is older than the last generate.yml run
async function readYoutubeStats(env) {
  try {
    const j = await gj(RAWREPO + "data/youtube-stats.json?t=" + Date.now());
    const ch = (j && j.channels) || {};
    const out = {};
    for (const k of Object.keys(ch)) {
      const c = ch[k] || {};
      out[k] = { handle: c.handle || null, subscribers: typeof c.subscribers === "number" ? c.subscribers : null,
        views: typeof c.views === "number" ? c.views : null, videos: typeof c.videos === "number" ? c.videos : null };
    }
    return Object.keys(out).length ? { ...out, as_of: j.updated || null } : null;
  } catch (e) { return null; }
}

async function adminData(env) {
  let log = await readLog(env);
  if (!log.length) { try { await collectStats(env); log = await readLog(env); } catch (e) {} }
  const stats = JSON.parse((await stGet(env, "stats:latest")) || "null") || {};
  const ytFresh = await readYoutubeStats(env);
  if (ytFresh) stats.youtube = { ...(stats.youtube || {}), ...ytFresh };
  const file = await readProjectsFile(env);
  return { projects: adminProjects(stats, file, log), stats_at: stats.updated || null, file_at: file.updated || null, file_error: file.error || null };
}

async function handleAdmin(env) {
  const d = await adminData(env);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let body = "";
  for (const p of d.projects) {
    const siteCards = (p.site || []).map((it) => '<div class="card"><div class="k">' + esc(it.label) + '</div><div class="v">' + adminNum(it.value) + "</div></div>").join("");
    const platRows = (p.platforms || []).map((pl) => "<tr><td><b>" + esc(pl.name) + "</b>" + (pl.handle ? '<div class="h">' + esc(pl.handle) + "</div>" : "") + "</td><td>"
      + (pl.metrics || []).map((m) => '<span class="chip">' + esc(m.label) + ": <b>" + adminNum(m.value) + "</b></span>").join(" ")
      + (pl.note ? '<div class="h">' + esc(pl.note) + "</div>" : "") + "</td></tr>").join("");
    const cols = adminCols(p);
    const rows = (p.daily || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 30);
    const head = "<tr><th>التاريخ</th>" + cols.map((c) => "<th>" + esc(c[1]) + "</th>").join("") + "</tr>";
    const bodyRows = rows.length
      ? rows.map((r) => "<tr><td>" + esc(r.date) + "</td>" + cols.map((c) => "<td>" + adminNum(r.metrics ? r.metrics[c[0]] : r[c[0]]) + "</td>").join("") + "</tr>").join("")
      : '<tr><td colspan="' + (cols.length + 1) + '">لسه مفيش صفوف مسجّلة للقسم ده</td></tr>';
    const q = encodeURIComponent(p.key);
    body += '<section><h2>' + esc(p.title) + (p.subtitle ? '<span class="sub2">' + esc(p.subtitle) + "</span>" : "") + "</h2>"
      + (siteCards ? '<div class="grid">' + siteCards + "</div>" : "")
      + (platRows ? '<div class="scroll"><table class="plat"><tbody>' + platRows + "</tbody></table></div>" : "")
      + '<div class="btns"><a class="btn" href="/admin/data.csv?project=' + q + '">CSV القسم</a>'
      + '<input type="date" class="day" data-key="' + esc(p.key) + '"><a class="btn dl" data-key="' + esc(p.key) + '" href="/admin/data.csv?project=' + q + '">تنزيل يوم</a></div>'
      + '<div class="scroll"><table><thead>' + head + "</thead><tbody>" + bodyRows + "</tbody></table></div></section>";
  }
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>لوحة أرقام المشاريع</title>
<style>
:root{--bg:#0f1216;--card:#171c22;--ink:#eef2f6;--mut:#9aa6b2;--line:#232b34;--acc:#3d8bdc}
*{box-sizing:border-box}
html,body{max-width:100%;overflow-x:hidden}
body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;padding:12px}
h1{font-size:18px;margin:2px 0 4px}
.sub{color:var(--mut);font-size:12px;margin-bottom:12px;line-height:2}
section{border:1px solid var(--line);border-radius:16px;padding:12px;margin-bottom:14px;background:#131820}
section h2{font-size:15px;margin:0 0 10px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.sub2{color:var(--mut);font-size:11px;font-weight:400}
.btns{display:flex;gap:8px;margin:10px 0;flex-wrap:wrap;align-items:center}
a.btn{background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none;font-size:12px;padding:8px 12px;border-radius:10px}
input.day{background:var(--card);border:1px solid var(--line);color:var(--ink);font:inherit;font-size:12px;padding:7px 9px;border-radius:10px}
.grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px}
.card .k{color:var(--mut);font-size:11px;margin-bottom:4px}
.card .v{font-size:20px;font-weight:700;line-height:1.1}
table{width:100%;border-collapse:collapse;font-size:12px;background:var(--card);border-radius:12px;overflow:hidden;margin-bottom:4px}
th,td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap;vertical-align:top}
th{color:var(--mut);font-weight:600;font-size:11px;background:#1b222a}
.h{color:var(--mut);font-size:10px;margin-top:2px;white-space:normal}
.chip{display:inline-block;background:#1b222a;border:1px solid var(--line);border-radius:8px;padding:3px 7px;margin:1px 0 1px 4px}
.scroll{overflow-x:auto;max-width:100%;border-radius:12px}
</style></head><body>
<h1>لوحة أرقام المشاريع</h1>
<div class="sub">لقطة الأرقام: <span dir="ltr">${esc(adminTime(d.stats_at))}</span> · ملف المشاريع: <span dir="ltr">${esc(adminTime(d.file_at))}</span>${d.file_error ? " · تعذّر قراءة الملف: " + esc(d.file_error) : ""}<br>كل قسم لوحده، وله تصدير CSV خاص + تصدير يوم واحد. <a href="/admin/data.csv" style="color:var(--acc)">تنزيل كل المشاريع CSV</a> · <a href="/admin/log" style="color:var(--acc)">JSON</a></div>
${body}
<script>
document.querySelectorAll('input.day').forEach(function(el){
  function sync(){var v=(el.value||'').trim();var a=document.querySelector('.dl[data-key="'+el.dataset.key+'"]');
    if(!a)return;a.href='/admin/data.csv?project='+encodeURIComponent(el.dataset.key)+(v?'&date='+v:'');a.textContent=v?('تنزيل '+v):'تنزيل يوم';}
  el.onchange=sync;sync();
});
</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
}

// ---------- 3.2 (18 Dec 2026): probe heartbeat ----------
// Runs in its OWN cron invocation and returns before any publishing code, so a beat that throws or
// times out cannot touch publishing. Read-only against the site; stores one KV key (same key every
// beat, which does not spend the 1,000-different-keys daily budget). Rollback: `wrangler rollback`.
async function heartbeatProbe(env) {
  const now = new Date();
  const UA_BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const UA_GBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  const get = async (url, ua) => {
    try { const r = await fetch(url, { headers: { "user-agent": ua } }); return { status: r.status, body: await r.text() }; }
    catch (e) { return { status: 0, body: "", error: String((e && e.message) || e) }; }
  };

  const home = await get(env.SITE + "/", UA_BROWSER);
  const gbot = await get(env.SITE + "/", UA_GBOT);
  const idx = await get(env.SITE + "/data/articles/index.json?t=" + Date.now(), UA_BROWSER);

  let newest = null, total = 0;
  try {
    const raw = JSON.parse(idx.body);
    const list = Array.isArray(raw) ? raw : (raw.articles || []);
    total = list.length;
    newest = list.map((a) => ({ date: a.date, path: a.path })).filter((a) => a.date)
      .sort((a, b) => new Date(b.date) - new Date(a.date))[0] || null;
  } catch (e) {}

  let late = true, slotIso = null;
  try {
    const hours = await slotHours();
    const hs = [...hours].sort((a, b) => a - b);
    let slot = null;
    for (const x of hs) {
      const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), x, 17, 0));
      if (at <= now) slot = at;
    }
    if (!slot) {
      const y = new Date(now.getTime() - 864e5), x = hs[hs.length - 1];
      slot = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), x, 17, 0));
    }
    slotIso = slot.toISOString();
    const graceMs = 25 * 60000;
    late = newest ? (now - slot >= graceMs && new Date(newest.date) < slot) : true;
  } catch (e) {}

  const edgeOk = home.status === 200 && gbot.status === 200;
  const freshOk = !!newest && !late;
  const out = {
    at: now.toISOString(), ok: edgeOk && freshOk,
    edge: { browser: home.status, googlebot: gbot.status, ok: edgeOk },
    fresh: { newest: newest && newest.date, path: newest && newest.path, slot: slotIso, late, total, ok: freshOk },
  };
  try { await kvPut(env, "probe:last", JSON.stringify(out)); } catch (e) { out.store_error = String((e && e.message) || e); }
  return out;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // Article narration: same bytes as the GitHub release asset, served from our own origin
    // as audio/mpeg (GitHub sends application/octet-stream + attachment, which Safari/iOS refuse).
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/audio/")) return handleAudioProxy(req, url);
    if (req.method === "POST" && url.pathname === `/tg/${env.WEBHOOK_PATH}`) {
      const update = await req.json().catch(() => null);
      if (update) {
        // Channel joins are counted by the td-joins worker; this bot owns messages, /start and photos.
        if (update.chat_member) ctx.waitUntil(env.JOINS.fetch(JOINS_URL, { method: "POST", headers: { "content-type": "application/json", "x-joins-secret": env.JOINS_SECRET || "" }, body: JSON.stringify(update) }).catch(() => {}));
        ctx.waitUntil(handleUpdate(env, update));
      }
      return json({ ok: true });
    }
    if (req.method === "POST" && url.pathname === `/tgdelete/${env.BROADCAST_SECRET}`) {
      // owner via main, 21 Dec 2026: remove duplicate channel posts by id. Read the ids back from the
      // channel before using it; it deletes what it is told and nothing else.
      const b = await req.json().catch(() => ({}));
      const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map((x) => +x).filter(Boolean).slice(0, 20);
      const out = [];
      for (const id of ids) out.push({ id, ...(await tgDeleteMessage(env, id)) });
      return json({ ok: out.length > 0 && out.every((x) => x.ok), results: out });
    }
    if (req.method === "POST" && url.pathname === `/broadcast/${env.BROADCAST_SECRET}`)
      return handleBroadcast(env, req);
    if (req.method === "GET" && url.pathname === "/deadlinkalerts") {
      // Test URLs already written before the filter above stay in KV; never hand them out as alerts.
      const rows = JSON.parse((await stGet(env, "deadlink-alerts")) || "[]");
      return json(rows.filter((r) => !/queue-probe|not-a-real-page/i.test(String((r && r.url) || ""))));
    }
    if (req.method === "GET" && url.pathname === "/fbtest") return json((JSON.parse((await stGet(env, "fbtest-log")) || "[]")).map((r) => ({ ...r, caption: r.caption || "" })));
    if (req.method === "POST" && url.pathname === "/fbpost") return handleFbPost(env, req);
    if ((req.method === "POST" || req.method === "DELETE") && url.pathname === "/fbpost/delete") return handleFbDelete(env, url, req);
    if (req.method === "GET" && url.pathname === "/social/sweep") return json(await socialDeadLinkSweep(env));
    if (req.method === "GET" && url.pathname === "/social/sweeplast") return json(JSON.parse((await stGet(env, "social-sweep")) || "null"));
    if (req.method === "GET" && url.pathname === "/social/queue") { const ks = (await env.SUBS.list({ prefix: "socialq:" })).keys; const rows = []; for (const k of ks) { try { rows.push({ key: k.name, ...JSON.parse((await stGet(env, k.name)) || "{}") }); } catch (e) {} } return json({ count: rows.length, rows }); }
    if (req.method === "GET" && url.pathname === "/social/queuefailed") return json(JSON.parse((await stGet(env, "socialq-failed")) || "[]"));
    if (req.method === "GET" && url.pathname === "/social/retry") return json(await retryDeferredSocial(env));
    if (req.method === "POST" && url.pathname === "/fbcarousel") return handleFbCarousel(env, req);
    if (req.method === "POST" && url.pathname === "/fbreel") return handleFbReel(env, req, url);
    if (req.method === "GET" && url.pathname === "/fbreel") return handleFbReelStatus(env, url);
    if (req.method === "GET" && url.pathname === "/fbstats") {
      try { return await handleFbStats(env, url, req); }
      catch (e) { return json({ ok: false, error: "fbstats failed: " + String((e && e.message) || e).slice(0, 200) }); }
    }
    if (req.method === "POST" && url.pathname === "/xpost") return handleXPost(env, req);
    if (req.method === "POST" && url.pathname === "/xpost/delete") return handleXDelete(env, req);
    if (req.method === "POST" && url.pathname === "/igcarousel") return handleIgCarousel(env, req);
    if (req.method === "POST" && url.pathname === "/igstory") return handleIgStory(env, req);
    if (url.pathname === "/hit" && (req.method === "POST" || req.method === "GET")) return handleHit(env, req, url);
    if (req.method === "GET" && url.pathname === "/hits") return hitsReport(env, url);
    if (req.method === "POST" && url.pathname === "/batchreport") return handleBatchReport(env, req);
    if (req.method === "POST" && url.pathname === "/statetest") {
      // owner via main, 21 Dec 2026: exercise the GitHub state store end to end on a throwaway tag
      // before it becomes the default. Touches only the "probe" shard of the tag it is given.
      const b = await req.json().catch(() => ({}));
      const tag = String(b.tag || "state-test").slice(0, 40);
      const key = String(b.key || "test:roundtrip").slice(0, 80);
      if (!key.startsWith("test:")) return json({ ok: false, error: "test keys only" }, 400);
      const val = String(b.value || "v" + Date.now()).slice(0, 200);
      const out = { tag, key };
      try {
        const t0 = Date.now();
        const before = await stReadShard(env, "probe", tag);
        out.ms_read1 = Date.now() - t0;
        const map = { ...before, [key]: { v: val } };
        const t1 = Date.now();
        out.wrote = await stWriteShard(env, "probe", map, tag);
        out.ms_write = Date.now() - t1;
        const t2 = Date.now();
        const after = await stReadShard(env, "probe", tag);
        out.ms_read2 = Date.now() - t2;
        out.back = after[key] ? after[key].v : null;
        const t3 = Date.now();
        delete map[key];
        out.deleted = await stWriteShard(env, "probe", map, tag);
        out.ms_delete = Date.now() - t3;
        const t4 = Date.now();
        const gone = await stReadShard(env, "probe", tag);
        out.ms_read3 = Date.now() - t4;
        out.gone = !gone[key];
        out.ok = !!out.wrote && out.back === val && out.gone;
      } catch (e) { out.ok = false; out.error = String(e && e.message); }
      return json(out);
    }
    if (req.method === "GET" && url.pathname === "/canary") return json({ ok: JSON.parse((await stGet(env, "canary:ok")) || "null"), fail: JSON.parse((await stGet(env, "canary:fail")) || "null") });
    if (req.method === "GET" && url.pathname === "/kvbudget") return json({ day: kvDay || new Date().toISOString().slice(0, 10), spent: kvSpent < 0 ? null : kvSpent, limit: KV_LIMIT, stop: KV_STOP });
    if (req.method === "GET" && url.pathname === "/batchlog") return json({ last: JSON.parse((await stGet(env, "batch-last")) || "null"), hist: JSON.parse((await stGet(env, "batch-log")) || "[]") });
    if (req.method === "POST" && url.pathname === "/fbstory") return handleFbStory(env, req);
    if (req.method === "GET" && url.pathname === "/fbstorylast") return json(JSON.parse((await stGet(env, "fbstory-last")) || "null"));
    if (req.method === "POST" && url.pathname === "/storydelete") return handleStoryDelete(env, req);
    if (req.method === "GET" && url.pathname === "/igcheck") return handleIgCheck(env, url);
    if (req.method === "GET" && url.pathname === "/igstories") return handleIgStories(env);
    // 21 Dec 2026 (owner via main): the evening brief went out three times in half an hour and nothing could
    // list the account's recent media to find the duplicates. Read-only.
    if (req.method === "GET" && url.pathname === "/igmedia") return handleIgMedia(env, url);
    if (req.method === "GET" && url.pathname === "/fbrecent") return handleFbRecent(env, url);
    if (req.method === "GET" && url.pathname === "/fbengage") return handleFbEngage(env, url);
    if (req.method === "GET" && url.pathname === "/iginsights") return handleIgInsights(env, url, req);
    if (req.method === "GET" && url.pathname === "/igstorylast") return json(JSON.parse((await stGet(env, "igstory-last")) || "null"));
    if (["/music", "/videoupload", "/videometa", "/videocover"].includes(url.pathname) && (req.method === "POST" || url.pathname === "/music")) return handleVideoStore(env, req, url);
    // 21 Dec 2026 (via main, from the TikTok agent): HEAD on a media path answered 404 because only GET was
    // routed, so any caller that checks a file with HEAD saw it missing while it was there.
    if ((req.method === "GET" || req.method === "HEAD") && (url.pathname.startsWith("/v/") || url.pathname.startsWith("/c/") || url.pathname.startsWith("/vmeta/"))) return handleMediaFile(env, url, req);
    if (req.method === "POST" && url.pathname === "/videopost") return handleVideoPost(env, req);
    if (req.method === "OPTIONS" && url.pathname.startsWith("/push/")) return new Response(null, { status: 204, headers: corsHeaders(req) });
    if (req.method === "POST" && url.pathname === "/push/subscribe") return handlePushSubscribe(env, req);
    if (req.method === "POST" && url.pathname === "/push/receipt") return handlePushReceipt(env, req);
    if (req.method === "GET" && url.pathname === "/push/latest") { const v = await stGet(env, "push:latest"); return jsonCors(req, v ? JSON.parse(v) : { title: "", url: env.SITE }); }
    if (req.method === "GET" && url.pathname === "/push/key") return jsonCors(req, { key: env.PUSH_PUBLIC || null });
    if (req.method === "GET" && url.pathname === "/push/count") return jsonCors(req, { count: await pushSubCount(env) });
    if (req.method === "GET" && url.pathname === "/push/lastsend") { const v = await stGet(env, "push:lastsend"); return jsonCors(req, v ? JSON.parse(v) : { note: "no send recorded yet" }); }
    if (req.method === "GET" && url.pathname === "/probe-dispatch") { const v = await stGet(env, "probe:dispatch"); return jsonCors(req, v ? JSON.parse(v) : { note: "no dispatch yet" }); }
    if (req.method === "GET" && url.pathname === "/beat") {
      let last = null; try { last = JSON.parse((await stGet(env, "beat:last")) || "null"); } catch (e) {}
      const by = {};
      for (const c of ["*/14 * * * *", "32 5,11,17 * * *", "30 14,15 * * *", "7,37 * * * *"]) by[c] = (await stGet(env, "beat:" + c)) || null;
      const ageMin = last ? Math.round((Date.now() - new Date(last.at).getTime()) / 60000) : null;
      return jsonCors(req, { last, age_minutes: ageMin, by_cron: by, now: new Date().toISOString() });
    }
    if (req.method === "GET" && url.pathname === "/push/log") {
      let log = [];
      try { log = JSON.parse((await stGet(env, "push:log")) || "[]"); } catch (e) { log = []; }
      const day = url.searchParams.get("day") || new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
      const rows = log.filter((r) => String(r.at || "").slice(0, 10) === day || String(new Date(new Date(r.at).getTime() + 2 * 3600e3).toISOString()).slice(0, 10) === day);
      const sum = { day, articles: rows.length, sent: rows.reduce((a, r) => a + (r.sent || 0), 0), failed: rows.reduce((a, r) => a + (r.failed || 0), 0), total: rows.reduce((a, r) => a + (r.total || 0), 0), reasons: [...new Set(rows.flatMap((r) => r.reasons || []))] };
      return jsonCors(req, { summary: sum, rows: rows.slice(0, 50) });
    }
    if (req.method === "POST" && url.pathname === "/pushtest") return handlePushTest(env, req);
    if (req.method === "POST" && url.pathname === "/pushnotify") return handlePushNotify(env, req);
    if (req.method === "GET" && url.pathname === "/videolast") { const o = {}; for (const k of Object.keys(MEDIA)) o[k] = JSON.parse((await stGet(env, "vid-last:" + k)) || "null"); return json(o); }
    // Owner via main, 21 Dec 2026: a scam account is using the channel's own title. Two small ops endpoints:
    // GET /tgchat answers what our chat actually is (type, linked discussion group, description) so an
    // impersonation question gets an evidence answer, and POST /tgdesc sets the description.
    // Owner via main, 21 Dec 2026: a chat id came in from a report and we need to know, literally, whether our
    // bot is in it and what Telegram answers. Read-only: getChat, getChatMemberCount, getChatAdministrators.
    if (req.method === "GET" && url.pathname === "/tgprobe") {
      if (!env.BOT_TOKEN) return json({ ok: false, error: "no bot token" }, 503);
      const chat = String(url.searchParams.get("chat") || "");
      if (!/^-?\d{5,}$/.test(chat)) return json({ ok: false, error: "bad chat id" }, 400);
      const call = async (m) => {
        const r = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}?chat_id=${chat}`)).json().catch((e) => ({ ok: false, error: { description: String(e.message || e) } }));
        return { ok: !!(r && r.ok), error: (r && (r.description || (r.error && r.error.description))) || null, error_code: (r && r.error_code) || null, result: (r && r.result) || null };
      };
      const g = await call("getChat");
      const cnt = await call("getChatMemberCount");
      const adm = await call("getChatAdministrators");
      const c = g.result || {};
      return json({
        chat_id: chat,
        getChat: { ok: g.ok, error: g.error, error_code: g.error_code, type: c.type || null, title: c.title || null, username: c.username || null, description: c.description || null, linked_chat_id: c.linked_chat_id || null, invite_link: c.invite_link || null },
        member_count: { ok: cnt.ok, error: cnt.error, count: cnt.result ?? null },
        administrators: { ok: adm.ok, error: adm.error, list: Array.isArray(adm.result) ? adm.result.map((a) => ({ id: a.user && a.user.id, username: (a.user && a.user.username) || null, name: [a.user && a.user.first_name, a.user && a.user.last_name].filter(Boolean).join(" "), status: a.status, is_bot: !!(a.user && a.user.is_bot) })) : null },
      });
    }
    if (req.method === "GET" && url.pathname === "/tgchat") {
      if (!env.BOT_TOKEN) return json({ ok: false, error: "no bot token" }, 503);
      const g = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChat?chat_id=${TGCHAT}`)).json().catch(() => ({}));
      const c = (g && g.result) || {};
      const out = { ok: !!(g && g.ok), type: c.type || null, title: c.title || null, username: c.username || null, description: c.description || null, linked_chat_id: c.linked_chat_id || null, error: (g && g.error && g.error.description) || null };
      // owner via main, 21 Dec 2026: the public preview's subscriber number lags, so the real count comes from the API
      try { const cnt = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMemberCount?chat_id=${TGCHAT}`)).json(); out.member_count = (cnt && cnt.ok) ? cnt.result : null; } catch (e) { out.member_count = null; }
      if (out.linked_chat_id) {
        const l = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChat?chat_id=${out.linked_chat_id}`)).json().catch(() => ({}));
        const lc = (l && l.result) || {};
        out.linked = { id: out.linked_chat_id, type: lc.type || null, title: lc.title || null, member_count: lc.member_count ?? null };
      }
      return json(out);
    }
    if (req.method === "POST" && url.pathname === "/tgdesc") {
      if (!env.BOT_TOKEN) return json({ ok: false, error: "no bot token" }, 503);
      const b = await req.json().catch(() => ({}));
      const desc = String(b.description || "").slice(0, 255);
      if (!desc) return json({ ok: false, error: "no description" }, 422);
      const r = await (await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setChatDescription`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: TGCHAT, description: desc }) })).json().catch(() => ({}));
      return json({ ok: !!(r && r.ok), error: (r && r.error && r.error.description) || null, sent_chars: desc.length });
    }
    if (req.method === "POST" && url.pathname === "/tgdigest") return handleTgDigest(env, req);
    if (req.method === "POST" && url.pathname === "/tgpost") return handleTgPost(env, req);
    if (req.method === "POST" && url.pathname === "/announce") return handleAnnounce(env, req);
    if (req.method === "POST" && url.pathname === "/ref") return handleRef(env, req);
    if (req.method === "GET" && url.pathname === "/stats") return handleStats(env, ctx);
    if (req.method === "GET" && (url.pathname === "/admin" || url.pathname === "/admin/")) return adminGate(req, env) || handleAdmin(env);
    if (req.method === "POST" && url.pathname === "/reel/upload") { const r0 = await handleReelUpload(env, req, url); return r0; }
    if (req.method === "POST" && url.pathname === "/reel/job") return handleReelJob(env, req);
    if (req.method === "GET" && url.pathname === "/reel/list") return handleReelList(env, req, url);
    if (req.method === "POST" && url.pathname === "/reel/publish") return handleReelPublish(env, req, url);
    if (req.method === "GET" && url.pathname === "/admin/log") return adminGate(req, env) || handleAdminLog(env);
    if (req.method === "GET" && url.pathname === "/admin/data.csv") return adminGate(req, env) || handleAdminCsv(env, url);
    if (req.method === "GET" && url.pathname === "/tokenhealth") return json(await tokenHealth(env));
    // read-only: the exact text the weekly price post would send today (nothing is posted)
    if (req.method === "GET" && url.pathname === "/tgpricepreview") { const d = await pricePostText(env); return json({ ok: !!d.text, as_of: d.as_of, best_as_of: d.best_as_of, models: d.models, chars: d.text ? d.text.length : 0, stale: !!d.stale, error: d.error || null, text: d.text || null }); }
    if (url.pathname === "/health") return json({ ok: true });
    // 3.2: the last probe beat, read-only. An outside reader watches `at` advance; a frozen
    // timestamp is how a dead or silently failing beat is detected from outside the worker.
    if (url.pathname === "/probe") return json(JSON.parse((await stGet(env, "probe:last")) || '{"ok":null,"at":null}'));
    if (url.pathname === "/alert-status") return json(JSON.parse((await stGet(env, "leak-cleanup-v1")) || '{"note":"not run"}'));
    // Country of the caller, for the consent gate (owner via main, 18 Dec 2026). The banner used to be
    // decided in the browser from the device timezone and language, so a visitor in Cairo on an
    // en-GB browser got it. Cloudflare knows the country of the request, so the page asks here instead.
    // Nothing is stored and nothing is logged: the answer is the country code and nothing else.
    if (url.pathname === "/geo") {
      const c = (req.cf && req.cf.country) || "";
      return new Response(JSON.stringify({ country: c }), {
        headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" },
      });
    }
    return new Response("not found", { status: 404 });
  },
  async scheduled(event, env, ctx) {
    const cron = (event && event.cron) || "";
    // Heartbeat on EVERY scheduled invocation, before any branch (owner via main, 18 Dec 2026):
    // /stats.updated only moves when a stats collection runs, so it never proved the cron fired.
    // This writes the cron name and the time whatever the outcome, so a silent schedule is visible.
    // 21 Dec 2026: the KV free tier allows 1,000 writes a day and this beat alone wrote twice every 14
    // minutes. The day's quota ran out at 16:40 Cairo and every ledger write after it failed (the batch
    // report answered 500 "KV put() limit exceeded"). One write per 10 minutes is enough to prove the
    // schedule alive: /beat's alarm is 20 minutes, so two consecutive skips cannot hide a dead cron.
    const beatAt = new Date().toISOString();
    // Awaited, not waitUntil: a backgrounded write was dropped when the invocation ended, and /beat sat
    // four hours stale while the cron was perfectly alive.
    try {
      let prev = null;
      try { prev = JSON.parse((await stGet(env, "beat:last")) || "null"); } catch (e) { prev = null; }
      const ageMs = prev && prev.at ? Date.now() - Date.parse(prev.at) : Infinity;
      if (!(ageMs < 10 * 60e3)) {
        await kvPut(env, "beat:last", JSON.stringify({ cron, at: beatAt }), { expirationTtl: 172800 }, "high");
        if (cron) await kvPut(env, "beat:" + cron, beatAt, { expirationTtl: 172800 }, "high");
      }
    } catch (e) { console.log("beat write failed:", e && e.message); }
    try { await stateCanary(env, cron); } catch (e) { console.log("canary threw:", e && e.message); }
    // 22 Dec 2026: the batch dispatch runs first, before anything that can spend the invocation's
    // subrequest budget. It is what actually publishes; the rest of the tick can wait a round.
    ctx.waitUntil(batchDispatch(env).then((r) => console.log('batch dispatch:', JSON.stringify(r))).catch((e) => console.log('batch dispatch failed:', e.message)));
    // Awaited, so "alert-chat" is set before pipelineGuard can run in this same invocation (19 Dec 2026).
    try { await leakCleanup(env); } catch (e) { console.log("leak cleanup failed:", e && e.message); }
    // Two keys a tick, and only every third tick: every state write is two or three GitHub calls and the
    // cron has to keep enough subrequests for the batch dispatch, which is what actually publishes.
    if (Math.floor(Date.now() / 60000) % 3 === 0) ctx.waitUntil(stateMigrateStep(env).then((r) => console.log("state migrate:", JSON.stringify(r))).catch((e) => console.log("state migrate failed:", e && e.message)));
    // One-shot (owner via main, 22 Dec 2026): the 21 Dec carousel went out on Instagram at 19:17Z but its
    // record was never written, so /stats still showed 20 Dec. Backfilled from the API's own media id.
    if (Date.now() < Date.parse("2026-12-22T06:00:00Z") && !(await stGet(env, "backfill:igcar:2026-12-21"))) {
      try {
        const cur = JSON.parse((await stGet(env, "igcar-last")) || "null");
        if (!cur || String(cur.date || "") < "2026-12-21") {
          await kvPut(env, "igcar-last", JSON.stringify({ date: "2026-12-21", ok: true, status: "published", media_id: "18102600563444112", permalink: "https://www.instagram.com/p/DhONY0zI0_f/", slides: 7, backfilled: true, at: "2026-12-21T19:17:12.000Z" }), { expirationTtl: 60 * 60 * 24 * 30 }, "high");
        }
        await kvPut(env, "backfill:igcar:2026-12-21", "done", { expirationTtl: 60 * 60 * 24 * 30 }, "high");
      } catch (e) { console.log("igcar backfill failed:", e && e.message); }
    }
    // One-shot (owner via main, 21 Dec 2026): the duplicate channel posts. Keeps 142 of 142/143/145 and
    // 140 of 140/146. Idempotent - a second pass finds nothing to delete - and it stops itself at the
    // deadline below, so it can never remove anything later.
    if (Date.now() < Date.parse("2026-12-22T02:30:00Z") && !(await stGet(env, "dup-clean-20261221"))) {
      try {
        const gone = [];
        for (const id of [143, 145, 146]) { const r = await tg(env, "deleteMessage", { chat_id: env.CHANNEL, message_id: id }); gone.push({ id, ok: !!(r && r.ok) }); }
        console.log("dup cleanup:", JSON.stringify(gone));
        await kvPut(env, "dup-clean-20261221", "done", { expirationTtl: 60 * 60 * 24 * 30 }, "high");
      } catch (e) { console.log("dup cleanup failed:", e && e.message); }
    }
    // 3.2 (18 Dec 2026): the probe has its own cron invocation and returns here, before any
    // publishing code runs. A failing beat cannot reach publishing. Rollback: `wrangler rollback`.
    if (cron === "7,37 * * * *") {
      ctx.waitUntil(heartbeatProbe(env).then((r) => console.log("probe beat:", JSON.stringify(r))).catch((e) => console.log("probe beat failed:", e.message)));
      return;
    }
    // The probes workflow must be dispatched from here: its own GitHub cron never fires in this repo
    // (4 runs on 18 Dec, all from pushes, none from the schedule), so the monitoring was blind.
    // Every 4th */14 beat = roughly hourly. Its own try/catch: a failed dispatch can never touch publishing.
    if (cron === "*/14 * * * *") {
      ctx.waitUntil((async () => {
        try {
          // The tick counter used to be a KV key written every 14 minutes (103 writes a day) only to
          // reach every 4th tick. The clock is free: */14 fires at :00 :14 :28 :42 :56, so :28 is exactly
          // once an hour and no key has to be written to know it.
          const tickMin = new Date().getUTCMinutes();
          const n = 4;
          if (tickMin === 28) {
            // Not autoDispatch: that skips whenever ANY recent run exists, and probes.yml also runs on
            // every push to main, so all afternoon it read "recent run" and never dispatched (18 Dec).
            // Only our own dispatches count as recent here; a push run does not mean the schedule ran.
            const H = { authorization: "Bearer " + env.GH_DISPATCH_TOKEN, "user-agent": "td-bot", accept: "application/vnd.github+json" };
            let r = { skipped: "no token" };
            if (env.GH_DISPATCH_TOKEN) {
              const lr = await fetch("https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/probes.yml/runs?per_page=20", { headers: H });
              const runs = lr.ok ? ((await lr.json()).workflow_runs || []) : [];
              const mine = runs.filter((x) => x.event === "workflow_dispatch");
              const recent = mine.find((x) => Date.now() - new Date(x.created_at).getTime() < 45 * 60e3);
              if (recent) r = { skipped: "our dispatch is recent", run: recent.id, at: recent.created_at };
              else {
                const d = await fetch("https://api.github.com/repos/OsamaELfeky567/techdosenews/actions/workflows/probes.yml/dispatches", { method: "POST", headers: H, body: JSON.stringify({ ref: "main" }) });
                r = { dispatched: d.status };
              }
            }
            await kvPut(env, "probe:dispatch", JSON.stringify({ at: new Date().toISOString(), tick: n, r }));
            console.log("probes dispatch:", JSON.stringify(r));
          }
        } catch (e) { console.log("probes dispatch failed:", e && e.message); }
      })());
    }
    if (cron === "30 14,15 * * *") {
      ctx.waitUntil(fbCarouselCron(env, true).then((r) => console.log('fb carousel cron:', JSON.stringify(r))).catch((e) => console.log('fb carousel cron failed:', e.message)));
      return;
    }
    if (cron === "32 5,11,17 * * *") {
      // the slot dispatcher is retired (12 Dec, trend-driven publishing); this cron now just nudges the
      // same trend cadence so an idle hour still gets a run.
      ctx.waitUntil(autoDispatch(env, "generate.yml", 30).then((r) => console.log('trend dispatch (cron):', JSON.stringify(r))).catch((e) => console.log('trend dispatch failed:', e.message)));
      return;
    }
    ctx.waitUntil(pipelineGuard(env).then((r) => { if (r && r.ok === false) console.log("pipeline guard:", JSON.stringify(r)); }).catch((e) => console.log("pipeline guard failed:", e.message)));
    ctx.waitUntil(retryDeferredSocial(env).then((r) => { if (r && (r.sent.length || r.dropped.length)) console.log("social retry:", JSON.stringify(r)); }).catch((e) => console.log("social retry failed:", e.message)));
    // 21 Dec 2026: hourly, not every 14 minutes. The sweep is the second biggest KV writer (a candidate
    // key per suspect per run) and a dead link does not appear and vanish inside an hour.
    ctx.waitUntil((async () => {
      try {
        const last = await stGet(env, "deadlink:lastrun");
        if (last && Date.now() - Date.parse(last) < 55 * 60e3) return;
        await kvPut(env, "deadlink:lastrun", new Date().toISOString(), { expirationTtl: 172800 }).catch(() => {});
        const r = await socialDeadLinkSweep(env);
        if (r && (r.dead || []).length) console.log("dead-link sweep:", JSON.stringify(r));
      } catch (e) { console.log("dead-link sweep failed:", e && e.message); }
    })());
    ctx.waitUntil(dailyTools(env, false).then((r) => console.log('daily tools:', JSON.stringify(r))).catch((e) => console.log('daily tools failed:', e.message)));
    ctx.waitUntil(igCarouselCron(env).then((r) => console.log('ig carousel cron:', JSON.stringify(r))).catch((e) => console.log('ig carousel cron failed:', e.message)));
    ctx.waitUntil(mediaCron(env).then((r) => console.log('video cron:', JSON.stringify(r))).catch((e) => console.log('video cron failed:', e.message)));
    ctx.waitUntil(reelDue(env).then((r) => { if (r.length) console.log('reel due:', JSON.stringify(r)); }).catch((e) => console.log('reel due failed:', e.message)));
    // The daily Telegram digest is retired (owner 12 Dec 2026): every article now posts to the channel,
    // so a digest on top of it is duplication. The /tgdigest endpoint stays for manual use.
    ctx.waitUntil(fbCarouselCron(env, false).then((r) => { if (!r.skipped) console.log('fb carousel retry:', JSON.stringify(r)); }).catch((e) => console.log('fb carousel retry failed:', e.message)));
    // self-dispatch only covers a MISSED scheduled run: the article workflow runs three times a day
    // (07:17 / 13:17 / 19:17 Cairo), so the net only acts inside a slot hour and nothing is dispatched overnight.
    const cairoH = +new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date());
    // never dispatch inside the first 17 minutes of a slot hour: the workflow's slot gate reads the
    // previous slot then and skips the run (wasted, and the slot keeps waiting for the :32 dispatcher)
    const utcNow = new Date();
    const pastSlotMinute = utcNow.getUTCMinutes() >= 17;
    // In a slot hour the guard is the slot dispatcher, not the run-age gate: the three slots are 4-5 h apart,
    // so the previous slot's run always looks "recent" and the old 200-minute gate swallowed the 13:17 UTC slot
    // on 11 Dec (the 11:32 run was 116 minutes old). slotDispatch checks the published index and any queued run.
    // Owner decision 12 Dec 2026: publishing is trend-driven, not clock-driven. No slot gate: dispatch
    // generate.yml whenever the last run is older than 30 minutes, all day (06:00-01:00 Cairo). The workflow
    // itself decides whether a candidate is worth publishing, and keeps a 20-minute minimum gap.
    // 19 Dec 2026 (owner via main): the gate used to equal the intended 40-minute cadence while this cron
    // ticks every 14 minutes, so a tick that found a 18-39 minute old run skipped it and the next one found
    // 58-79 - a real interval of ~80 minutes, not 40. The gate now sits below the cadence on purpose.
    // 24 hours (owner, 20 Dec 23:54): publishing no longer waits for a morning hour.
    if (true) ctx.waitUntil(pacedDispatch(env).then((r) => console.log('paced dispatch:', JSON.stringify(r))).catch((e) => console.log('paced dispatch failed:', e.message)));

    if (cairoH >= 7 && cairoH < 24) ctx.waitUntil(autoDispatch(env, "trend-desk.yml", 200).then((r) => console.log('trend dispatch:', JSON.stringify(r))).catch((e) => console.log('trend dispatch failed:', e.message)));
    // GitHub's own scheduler cannot be relied on (Actions disruption 7 Dec 2026 left every cron dead in this
    // repo), so the workflows that only had a cron get a keeper here. Each call is gated by the age of that
    // workflow's last run, so nothing is dispatched twice and an idle repo costs one API read per tick.
    if (cairoH >= 7 && cairoH < 23) {
      ctx.waitUntil(autoDispatch(env, "tts-keeper.yml", 25).then((r) => console.log('tts keeper dispatch:', JSON.stringify(r))).catch((e) => console.log('tts keeper dispatch failed:', e.message)));
      ctx.waitUntil(autoDispatch(env, "publish-keeper.yml", 5 * 60).then((r) => console.log('publish keeper dispatch:', JSON.stringify(r))).catch((e) => console.log('publish keeper dispatch failed:', e.message)));
    }
    // Phone prices: GitHub's own crons (02:17 and 06:17 Cairo) are dead in this repo, so the keeper owns it.
    // A short gate in the early Cairo morning (UTC 01:00-05:00) refreshes the file before the day starts, so
    // as_of is today's date by the time anyone looks; the rest of the day keeps the long fallback gate.
    const utcH = new Date().getUTCHours();
    const priceGate = utcH >= 1 && utcH <= 5 ? 6 * 60 : 20 * 60;
    ctx.waitUntil(autoDispatch(env, "phone-prices.yml", priceGate).then((r) => console.log('phone prices dispatch:', JSON.stringify(r), 'gate', priceGate)).catch((e) => console.log('phone prices dispatch failed:', e.message)));
    ctx.waitUntil(weeklyPhonePrices(env).then((r) => console.log('phone prices:', JSON.stringify(r))).catch((e) => console.log('phone prices failed:', e.message)));
    ctx.waitUntil(figuresDispatch(env).then((r) => { if (r && !r.skipped) console.log('figures dispatch:', JSON.stringify(r)); }).catch((e) => console.log('figures dispatch failed:', e.message)));
    ctx.waitUntil(collectStats(env).catch((e) => console.log("stats failed:", e.message)));
  },
};
