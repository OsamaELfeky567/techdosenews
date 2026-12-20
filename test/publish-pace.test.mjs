import test from "node:test";
import assert from "node:assert/strict";
import { pace, cairoMinute, countToday, PLAN, CAP } from "../worker/publish-pace.js";

const at = (h, m) => h * 60 + m;

test("20 Dec replay: at 11:57 with six published, the next planned slot still gates", () => {
  const r = pace({ count: 6, minute: at(11, 57) });
  assert.equal(r.allow, false);
  assert.match(r.reason, /next slot/);
});

test("no ceiling: past the planned slots it keeps publishing every 45 minutes until 23:00", () => {
  assert.equal(pace({ count: 12, minute: at(20, 0), newestMinute: at(19, 50) }).allow, false);
  assert.equal(pace({ count: 12, minute: at(20, 40), newestMinute: at(19, 50) }).allow, true);
  assert.equal(pace({ count: 30, minute: at(22, 59), newestMinute: at(22, 10) }).allow, true);
  assert.equal(pace({ count: 30, minute: at(23, 30), newestMinute: at(22, 10) }).allow, false, "the day closes at 23:00");
  assert.equal(pace({ count: 0, minute: at(6, 30) }).allow, false, "and opens at 07:00");
});

test("the plan spreads twelve articles across 07:00-23:00, not into the morning", () => {
  assert.deepEqual(PLAN, [at(7, 0), at(8, 30), at(10, 0), at(11, 30), at(13, 0), at(14, 30), at(16, 0), at(17, 30), at(19, 0), at(20, 30), at(22, 0), at(23, 0)]);
  assert.ok(PLAN.every((m, i) => i === 0 || m - PLAN[i - 1] <= 90), 'no gap longer than 90 minutes');
  assert.equal(pace({ count: 0, minute: at(6, 59) }).allow, false);
  assert.equal(pace({ count: 0, minute: at(7, 0) }).allow, true);
  assert.equal(pace({ count: 1, minute: at(8, 29) }).allow, false);
  assert.equal(pace({ count: 1, minute: at(8, 30) }).allow, true);
  assert.equal(pace({ count: 9, minute: at(20, 29) }).allow, false);
  assert.equal(pace({ count: 9, minute: at(20, 30) }).allow, true);
  assert.equal(pace({ count: 10, minute: at(21, 59) }).allow, false);
  assert.equal(pace({ count: 10, minute: at(22, 0) }).allow, true);
});

test("a slot whose run published nothing keeps retrying instead of skipping to the next slot", () => {
  // count stays 2 after 10:00, so every tick from 10:00 on is allowed until a third article lands
  assert.equal(pace({ count: 2, minute: at(10, 0) }).allow, true);
  assert.equal(pace({ count: 2, minute: at(12, 30) }).allow, true);
  assert.equal(pace({ count: 3, minute: at(10, 30) }).allow, false, "once it lands, the next slot gates again");
  assert.equal(pace({ count: 3, minute: at(11, 30) }).allow, true);
});

test("there is no cap any more", () => {
  assert.equal(CAP, Infinity);
  assert.equal(pace({ count: 40, minute: at(19, 30), newestMinute: at(18, 0) }).allow, true);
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
