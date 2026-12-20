import test from "node:test";
import assert from "node:assert/strict";
import { readinessOf, shouldCheck, shouldRebuild, WINDOW_START, WINDOW_END } from "../worker/carousel-ready.js";

const at = (h, m) => h * 60 + m;
const imgs = (statuses) => statuses.map((s, i) => ({ url: `https://td-arabi.com/carousel/fb-2026-12-20/0${i + 1}.jpg`, status: s }));

test("all seven images live and meta 200: ready, no rebuild", () => {
  const v = readinessOf({ metaStatus: 200, images: imgs([200, 200, 200, 200, 200, 200, 200]) });
  assert.equal(v.ready, true);
  assert.equal(v.images, 7);
  assert.equal(shouldRebuild({ verdict: v }).rebuild, false);
});

test("the 20 Dec case: meta 404 is caught before 17:00 and a rebuild is asked for", () => {
  const v = readinessOf({ metaStatus: 404, images: [] });
  assert.equal(v.ready, false);
  assert.equal(v.reason, "meta not live");
  const r = shouldRebuild({ verdict: v, now: Date.now() });
  assert.equal(r.rebuild, true);
});

test("one image missing is not ready, and names the image", () => {
  const v = readinessOf({ metaStatus: 200, images: imgs([200, 404, 200, 200, 200, 200, 200]) });
  assert.equal(v.ready, false);
  assert.equal(v.reason, "image not live");
  assert.match(v.missing[0], /02\.jpg/);
});

test("too few images is not ready even when every one of them answers 200", () => {
  const v = readinessOf({ metaStatus: 200, images: imgs([200]) });
  assert.equal(v.ready, false);
  assert.equal(v.reason, "too few images");
});

test("the readiness window is 16:30 to 17:30 and the publish slot is untouched", () => {
  assert.equal(shouldCheck({ minute: at(16, 29) }).check, false);
  assert.equal(shouldCheck({ minute: WINDOW_START }).check, true);
  assert.equal(shouldCheck({ minute: at(17, 0) }).check, true);
  assert.equal(shouldCheck({ minute: WINDOW_END }).check, false, "at 17:30 the publish path owns it");
  assert.equal(WINDOW_END, 17 * 60 + 30);
});

test("a second rebuild is not asked for inside 20 minutes", () => {
  const now = Date.now();
  const v = readinessOf({ metaStatus: 404, images: [] });
  assert.equal(shouldRebuild({ verdict: v, now }).rebuild, true);
  assert.equal(shouldRebuild({ verdict: v, now, lastDispatchAt: now - 5 * 60000 }).rebuild, false);
  assert.equal(shouldRebuild({ verdict: v, now, lastDispatchAt: now - 25 * 60000 }).rebuild, true);
});

test("checks are throttled too, so every cron tick does not refetch", () => {
  const now = Date.now();
  assert.equal(shouldCheck({ minute: at(16, 40), now }).check, true);
  assert.equal(shouldCheck({ minute: at(16, 40), now, lastCheckAt: now - 5 * 60000 }).check, false);
  assert.equal(shouldCheck({ minute: at(16, 40), now, lastCheckAt: now - 21 * 60000 }).check, true);
});
