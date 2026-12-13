// Facebook page story (photo). Morning and evening slots, Cairo-time aware so DST needs no cron edits.
// Env: FB_PAGE_TOKEN, FB_PAGE_ID, KV binding SUBS.
const FBG = "https://graph.facebook.com/v21.0/";
const fjson = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8" } });
const fbPost = async (path, body) => {
  const r = await fetch(FBG + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const cairoClock = () => {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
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

// A story photo that already went up in this slot window, read back from Facebook itself.
// KV can be unavailable (daily write quota, 13 Dec 2026) and then the record of a successful post is
// lost; the page's own uploaded photos are the durable evidence, so a retry can never post twice.
const fbGet = async (path) => {
  const r = await fetch(FBG + path);
  return r.json().catch(() => ({}));
};
async function photoInWindow(env, minutes, debug) {
  const r = await fbGet(`${env.FB_PAGE_ID}/photos?type=uploaded&fields=id,created_time&limit=8&access_token=${env.FB_PAGE_TOKEN}`);
  if (debug) return { raw: r };
  const list = Array.isArray(r.data) ? r.data : [];
  const now = Date.now();
  for (const p of list) {
    const t = Date.parse(p.created_time);
    if (!Number.isNaN(t) && now - t < minutes * 60000) return { id: p.id, created_time: p.created_time, age_min: Math.round((now - t) / 60000) };
  }
  return null;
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
  const { date, min, hhmm } = cairoClock();
  const [from, to] = SLOTS[slot];
  if (!dry && !force && (min < from || min > to)) return fjson({ ok: true, skipped: "outside " + slot + " window", cairo: hhmm });
  const held = HOLD[date + ":" + slot];
  if (held && !force) return fjson({ ok: false, held: true, error: held, slot, date, cairo: hhmm }, 409);
  const key = "fbstory:" + date + ":" + slot;
  if (!force && (await env.SUBS.get(key))) return fjson({ ok: true, skipped: "already posted " + slot, date });
  // second guard that does not depend on KV: did a photo already go up inside this slot window?
  // only photos created since this slot opened count: a carousel post two hours earlier must never
  // make the story look "already posted"
  const windowMin = Math.max(0, min - from);
  const seen = await photoInWindow(env, windowMin, body.debug === true);
  if (body.probe === true) return fjson({ ok: true, probe: true, slot, date, cairo: hhmm, would_skip: !!seen && !force && !body.debug, seen });
  if (!force && seen) return fjson({ ok: true, skipped: "a photo already went up in this window", slot, date, photo: seen });
  if (dry) return fjson({ ok: true, dry: true, would_post: true, slot, date, cairo: hhmm, image_url: imageUrl });
  const out = { ok: false, slot, date, image_url: imageUrl };
  const ph = await fbPost(`${env.FB_PAGE_ID}/photos`, { url: imageUrl, published: "false", access_token: env.FB_PAGE_TOKEN });
  if (!ph.id) return fjson({ ...out, error: ph.error?.message || "photo upload failed" }, 502);
  out.photo_id = ph.id;
  const st = await fbPost(`${env.FB_PAGE_ID}/photo_stories`, { photo_id: ph.id, access_token: env.FB_PAGE_TOKEN });
  if (st.success || st.post_id) {
    out.ok = true;
    out.post_id = st.post_id || "ok";
    if (!dry) {
      // the story is live now: never let a KV failure look like a failed post, because the caller
      // retries on failure and that is how the same story went up three times on 13 Dec 2026
      try {
        await env.SUBS.put(key, new Date().toISOString(), { expirationTtl: 172800 });
        await env.SUBS.put("fbstory-last", JSON.stringify({ ...out, at: new Date().toISOString() }), { expirationTtl: 172800 });
      } catch (e) { out.record_error = String((e && e.message) || e); }
    }
  } else {
    out.error = st.error?.message || "story failed";
    out.story_raw = st;
  }
  return fjson(out, out.ok ? 200 : 502);
}
