// Publish pacing for the site (20 Dec 2026, owner via main).
//
// The problem this fixes: on 20 Dec all six articles were live before noon (07:02, 07:47, 08:47, 10:29,
// 11:01, 11:57 Cairo) and the site then sat empty for nine hours, which is the opposite of what was
// asked ("the site is active all day"). The cap is not the issue and generation is not touched: the
// worker simply stops dispatching generate.yml until the day's next planned time has arrived.
//
// The plan spreads the same six articles across 07:00-21:00. A slot whose run publishes nothing does
// not advance the count, so the next tick retries it until something lands or the day ends.

// 20 Dec 2026, second pass (owner via main): six articles ended at 11:57 and the site was empty for eleven
// hours. The ceiling is not the owner's number ("unlimited articles ... not the bar", 12 Dec), so the plan is
// now twelve slots across 07:00-23:00, no gap longer than 90 minutes. The cap is what the quota allows; the
// spread is the priority, not the count.
export const PLAN = [
  7 * 60, 8 * 60 + 30, 10 * 60, 11 * 60 + 30, 13 * 60, 14 * 60 + 30,
  16 * 60, 17 * 60 + 30, 19 * 60, 20 * 60 + 30, 22 * 60, 23 * 60,
];

// No ceiling (owner via main, 20 Dec 2026, his own words: "unlimited articles ... not the bar"): any story
// that clears the quality gates publishes. The plan is only a schedule - it decides WHEN, never whether.
export const CAP = Infinity;
export const MIN_GAP = 45; // minutes between publishes once the planned slots are used up

// count: articles already published today (Cairo). minute: Cairo minutes from midnight.
// indexOk: false when the article index could not be read. That must never read as "zero articles today":
// on 20 Dec the index fetch failed inside the worker, the count came back 0, and run 752 was dispatched
// after the cap was already reached. Unknown is a reason to wait for the next tick, not to publish.
export function pace({ count, minute, indexOk = true, newestMinute = null, plan = PLAN, minGap = MIN_GAP }) {
  if (indexOk === false) return { allow: false, reason: "article index unreadable - waiting for the next tick", slot: null };
  const open = plan[0], close = plan[plan.length - 1];
  if (minute < open) return { allow: false, reason: "before 07:00 Cairo", slot: open };
  if (minute > close) return { allow: false, reason: "after 23:00 Cairo", slot: null };
  if (count < plan.length) {
    const slot = plan[count];
    if (minute < slot) {
      const hh = String(Math.floor(slot / 60)).padStart(2, "0"), mm = String(slot % 60).padStart(2, "0");
      return { allow: false, reason: "next slot " + hh + ":" + mm + " (" + (slot - minute) + " min away)", slot, wait_min: slot - minute };
    }
    return { allow: true, slot, count, beyondPlan: false };
  }
  // Past the planned slots there is no ceiling: keep publishing, one at least every minGap minutes.
  if (newestMinute != null && minute - newestMinute < minGap) {
    return { allow: false, reason: "last article " + (minute - newestMinute) + " min ago (min " + minGap + ")", slot: null, wait_min: minGap - (minute - newestMinute) };
  }
  return { allow: true, slot: null, count, beyondPlan: true };
}

// Cairo minutes from midnight for an ISO timestamp.
export function cairoMinute(iso) {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return +p.slice(0, 2) * 60 + +p.slice(3, 5);
}

// Count today's articles from the published index.
export function countToday(index, todayCairo) {
  if (!Array.isArray(index)) return 0;
  return index.filter((a) => {
    if (!a || !a.date) return false;
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(a.date)) === todayCairo;
  }).length;
}
