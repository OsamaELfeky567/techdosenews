// Facebook page story (photo). Morning and evening slots, Cairo-time aware so DST needs no cron edits.
// Env: FB_PAGE_TOKEN, FB_PAGE_ID, KV binding SUBS.
const FBG = "https://graph.facebook.com/v21.0/";
const fjson = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8" } });
const fbPost = async (path, body) => {
 const r = await fetch(FBG + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
 return r.json();
};
const fbGet = async (path) => {
 const r = await fetch(FBG + path);
 return r.json().catch(() => ({}));
};
const cairoClock = (nowMs) => {
 const d = new Date(nowMs);
 const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
 const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
 const [h, m] = hm.split(":").map(Number);
 return { date, min: h * 60 + m, hhmm: hm };
};
// slot windows in Cairo minutes. A cron that fires in the other DST season lands outside and is skipped.
const SLOTS = { morning: [6 * 60 + 30, 9 * 60 + 30], evening: [20 * 60 + 30, 23 * 60] };
// One-day incident hold: the evening card for this date did go up, but the KV record of it could not
// be written (daily write quota, 13 Dec 2026), so a retry has no way to know it already posted.
// Held until the slot is over; remove this entry once the story path is signed off.
const HOLD = {
 "2026-12-13:evening": "posted tonight but its record failed (KV quota) - held so a retry cannot post another copy",
};

const postedKey = (date, slot) => "fbstory:" + date + ":" + slot;
const pendingKey = (date, slot) => "fbstory:" + date + ":" + slot + ":photo";

// The page's own STORIES, not its photo uploads. A story that is live right now is the only
// durable evidence that this slot already went up; a normal feed post in the same window is not.
async function storyInWindow(env, minutes, nowMs) {
 const r = await fbGet(`${env.FB_PAGE_ID}/stories?fields=id,creation_time,media_type,media_id&limit=25&access_token=${env.FB_PAGE_TOKEN}`);
 const list = Array.isArray(r.data) ? r.data : [];
 for (const s of list) {
 const t = Date.parse(s.creation_time);
 if (!Number.isNaN(t) && nowMs - t < minutes * 60000) return { id: s.id, creation_time: s.creation_time, media_type: s.media_type, media_id: s.media_id, age_min: Math.round((nowMs - t) / 60000) };
 }
 return null;
}

async function kvGetJson(env, key) {
 try { const raw = await env.SUBS.get(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
async function kvPutJson(env, key, value) {
 try { await env.SUBS.put(key, JSON.stringify(value), { expirationTtl: 172800 }); return true; } catch (e) { return false; }
}

export async function handleFbStory(env, req) {
 try { return await fbStoryBody(env, req); }
 catch (e) { return fjson({ ok: false, error: String((e && e.message) || e), step: "uncaught" }, 500); }
}
async function fbStoryBody(env, req) {
 const body = await req.json().catch(() => ({}));
 const imageUrl = String(body.image_url || "");
 const slot = String(body.slot || "");
 const force = body.force === true;
 const dry = body.dry === true;
 if (!imageUrl) return fjson({ ok: false, error: "image_url required" }, 400);
 if (!SLOTS[slot]) return fjson({ ok: false, error: "slot must be morning or evening" }, 400);
 if (!env.FB_PAGE_TOKEN || !env.FB_PAGE_ID) return fjson({ ok: false, error: "fb not configured" }, 503);
 const nowMs = Number(env.FB_STORY_NOW || 0) || Date.now();
 const { date, min, hhmm } = cairoClock(nowMs);
 const [from, to] = SLOTS[slot];
 if (!dry && !force && (min < from || min > to)) return fjson({ ok: true, skipped: "outside " + slot + " window", cairo: hhmm });
 const held = HOLD[date + ":" + slot];
 if (held && !force) return fjson({ ok: false, held: true, error: held, slot, date, cairo: hhmm }, 409);

 const pKey = postedKey(date, slot);
 const pendKey = pendingKey(date, slot);
 if (!force && (await env.SUBS.get(pKey))) return fjson({ ok: true, skipped: "already posted " + slot, date });

 // Only stories created since this slot opened count.
 const windowMin = Math.max(0, min - from);
 const pending = await kvGetJson(env, pendKey);
 const seenStory = await storyInWindow(env, windowMin, nowMs);

 if (body.probe === true) {
 return fjson({ ok: true, probe: true, slot, date, cairo: hhmm, pending_photo_id: pending && pending.photo_id || null, story_in_window: seenStory, would_skip: !force && !pending && !!seenStory });
 }
 if (body.debug === true) return fjson({ ok: true, debug: true, slot, date, cairo: hhmm, pending, story_in_window: seenStory });

 // A previous attempt uploaded a photo and the story call never confirmed. If that photo is now
 // a live story, the attempt did work: record it and stop. Otherwise retry with the SAME photo.
 if (pending && pending.photo_id && seenStory && seenStory.media_id === pending.photo_id) {
 try {
 await env.SUBS.put(pKey, new Date(nowMs).toISOString(), { expirationTtl: 172800 });
 await env.SUBS.delete(pendKey);
 } catch (e) {}
 return fjson({ ok: true, skipped: "already posted " + slot + " (story found on the page)", slot, date, photo_id: pending.photo_id, story: seenStory });
 }
 if (!force && !pending && seenStory) {
 return fjson({ ok: true, skipped: "a story already went up in this window", slot, date, story: seenStory });
 }
 if (dry) return fjson({ ok: true, dry: true, would_post: true, slot, date, cairo: hhmm, image_url: imageUrl, reuse_photo_id: pending && pending.photo_id || null });

 const out = { ok: false, slot, date, image_url: imageUrl };
 let photoId = null;
 if (pending && pending.photo_id && (!pending.image_url || pending.image_url === imageUrl)) {
 photoId = pending.photo_id;
 out.photo_id = photoId;
 out.reused_photo = true;
 } else {
 const ph = await fbPost(`${env.FB_PAGE_ID}/photos`, { url: imageUrl, published: "false", access_token: env.FB_PAGE_TOKEN });
 if (!ph.id) return fjson({ ...out, error: ph.error?.message || "photo upload failed" }, 502);
 photoId = ph.id;
 out.photo_id = photoId;
 // Record the uploaded photo BEFORE the story call: if that call fails or its reply is lost, the
 // retry reuses this exact photo instead of uploading another one.
 out.pending_recorded = await kvPutJson(env, pendKey, { photo_id: photoId, image_url: imageUrl, at: new Date(nowMs).toISOString() });
 }

 const st = await fbPost(`${env.FB_PAGE_ID}/photo_stories`, { photo_id: photoId, access_token: env.FB_PAGE_TOKEN });
 if (st.success || st.post_id) {
 out.ok = true;
 out.post_id = st.post_id || "ok";
 // the story is live now: never let a KV failure look like a failed post, because the caller
 // retries on failure and that is how the same story went up three times on 13 Dec 2026
 try {
 await env.SUBS.put(pKey, new Date(nowMs).toISOString(), { expirationTtl: 172800 });
 await env.SUBS.put("fbstory-last", JSON.stringify({ ...out, at: new Date(nowMs).toISOString() }), { expirationTtl: 172800 });
 await env.SUBS.delete(pendKey);
 } catch (e) { out.record_error = String((e && e.message) || e); }
 } else {
 out.error = st.error?.message || "story failed";
 out.story_raw = st;
 out.retry_hint = "retry the same image_url; this worker reuses photo_id " + photoId + " instead of uploading another photo";
 }
 return fjson(out, out.ok ? 200 : 502);
}
