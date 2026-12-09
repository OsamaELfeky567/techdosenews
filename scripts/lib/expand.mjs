// Append-only expansion for drafts that come back under the word floor.
//
// Owner rule (9 Dec 2026): a short draft is never rewritten from scratch. The generator keeps the
// model's article as written and asks only for NEW paragraphs built from the source text, adds them
// in front of the closing paragraph (the one that names the source), and repeats until the piece
// clears the floor or the round budget is spent. That is why one bad draft no longer costs the story.

export const wordsOf = h => String(h || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .split(' ')
  .filter(Boolean).length;

// The last <p>…</p> names the source, so new sections go in front of it and the article still ends there.
export function splitAttribution(html) {
  const h = String(html || '');
  const last = [...h.matchAll(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/gi)].pop();
  if (!last) return { head: h, tail: '' };
  return { head: h.slice(0, last.index), tail: h.slice(last.index) };
}

export function joinBody(html, addition) {
  const { head, tail } = splitAttribution(html);
  const add = String(addition || '').trim();
  if (!add) return String(html || '');
  if (!tail) return String(html || '').replace(/\s+$/, '') + add;
  return head.replace(/\s+$/, '') + add + tail;
}

const tokensOf = h => new Set(
  (String(h || '').replace(/<[^>]+>/g, ' ').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])
);

// Same measure the quality gate uses for near-duplicates: an addition that mostly repeats the
// article adds nothing and is thrown away.
export function overlap(a, b) {
  const A = tokensOf(a), B = tokensOf(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

// ask({ need, words, body, round }) must return an HTML fragment with the new paragraphs, or ''.
export async function growToFloor({ body, floor, ceiling = 950, ask, log = () => {}, maxRounds = 4, minAddition = 40 }) {
  let html = String(body || '');
  let words = wordsOf(html);
  const start = words;
  let rounds = 0;
  while (words < floor && rounds < maxRounds) {
    // ask for the gap to a comfortable target, never more than one section's worth in a single round
    const target = Math.min(ceiling, floor + 70);
    const need = Math.max(90, Math.min(260, Math.round((target - words) / 10) * 10));
    rounds++;
    let addition = '';
    try {
      addition = await ask({ need, words, body: html, round: rounds });
    } catch (e) {
      log('  expand round ' + rounds + ' failed: ' + String((e && e.message) || e).slice(0, 140));
      continue;
    }
    addition = String(addition || '').trim();
    const aw = wordsOf(addition);
    if (aw < minAddition) { log('  expand round ' + rounds + ' rejected: addition too short (' + aw + 'w)'); continue; }
    if (!/<p[ >]/i.test(addition)) { log('  expand round ' + rounds + ' rejected: no paragraph'); continue; }
    if (overlap(addition, html) >= 0.3) { log('  expand round ' + rounds + ' rejected: repeats the article'); continue; }
    const next = joinBody(html, addition);
    const nw = wordsOf(next);
    if (nw <= words) { log('  expand round ' + rounds + ' rejected: no length gain'); continue; }
    log('  expand round ' + rounds + ': ' + words + ' -> ' + nw + ' words (+' + (nw - words) + ', asked ' + need + ')');
    html = next;
    words = nw;
  }
  return { body: html, words, rounds, gained: words - start };
}
