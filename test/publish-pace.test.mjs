import test from "node:test";
import assert from "node:assert/strict";
import { pace, cairoMinute, countToday, PLAN, CAP } from "../worker/publish-pace.js";

const at = (h, m) => h * 60 + m;

test("20 Dec replay: six articles done by 11:57 means nothing more is dispatched until 14:00", () => {
  const r = pace({ count: 6, minute: at(11, 57) });
  assert.equal(r.allow, false);
  assert.match(r.reason, /daily cap/);
});

test("the plan spreads six articles across 07:00-21:00, not into the morning", () => {
  assert.deepEqual(PLAN, [at(7, 0), at(9, 20), at(11, 40), at(14, 0), at(16, 20), at(19, 0)]);
  assert.equal(pace({ count: 0, minute: at(6, 59) }).allow, false);
  assert.equal(pace({ count: 0, minute: at(7, 0) }).allow, true);
  assert.equal(pace({ count: 1, minute: at(8, 30) }).allow, false);
  assert.equal(pace({ count: 1, minute: at(9, 20) }).allow, true);
  assert.equal(pace({ count: 5, minute: at(18, 59) }).allow, false);
  assert.equal(pace({ count: 5, minute: at(19, 0) }).allow, true);
});

test("a slot whose run published nothing keeps retrying instead of skipping to the next slot", () => {
  // count stays 2 after 11:40, so every tick from 11:40 on is allowed until a third article lands
  assert.equal(pace({ count: 2, minute: at(11, 40) }).allow, true);
  assert.equal(pace({ count: 2, minute: at(12, 30) }).allow, true);
  assert.equal(pace({ count: 3, minute: at(12, 30) }).allow, false, "once it lands, the next slot gates again");
});

test("the cap is unchanged at six", () => {
  assert.equal(CAP, 6);
  assert.equal(pace({ count: 6, minute: at(19, 30) }).allow, false);
});

test("cairoMinute and countToday read Cairo, not UTC", () => {
  assert.equal(cairoMinute("2026-12-20T05:02:11Z"), at(7, 2));
  assert.equal(cairoMinute("2026-12-20T21:53:00Z"), at(23, 53));
  const idx = [
    { date: "2026-12-20T05:02:11Z" }, // 07:02 Cairo on the 20th
    { date: "2026-12-20T09:57:25Z" }, // 11:57 Cairo on the 20th
    { date: "2026-12-19T21:53:00Z" }, // 23:53 Cairo on the 19th
  ];
  assert.equal(countToday(idx, "2026-12-20"), 2);
  assert.equal(countToday(idx, "2026-12-19"), 1);
  assert.equal(countToday(null, "2026-12-20"), 0);
});

test("an unreadable index never reads as an empty day", () => {
  const p = pace({ count: 0, minute: 20 * 60, indexOk: false });
  assert.equal(p.allow, false);
  assert.match(p.reason, /unreadable/);
});
