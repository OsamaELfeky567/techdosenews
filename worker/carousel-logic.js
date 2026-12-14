// Pure decision logic for the Instagram daily carousel.
//
// Kept out of worker.js so every branch can be tested without publishing anything.
// Owner decision 14 Dec 2026 (after 13 Dec posted two carousels):
//   - a post that landed is never re-posted because the record write failed;
//   - an ambiguous or timed-out reply is never reported as success and never retried
//     automatically; the account read decides, and unverified is its own state;
//   - when neither the KV guard nor the account can be read, hold instead of posting.

// Cairo is UTC+2 in winter and UTC+3 in summer, so the day window is derived from the
// date itself instead of a fixed offset.
export function cairoDayWindow(date) {
  const noonUtc = Date.parse(date + "T12:00:00Z");
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(noonUtc)).map((p) => [p.type, p.value]));
  const offMin = +parts.hour * 60 + +parts.minute - 12 * 60;
  const start = Date.parse(date + "T00:00:00Z") - offMin * 60000;
  return { start, end: start + 24 * 3600 * 1000 };
}

// The first carousel already on the account inside that Cairo day, or null.
export function carouselTodayFrom(list, date) {
  const { start, end } = cairoDayWindow(date);
  for (const m of list || []) {
    const t = Date.parse(m.timestamp || "");
    if (!t || t < start || t >= end) continue;
    if (String(m.media_type || "").toUpperCase() === "CAROUSEL_ALBUM") return m;
  }
  return null;
}

// Decide before anything is created on Instagram.
// kvGuardId: media id stored for this date, or null/"" when there is none.
// kvOk: the KV guard could be read at all. accountOk: the media list could be read.
export function carouselGate({ kvGuardId, kvOk, accountOk, todayCarousel, captionDup }) {
  if (kvGuardId) return { action: "skip", reason: "already posted", guard: "kv", media_id: kvGuardId };
  if (!kvOk && !accountOk) {
    return { action: "hold", reason: "cannot read the record or the account, so a second carousel cannot be ruled out", guard: "none" };
  }
  if (todayCarousel) {
    return {
      action: "skip",
      reason: "a carousel is already on the account today",
      guard: kvOk ? "account" : "account (record unreadable)",
      media_id: todayCarousel.id || "",
      permalink: todayCarousel.permalink || "",
    };
  }
  if (captionDup) {
    return { action: "skip", reason: "duplicate caption within 1h", guard: "caption", media_id: captionDup.id || "", permalink: captionDup.permalink || "" };
  }
  return { action: "post", reason: "", guard: "none" };
}

// Decide what to report after the publish call.
// publishedId: id the API returned. landed: media the account read found, or null.
// recordSaved: the date guard was written. A false value is reported, never retried.
export function resolvePublish({ publishedId, publishedPermalink, landed, recordSaved }) {
  const recordError = recordSaved ? null : "the post landed but the record write failed";
  if (publishedId) {
    return {
      ok: true,
      status: "published",
      media_id: publishedId,
      permalink: publishedPermalink || (landed && landed.permalink) || "",
      recovered: false,
      record_error: recordError,
    };
  }
  if (landed) {
    return {
      ok: true,
      status: "published",
      media_id: landed.id || "",
      permalink: landed.permalink || "",
      recovered: true,
      record_error: recordError,
    };
  }
  return {
    ok: false,
    status: "unverified",
    media_id: "",
    permalink: "",
    recovered: false,
    record_error: null,
    needs_verification: true,
    retry: false,
    error: "the publish reply was ambiguous and the account read did not show the post",
  };
}
