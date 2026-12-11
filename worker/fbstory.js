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

export async function handleFbStory(env, req) {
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
  const key = "fbstory:" + date + ":" + slot;
  if (!force && (await env.SUBS.get(key))) return fjson({ ok: true, skipped: "already posted " + slot, date });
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
      await env.SUBS.put(key, new Date().toISOString(), { expirationTtl: 172800 });
      await env.SUBS.put("fbstory-last", JSON.stringify({ ...out, at: new Date().toISOString() }), { expirationTtl: 172800 });
    }
  } else {
    out.error = st.error?.message || "story failed";
    out.story_raw = st;
  }
  return fjson(out, out.ok ? 200 : 502);
}
