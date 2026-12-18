// Retry policy for the article generator's AI calls.
//
// Gemini answers 503 ("this model is currently experiencing high demand") in bursts, and one burst was
// enough to lose a whole publishing slot on 9 Dec. A transient provider failure is now retried a few
// times with growing waits before that model is given up for the rest of the run, so later candidates
// go straight to a model that still answers instead of hammering a dead one.

export const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);
// 401/403 is not a rate limit: the credential itself is wrong. Retrying it 96 times in one run (18 Dec
// 2026, a bad Groq key) burns the run budget and buries the real cause. One answer is enough - the
// provider is removed from the run and logged as invalid.
export const DEAD_STATUS = new Set([401, 403]);

// How long a model that answered 429/503 stays out before it is tried again.
export const COOLDOWN_MS = +(process.env.AI_COOLDOWN_SEC || 75) * 1000;

export function createRetryState({ sleep, log = () => {}, waits = [2000, 6000], budgetMs = 90000 } = {}) {
  const state = {
    spentMs: 0,
    cooling: new Set(),
    dead: new Set(),
    // run(name, fn): fn receives the attempt index (0-based) so a caller can rotate API keys per attempt
    async run(name, fn, { attempts = 3 } = {}) {
      let last;
      for (let i = 0; i < attempts; i++) {
        try {
          return await fn(i);
        } catch (e) {
          last = e;
          const status = e && e.status;
          if (DEAD_STATUS.has(status)) {
            state.dead.add(name);
            state.cooling.add(name);          // no timer: out for the whole run
            log('  ' + name + ' INVALID credential (HTTP ' + status + ') - removed from this run');
            throw e;
          }
          if (!TRANSIENT_STATUS.has(status)) throw e;
          log('  ' + name + ' HTTP ' + status + ' attempt ' + (i + 1) + '/' + attempts);
          if (i < attempts - 1) {
            const w = waits[i] != null ? waits[i] : (waits[waits.length - 1] || 0);
            if (state.spentMs + w <= budgetMs) { state.spentMs += w; await sleep(w); }
            else log('  retry wait skipped: sleep budget spent');
          }
        }
      }
      // 18 Dec 2026: a cooldown, not a death sentence. This used to ban the model for the whole run, so one
      // rate-limit burst from every provider ended the run as ai_failed with 35 candidates untouched. Now the
      // model steps aside for a while and is tried again on a later candidate, which is what a 429 actually is:
      // temporary. COOLDOWN_MS keeps it out of the next couple of candidates and lets it back in after that.
      state.cooling.add(name);
      const t = setTimeout(() => state.cooling.delete(name), COOLDOWN_MS);
      if (t && typeof t.unref === 'function') t.unref();
      log('  ' + name + ' cooling down for ' + Math.round(COOLDOWN_MS / 1000) + 's');
      throw last;
    },
  };
  return state;
}
