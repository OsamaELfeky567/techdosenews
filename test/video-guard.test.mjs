import test from "node:test";
import assert from "node:assert/strict";
import { ensureFbVideo, slotKey, ambigKey } from "../worker/video-guard.js";

function fakeStore(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}

const noSleep = async () => {};

test("a created id is remembered and a second call resumes instead of creating again", async () => {
  const store = fakeStore();
  let creates = 0;
  const opts = {
    store, date: "2026-12-20", kind: "midday", caption: "vivo Y05e", sleep: noSleep,
    verify: async () => null,
    create: async ({ onId }) => { creates++; await onId("111"); return { id: "111" }; },
  };
  const a = await ensureFbVideo(opts);
  assert.equal(a.id, "111");
  assert.equal(a.how, "created");
  assert.equal(creates, 1);
  assert.ok(store.m.has(slotKey("2026-12-20", "midday")));

  let resumed = null;
  const b = await ensureFbVideo({ ...opts, resume: async (id) => { resumed = id; return { ok: true }; } });
  assert.equal(b.id, "111");
  assert.equal(b.how, "resume");
  assert.equal(resumed, "111");
  assert.equal(creates, 1, "no second create");
});

test("20 Dec case: id handed back, then the call fails; the retry resumes the same video", async () => {
  const store = fakeStore();
  let creates = 0;
  const opts = {
    store, date: "2026-12-20", kind: "midday", caption: "vivo Y05e", sleep: noSleep,
    verify: async () => null,
    create: async ({ onId }) => {
      creates++;
      await onId("2232402680818131");
      throw new Error("upload timed out");
    },
  };
  const a = await ensureFbVideo(opts);
  assert.equal(a.ambiguous, true);
  assert.equal(creates, 1);

  const b = await ensureFbVideo({ ...opts, resume: async () => ({ ok: true }) });
  assert.equal(b.id, "2232402680818131");
  assert.equal(b.how, "resume");
  assert.equal(creates, 1, "the failed attempt's video is reused, never recreated");
});

test("no id and no definite error is ambiguous: nothing is created again until the page is checked", async () => {
  const store = fakeStore();
  let creates = 0, verifies = 0;
  const opts = {
    store, date: "2026-12-20", kind: "midday", caption: "vivo Y05e", sleep: noSleep,
    verify: async () => { verifies++; return null; },
    create: async () => { creates++; return { error: "gateway timeout" }; },
  };
  const a = await ensureFbVideo(opts);
  assert.equal(a.ambiguous, true);
  assert.equal(creates, 1);
  assert.ok(store.m.has(ambigKey("2026-12-20", "midday")));

  // next call: two verifications, ten seconds apart, then a single create is allowed
  const b = await ensureFbVideo({ ...opts, create: async ({ onId }) => { creates++; await onId("222"); return { id: "222" }; } });
  assert.equal(b.id, "222");
  assert.equal(creates, 2);
  assert.equal(verifies, 3, "one on the failed call, two before the retry");
  assert.equal(store.m.has(ambigKey("2026-12-20", "midday")), false);
});

test("ambiguous create is resolved by finding the video on the page", async () => {
  const store = fakeStore();
  let creates = 0;
  const a = await ensureFbVideo({
    store, date: "2026-12-20", kind: "noon", caption: "cap", sleep: noSleep,
    verify: async () => ({ id: "333" }),
    create: async () => { creates++; throw new Error("socket hang up"); },
  });
  assert.equal(a.id, "333");
  assert.equal(a.how, "verified");
  assert.equal(creates, 1);
  assert.equal(JSON.parse(store.m.get(slotKey("2026-12-20", "noon"))).id, "333");
});

test("a definite rejection is not ambiguity: the next attempt may create", async () => {
  const store = fakeStore();
  let creates = 0;
  const opts = {
    store, date: "2026-12-20", kind: "evening", caption: "cap", sleep: noSleep,
    verify: async () => { throw new Error("verify must not run on a definite rejection"); },
    create: async () => { creates++; return { definite: true, error: "invalid token" }; },
  };
  const a = await ensureFbVideo(opts);
  assert.equal(a.error, "invalid token");
  assert.equal(a.ambiguous, undefined);
  assert.equal(store.m.has(ambigKey("2026-12-20", "evening")), false);

  const b = await ensureFbVideo({ ...opts, create: async ({ onId }) => { creates++; await onId("444"); return { id: "444" }; } });
  assert.equal(b.id, "444");
  assert.equal(creates, 2);
});

test("slots are independent: another kind or day is not blocked by a marker", async () => {
  const store = fakeStore();
  const opts = {
    store, caption: "cap", sleep: noSleep, verify: async () => null,
    create: async ({ onId }) => { const id = String(Math.random()).slice(2, 8); await onId(id); return { id }; },
  };
  const a = await ensureFbVideo({ ...opts, date: "2026-12-20", kind: "am" });
  const b = await ensureFbVideo({ ...opts, date: "2026-12-20", kind: "pm" });
  const c = await ensureFbVideo({ ...opts, date: "2026-12-21", kind: "am" });
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.id, c.id);
});
