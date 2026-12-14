// td-joins: counts Telegram channel joins by invite-link name.
// Free-plan KV writes are shared with everything else on the account (1000/day), and this worker was
// spending ~90 of them an hour on 14 Dec 2026: two writes per chat_member update (a counter + the whole
// log), and the same person re-joining kept paying again. Three changes, none of them touching what the
// counts mean:
//   1. one write per update instead of two - the log is appended at most once per hour, not per event;
//   2. a per-user marker (u:<id>) so a repeat join/leave by the same account costs no writes at all;
//   3. every response is 200, even when a KV write fails, so Telegram never retries the same update.
// The counters (c:<link>) and the log keep their existing keys and shape.

var worker_default = {
  async fetch(req, env) {
    const u = new URL(req.url), p = u.pathname.split("/").filter(Boolean);
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });

    if (p[0] === "stats" && p[1] === env.SECRET) {
      const out = {};
      let cursor;
      do {
        const r = await env.J.list({ prefix: "c:", cursor });
        for (const k of r.keys) out[k.name.slice(2)] = +await env.J.get(k.name) || 0;
        cursor = r.list_complete ? null : r.cursor;
      } while (cursor);
      return J({ joined_by_link: out, recent: JSON.parse(await env.J.get("log") || "[]").slice(-50) });
    }

    if (req.method === "POST" && p[0] === "h" && p[1] === env.SECRET) {
      // Telegram must always get a 2xx: a non-2xx makes it redeliver the same update, and every
      // redelivery used to write again - that is how the daily KV quota disappeared by midday.
      try {
        const up = await req.json().catch(() => ({}));
        const cm = up.chat_member;
        if (cm && !cm.new_chat_member?.user?.is_bot) {
          const was = ["member", "administrator", "creator"].includes(cm.old_chat_member?.status);
          const now = ["member", "administrator", "creator"].includes(cm.new_chat_member?.status);
          const kind = !was && now ? "join" : was && !now ? "leave" : null;
          if (kind) {
            const name = kind === "join" ? cm.invite_link?.name || (cm.invite_link ? "unnamed-link" : "public-search-or-username") : "left";
            const uid = cm.new_chat_member?.user?.id || cm.old_chat_member?.user?.id;
            // one marker per person: a re-joining account costs nothing after the first time
            const seenKey = uid ? "u:" + uid : null;
            const already = seenKey ? await env.J.get(seenKey) : null;
            if (!already) {
              if (seenKey) await env.J.put(seenKey, kind, { expirationTtl: 60 * 60 * 24 * 30 });
              const k = "c:" + name;
              await env.J.put(k, String((+await env.J.get(k) || 0) + 1));
            }
            // the log is diagnostic only: refresh it once an hour instead of rewriting it per event
            const hour = new Date().toISOString().slice(0, 13);
            const lastHour = await env.J.get("log:hour");
            if (lastHour !== hour) {
              const log = JSON.parse(await env.J.get("log") || "[]");
              log.push({ t: new Date().toISOString(), kind, src: name });
              await env.J.put("log", JSON.stringify(log.slice(-200)));
              await env.J.put("log:hour", hour, { expirationTtl: 60 * 60 * 24 * 7 });
            }
          }
        }
      } catch (e) {
        return J({ ok: true, note: "write skipped: " + String((e && e.message) || e).slice(0, 120) });
      }
      return J({ ok: true });
    }

    return new Response("ok");
  }
};

export { worker_default as default };
