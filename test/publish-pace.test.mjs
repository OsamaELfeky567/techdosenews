import test from "node:test";
import assert from "node:assert/strict";
import { pace, cairoMinute, countToday, newestAgeMinutes, MIN_GAP, TREND_AFTER } from "../worker/publish-pace.js";

test("publishing is event driven: any hour, as long as nothing landed in the last 20 minutes", () => {
  assert.equal(pace({ minute: 3 * 60, newestAgeMin: 240 }).allow, true, "3am with the last article 4h old publishes");
  assert.equal(pace({ minute: 15 * 60, newestAgeMin: 240 }).allow, true, "mid afternoon too");
  assert.equal(pace({ minute: 14 * 60, newestAgeMin: 5 }).allow, false, "five minutes after the last one waits");
  assert.equal(pace({ minute: 14 * 60, newestAgeMin: MIN_GAP }).allow, true, "exactly at the gap it goes");
});

test("no window and no ceiling: midnight is not a wall", () => {
  assert.equal(pace({ minute: 23 * 60 + 59, newestAgeMin: 60 }).allow, true);
  assert.equal(pace({ minute: 0, newestAgeMin: 60 }).allow, true);
  assert.equal(pace({ minute: 5 * 60, newestAgeMin: 60 }).allow, true);
});

test("an unreadable index never reads as an empty day", () => {
  const p = pace({ minute: 20 * 60, indexOk: false });
  assert.equal(p.allow, false);
  assert.match(p.reason, /unreadable/);
});

test("the trend desk is asked only when nothing has landed for a while", () => {
  assert.equal(pace({ minute: 12 * 60, newestAgeMin: 10 }).wantTrend, false);
  assert.equal(pace({ minute: 12 * 60, newestAgeMin: TREND_AFTER }).wantTrend, true);
  assert.equal(pace({ minute: 12 * 60, newestAgeMin: null }).wantTrend, true, "an empty index asks the trend desk");
});

test("the age survives midnight: yesterday's article is not 'today at 23:59'", () => {
  const idx = [{ date: new Date(Date.now() - 3 * 3600e3).toISOString() }];
  const age = newestAgeMinutes(idx);
  assert.ok(age >= 179 && age <= 181, "three hours is three hours: " + age);
  assert.equal(newestAgeMinutes([]), null);
});

test("cairoMinute and countToday read Cairo, not UTC", () => {
  assert.equal(cairoMinute("2026-12-20T05:02:11Z"), 7 * 60 + 2);
  assert.equal(cairoMinute("2026-12-20T21:53:00Z"), 23 * 60 + 53);
  const idx = [
    { date: "2026-12-20T05:02:11Z" }, // 07:02 Cairo on the 20th
    { date: "2026-12-20T09:57:25Z" }, // 11:57 Cairo on the 20th
    { date: "2026-12-19T21:53:00Z" }, // 23:53 Cairo on the 19th
  ];
  assert.equal(countToday(idx, "2026-12-20"), 2);
  assert.equal(countToday(idx, "2026-12-19"), 1);
  assert.equal(countToday(null, "2026-12-20"), 0);
});
