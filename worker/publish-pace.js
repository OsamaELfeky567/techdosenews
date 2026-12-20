// Publish pacing for the site (20 Dec 2026, owner via main).
//
// The problem this fixes: on 20 Dec all six articles were live before noon (07:02, 07:47, 08:47, 10:29,
// 11:01, 11:57 Cairo) and the site then sat empty for nine hours, which is the opposite of what was
// asked ("the site is active all day"). The cap is not the issue and generation is not touched: the
// worker simply stops dispatching generate.yml until the day's next planned time has arrived.
//
// The plan spreads the same six articles across 07:00-21:00. A slot whose run publishes nothing does
// not advance the count, so the next tick retries it until something lands or the day ends.

export const PLAN = [7 * 60, 9 * 60 + 20, 11 * 60 + 40, 14 * 60, 16 * 60 + 20, 19 * 60];

export const CAP = 6;

// count: articles already published today (Cairo). minute: Cairo minutes from midnight.
// indexOk: false when the article index could not be read. That must never read as "zero articles today":
// on 20 Dec the index fetch failed inside the worker, the count came back 0, and run 752 was dispatched
// after the cap was already reached. Unknown is a reason to wait for the next tick, not to publish.
export function pace({ count, minute, indexOk = true, plan = PLAN, cap = CAP }) {
  if (indexOk === false) return { allow: false, reason: "article index unreadable - waiting for the next tick", slot: null };
  if (count >= cap) return { allow: false, reason: "daily cap reached (" + count + "/" + cap + ")", slot: null };
  const slot = plan[Math.min(count, plan.length - 1)];
  if (minute < slot) {
    const hh = String(Math.floor(slot / 60)).padStart(2, "0"), mm = String(slot % 60).padStart(2, "0");
    return { allow: false, reason: "next slot " + hh + ":" + mm + " (" + (slot - minute) + " min away)", slot, wait_min: slot - minute };
  }
  return { allow: true, slot, count, remaining: cap - count };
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
