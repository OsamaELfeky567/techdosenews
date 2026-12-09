// Retry policy for the article generator's AI calls.
//
// Gemini answers 503 ("this model is currently experiencing high demand") in bursts, and one burst was
// enough to lose a whole publishing slot on 9 Dec. A transient provider failure is now retried a few
// times with growing waits before that model is given up for the rest of the run, so later candidates
// go straight to a model that still answers instead of hammering a dead one.

export const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);

export function createRetryState({ sleep, log = () => {}, waits = [2000, 6000], budgetMs = 90000 } = {}) {
  const state = {
    spentMs: 0,
    cooling: new Set(),
    // run(name, fn): fn receives the attempt index (0-based) so a caller can rotate API keys per attempt
    async run(name, fn, { attempts = 3 } = {}) {
      let last;
      for (let i = 0; i < attempts; i++) {
        try {
          return await fn(i);
        } catch (e) {
          last = e;
          const status = e && e.status;
          if (!TRANSIENT_STATUS.has(status)) throw e;
          log('  ' + name + ' HTTP ' + status + ' attempt ' + (i + 1) + '/' + attempts);
          if (i < attempts - 1) {
            const w = waits[i] != null ? waits[i] : (waits[waits.length - 1] || 0);
            if (state.spentMs + w <= budgetMs) { state.spentMs += w; await sleep(w); }
            else log('  retry wait skipped: sleep budget spent');
          }
        }
      }
      state.cooling.add(name);
      log('  ' + name + ' gave up for this run');
      throw last;
    },
  };
  return state;
}
