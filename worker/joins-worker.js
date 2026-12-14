// td-joins: counts Telegram channel joins by invite-link name.
//
// Why this file exists: on 14 Dec 2026 this worker spent ~90 of the account's 1000 daily KV writes
// every hour. Two causes, both fixed here without changing what the counters mean:
//
//  1. Every chat_member update wrote twice - the counter and the whole log array. The log is
//     diagnostic only, so it is now refreshed at most once an hour.
//  2. A KV write that failed threw out of fetch(), so Cloudflare answered 500 and Telegram redelivered
//     the same update - which wrote again. The handler now always answers 200, and a failed write is
//     reported as `counted:false` instead of looking like a success.
//
// The counter keeps its exact meaning: every join and every leave still counts once. No user id is
// stored anywhere, so nothing new is kept about a person.

// TEMPORARY PAUSE (owner decision 14 Dec 2026): the KV daily write quota is shared with publishing, and
// these join events were spending ~40-50 of the 1000 writes every hour. While paused this worker still
// receives and accepts every event and still answers 200, but writes nothing: the counters below keep the
// values they had when the pause started and are reported as paused, never as zero or as fresh numbers.
// Resume: set PAUSED to false and deploy - nothing else changes.
const PAUSED = true;
const PAUSED_SINCE = "2026-12-14T04:10:00Z";

var worker_default = {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname.split("/").filter(Boolean);
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
    // No configured secret means the endpoint cannot verify anyone: refuse to process anything at all
    // rather than falling through to a friendly "ok" that looks like a healthy, authenticated service.
    if (!env.SECRET) return J({ ok: false, error: "not configured" }, 503);
    const given = req.headers.get("x-joins-secret") || p[1] || "";
    const authed = given.length === env.SECRET.length && [...given].every((c, i) => c === env.SECRET[i]);
    if (!authed) return J({ ok: false, error: "forbidden" }, 403);

    if (p[0] === "stats") {
      const out = {};
      let cursor;
      do {
        const r = await env.J.list({ prefix: "c:", cursor });
        for (const k of r.keys) out[k.name.slice(2)] = +await env.J.get(k.name) || 0;
        cursor = r.list_complete ? null : r.cursor;
      } while (cursor);
      return J({
        measurement: PAUSED ? "paused" : "live",
        paused_since: PAUSED ? PAUSED_SINCE : null,
        note: PAUSED ? "join counting is paused to protect the shared KV write quota; the numbers below are frozen at " + PAUSED_SINCE + " and are not current" : undefined,
        joined_by_link: out,
        recent: JSON.parse(await env.J.get("log") || "[]").slice(-50),
      });
    }

    if (req.method === "POST" && p[0] === "h") {
      let counted = false, note = null;
      try {
        const up = await req.json().catch(() => ({}));
        const cm = up.chat_member;
        if (cm && !cm.new_chat_member?.user?.is_bot) {
          const was = ["member", "administrator", "creator"].includes(cm.old_chat_member?.status);
          const now = ["member", "administrator", "creator"].includes(cm.new_chat_member?.status);
          const kind = !was && now ? "join" : was && !now ? "leave" : null;
          if (kind && PAUSED) return J({ ok: true, counted: false, paused: true, kind });
          if (kind) {
            const name = kind === "join" ? cm.invite_link?.name || (cm.invite_link ? "unnamed-link" : "public-search-or-username") : "left";
            const k = "c:" + name;
            await env.J.put(k, String((+await env.J.get(k) || 0) + 1));
            counted = true;
            // the log is diagnostic: one refresh an hour, not one rewrite per event
            const hour = new Date().toISOString().slice(0, 13);
            if ((await env.J.get("log:hour")) !== hour) {
              const log = JSON.parse(await env.J.get("log") || "[]");
              log.push({ t: new Date().toISOString(), kind, src: name });
              await env.J.put("log", JSON.stringify(log.slice(-200)));
              await env.J.put("log:hour", hour, { expirationTtl: 60 * 60 * 24 * 7 });
            }
          }
        }
      } catch (e) {
        note = "not counted, storage unavailable: " + String((e && e.message) || e).slice(0, 120);
      }
      // always 2xx: a non-2xx makes Telegram redeliver the same update, and every redelivery wrote again
      return J(note ? { ok: true, counted, note } : { ok: true, counted });
    }

    return new Response("ok");
  }
};

export { worker_default as default };
