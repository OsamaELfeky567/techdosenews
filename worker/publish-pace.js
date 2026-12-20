// Publishing is event driven (owner via main, 20 Dec 2026 23:54, his own words: "I am leaving you the
// management, I do not want you to set times or limits for publishing ... it goes out automatically at any
// hour, any time. The important thing is that publishing never stops.").
//
// So there is no plan, no window and no ceiling. The only thing this decides is whether a dispatch now would
// be wasted: the generator already refuses to publish twice inside 20 minutes, and the duplicate filter
// rejects a story that is already on the site. A tick that finds an article published moments ago waits;
// every other tick dispatches, day or night.
export const MIN_GAP = 20;   // the generator's own minimum between two articles
export const TREND_AFTER = 90; // with no new article for this long, the trend desk is asked for fresh candidates

export function pace({ minute, indexOk = true, newestMinute = null, newestAgeMin = null, minGap = MIN_GAP }) {
  if (indexOk === false) return { allow: false, reason: "article index unreadable - waiting for the next tick", wantTrend: false };
  // newestAgeMin is the authoritative age (it survives midnight); newestMinute is the fallback when the
  // newest article was published today.
  const age = Number.isFinite(newestAgeMin) ? newestAgeMin : (newestMinute != null && Number.isFinite(minute) ? minute - newestMinute : null);
  if (age != null && age < minGap) return { allow: false, reason: "last article " + age + " min ago (min " + minGap + ")", wait_min: minGap - age, wantTrend: false };
  return { allow: true, age, wantTrend: age == null || age >= TREND_AFTER };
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

// Age in minutes of the newest article in the index, whatever day it was published.
export function newestAgeMinutes(index, now = Date.now()) {
  let best = 0;
  for (const a of index || []) {
    if (!a || !a.date) continue;
    const t = Date.parse(a.date);
    if (t > best) best = t;
  }
  return best ? Math.max(0, Math.round((now - best) / 60000)) : null;
}
