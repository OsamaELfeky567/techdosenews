// Idempotent Facebook creation for one publish slot (main, 20 Dec 2026).
//
// Why this exists: on 20 Dec the midday video created FB video 2232402680818131, the call returned
// ok:false, the workflow retried 59s later and created a second FB video 1876010453733295 for the
// same asset. The old code only recorded res.fb after a successful finish, so a failed attempt left
// a live video on the page with nothing written down, and every retry made another one.
//
// The rules here (main, 20 Dec, second pass):
// 1. The slot marker is written the moment Facebook hands back an id, before upload or finish. A
//    retry that finds a marker resumes that video instead of creating a new one.
// 2. A definite rejection from Facebook before anything was created (an error object, no id) is not
//    ambiguity: no video exists, so a later attempt may create one.
// 3. An error after creation became possible (a throw, a timeout, a reply with no id) is NOT proof
//    that creation failed. Two reads that find nothing do not prove it either. The slot is deferred
//    for review instead: nothing is created again automatically.
// 4. A video carrying the same caption is a matching signal, not an identity. When one is found it
//    is adopted and flagged for review, so a person confirms it before the slot counts as done.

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
// verify(caption) -> { id } | null  (a video with the same caption; a signal, not an identity)
export async function ensureFbVideo({ store, date, kind, caption, create, resume, verify, sleep, now = () => Date.now() }) {
  const key = slotKey(date, kind);

  const prev = await readJson(store, key);
  if (prev && prev.id) {
    const out = { id: prev.id, how: prev.how === "matched-caption" ? "matched-caption" : "resume" };
    if (prev.needs_review) out.needs_review = true;
    if (resume) out.resume = await resume(prev.id);
    return out;
  }

  // A slot whose earlier create may have landed. Never create again on our own: look once, adopt a
  // caption match for review, otherwise leave the slot deferred.
  if (await store.get(ambigKey(date, kind))) {
    const found = await verify(caption);
    if (found && found.id) {
      await putJson(store, key, { id: found.id, at: now(), how: "matched-caption", needs_review: true });
      return { id: found.id, how: "matched-caption", needs_review: true };
    }
    return { deferred: true, reason: "an earlier create may have landed and nothing was found on the page" };
  }

  const remember = async (id) => {
    await putJson(store, key, { id, at: now(), phase: "start" });
    await store.delete(ambigKey(date, kind));
  };

  let created;
  try {
    created = await create({ onId: remember });
  } catch (e) {
    // the request may or may not have landed
    await store.put(ambigKey(date, kind), "1", { expirationTtl: TTL });
    const found = await verify(caption);
    if (found && found.id) {
      await putJson(store, key, { id: found.id, at: now(), how: "matched-caption", needs_review: true });
      return { id: found.id, how: "matched-caption", needs_review: true };
    }
    return { deferred: true, reason: String((e && e.message) || e).slice(0, 150) };
  }

  if (created && created.id) return { id: created.id, how: "created" };
  if (created && created.definite) return { error: created.error || "create rejected", definite: true };

  await store.put(ambigKey(date, kind), "1", { expirationTtl: TTL });
  const found = await verify(caption);
  if (found && found.id) {
    await putJson(store, key, { id: found.id, at: now(), how: "matched-caption", needs_review: true });
    return { id: found.id, how: "matched-caption", needs_review: true };
  }
  return { deferred: true, reason: (created && created.error) || "no id returned" };
}

export async function clearSlot(store, date, kind) {
  await store.delete(slotKey(date, kind));
  await store.delete(ambigKey(date, kind));
}
