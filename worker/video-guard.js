// Idempotent Facebook creation for one publish slot (main, 20 Dec 2026).
//
// Why this exists: on 20 Dec the midday video created FB video 2232402680818131, the call returned
// ok:false, the workflow retried 59s later and created a second FB video 1876010453733295 for the
// same asset. The old code only recorded res.fb after a successful finish, so a failed attempt left
// a live video on the page with nothing written down, and every retry made another one.
//
// The rules here:
// 1. The slot marker is written the moment Facebook hands back an id, before upload or finish. A
//    retry that finds a marker resumes that video instead of creating a new one.
// 2. A definite rejection from Facebook (an error object) is not ambiguity: no video exists, so a
//    retry may create one.
// 3. An ambiguous result (a throw, a timeout, or a reply with no id) is treated as "maybe created".
//    Nothing is created again until the page has been checked for a video with the same caption, and
//    on the next call that check runs twice, 10s apart, because Facebook can surface a video late.
//    Only after both checks miss is a single create allowed, and the marker is cleared first.

const TTL = 60 * 60 * 24 * 14;

export const slotKey = (date, kind) => `vidfb:${date}:${kind}`;
export const ambigKey = (date, kind) => `vidfb-ambig:${date}:${kind}`;

async function readJson(store, key) {
  try {
    const raw = await store.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

async function putJson(store, key, value) {
  await store.put(key, JSON.stringify(value), { expirationTtl: TTL });
}

// create({ onId }) -> { id } | { definite: true, error } | { error } (no id, not definite)
// resume(id) -> whatever the caller needs to finish an existing video
// verify(caption) -> { id } | null  (looks for an already-created video with this caption)
export async function ensureFbVideo({ store, date, kind, caption, create, resume, verify, sleep, now = () => Date.now() }) {
  const key = slotKey(date, kind);

  const prev = await readJson(store, key);
  if (prev && prev.id) {
    const out = { id: prev.id, how: "resume" };
    if (resume) out.resume = await resume(prev.id);
    return out;
  }

  const ambiguousBefore = await store.get(ambigKey(date, kind));
  if (ambiguousBefore) {
    for (let i = 0; i < 2; i++) {
      const found = await verify(caption);
      if (found && found.id) {
        await putJson(store, key, { id: found.id, at: now(), how: "verified" });
        await store.delete(ambigKey(date, kind));
        return { id: found.id, how: "verified" };
      }
      if (i === 0) await sleep(10000);
    }
    // Two checks, ten seconds apart, and nothing on the page: the earlier attempt really did fail.
    await store.delete(ambigKey(date, kind));
  }

  const remember = async (id) => {
    await putJson(store, key, { id, at: now(), phase: "start" });
    await store.delete(ambigKey(date, kind));
  };

  let created;
  try {
    created = await create({ onId: remember });
  } catch (e) {
    await store.put(ambigKey(date, kind), "1", { expirationTtl: TTL });
    const found = await verify(caption);
    if (found && found.id) {
      await putJson(store, key, { id: found.id, at: now(), how: "verified" });
      await store.delete(ambigKey(date, kind));
      return { id: found.id, how: "verified" };
    }
    return { ambiguous: true, error: String((e && e.message) || e).slice(0, 150) };
  }

  if (created && created.id) return { id: created.id, how: "created" };
  if (created && created.definite) return { error: created.error || "create rejected" };

  // No id and no definite error: maybe it was created and the reply was lost.
  await store.put(ambigKey(date, kind), "1", { expirationTtl: TTL });
  const found = await verify(caption);
  if (found && found.id) {
    await putJson(store, key, { id: found.id, at: now(), how: "verified" });
    await store.delete(ambigKey(date, kind));
    return { id: found.id, how: "verified" };
  }
  return { ambiguous: true, error: (created && created.error) || "no id returned" };
}

export async function clearSlot(store, date, kind) {
  await store.delete(slotKey(date, kind));
  await store.delete(ambigKey(date, kind));
}
