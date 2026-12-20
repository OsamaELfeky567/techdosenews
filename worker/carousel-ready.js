// Pre-slot readiness for the daily Facebook carousel (20 Dec 2026, owner via main).
//
// The 17:30 Cairo post missed on 20 Dec: the worker's own cron fired at 17:30:58 and found the
// carousel meta not live; the next retry at 17:42:51 found the same, and the files only answered 200
// from 17:44:53. The publish time and the content stay exactly as they are; what changes is that the
// files are verified live BEFORE 17:00, and a rebuild is asked for when they are not, so the 17:30
// slot never depends on a propagation that lands late.

export const WINDOW_START = 16 * 60 + 30; // 16:30 Cairo: first readiness look
export const WINDOW_END = 17 * 60 + 30;   // 17:30 Cairo: the publish slot itself takes over
export const MIN_GAP_MIN = 20;            // never ask for a rebuild more than once per 20 minutes

// metaStatus: HTTP status of carousel/fb-<date>/meta.json
// images: [{ url, status }]
export function readinessOf({ metaStatus, images = [] }) {
  if (metaStatus !== 200) return { ready: false, reason: "meta not live", status: metaStatus };
  if (images.length < 2) return { ready: false, reason: "too few images", count: images.length };
  const missing = images.filter((i) => i.status !== 200);
  if (missing.length) return { ready: false, reason: "image not live", missing: missing.map((i) => i.url) };
  return { ready: true, images: images.length };
}

export function shouldCheck({ minute, lastCheckAt, now = Date.now(), minGapMin = MIN_GAP_MIN }) {
  if (minute < WINDOW_START || minute >= WINDOW_END) return { check: false, reason: "outside the readiness window" };
  if (lastCheckAt && now - lastCheckAt < minGapMin * 60000) return { check: false, reason: "checked " + Math.round((now - lastCheckAt) / 60000) + " minutes ago" };
  return { check: true };
}

// A rebuild is only worth asking for when something is missing and we have not just asked.
export function shouldRebuild({ verdict, lastDispatchAt, now = Date.now(), minGapMin = MIN_GAP_MIN }) {
  if (!verdict || verdict.ready) return { rebuild: false, reason: "nothing missing" };
  if (lastDispatchAt && now - lastDispatchAt < minGapMin * 60000) {
    return { rebuild: false, reason: "rebuild asked " + Math.round((now - lastDispatchAt) / 60000) + " minutes ago" };
  }
  return { rebuild: true, reason: verdict.reason };
}
