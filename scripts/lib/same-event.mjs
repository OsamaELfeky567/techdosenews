// Shared topic + same-event matching for the generator and the duplicate sweep.
// One definition, so the sweep that reports duplicates and the guard that blocks them can never disagree.

export const TOPIC_STOP = new Set(('من في على عن إلى مع هذا هذه ذلك التي الذي التى هو هي كان كانت قد لقد ما لا لم لن ثم أو و كما بين خلال بعد قبل حول عند حتى كل بعض غير أي إن أن الى ' +
  'the a an and or of to in on for with by from at as is are was were be been this that these those it its ' +
  'new news says said report reports update updates 2026 2025 2027').split(/\s+/).filter(Boolean));
// light Arabic stem: drop diacritics, unify alef/ya/ta-marbuta, strip the article and the common
// plural/possessive endings, so "الفائزين" and "الفائزون" and "الجوائز" and "جوائز" land on the same token.
export const stemAr = w => w
  .replace(/[\u064B-\u0652\u0670]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/^(وال|بال|كال|فال|لل|ال)/, '')
  // a leading conjunction is glued to the word in Arabic headlines: وجوائز and جوائز are the same topic word
  .replace(/^[وف](?=.{3,})/, '')
  .replace(/(ون|ين|ات|ها|هم|نا)$/, '');
export function topicSig(text) {
  const out = new Set();
  for (const raw of String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)) {
    if (!raw || /^\d+$/.test(raw)) continue;
    const w = stemAr(raw);
    if (!w || w.length < 3 || TOPIC_STOP.has(w) || TOPIC_STOP.has(raw)) continue;
    out.add(w);
  }
  return out;
}
export function sameTopic(a, b) {
  const A = topicSig(a), B = topicSig(b);
  if (A.size < 4 || B.size < 4) return false;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return shared >= 4 && shared / (A.size + B.size - shared) >= 0.3;
}
// Same-event guard (owner via main 12 Dec): one event, one article, one URL. Two drafts about the
// same event can share no link, no title wording and no sentences, so the link/title/body checks above
// miss them. This one asks a narrower question: do both drafts name the same two proper nouns in the
// source headline AND share two distinctive Arabic title words? That is what "same event" looks like
// without flagging two different stories that happen to share a brand.
const EN_ENT_STOP = new Set('the with and for from that this how why what when about after into over more than will can not its has have was were are all but out now one two get first here just said says they their could would should best every make made back been being only even then these those which while where who very much many most some also new news report says update'.split(/\s+/));
export const entsOf = t => new Set(String(t || '').split(/\s+/).map(w => w.replace(/[^A-Za-z0-9]/g, '')).filter(w => w.length > 2 && /^[A-Z]/.test(w) && !EN_ENT_STOP.has(w.toLowerCase())).map(w => w.toLowerCase()));
let GENERIC_TITLE_WORDS = null;
export function genericTitleWords(index) {
  if (GENERIC_TITLE_WORDS) return GENERIC_TITLE_WORDS;
  const df = new Map(); let n = 0;
  for (const a of index || []) { const t = String(a.title || ''); if (!t) continue; n++; for (const w of topicSig(t)) df.set(w, (df.get(w) || 0) + 1); }
  // Below 30 titles the 5% cut marks every word as generic (1 of 20 is 5%), which would silently
  // switch the guard off. Small corpora get no generic list at all.
  GENERIC_TITLE_WORDS = new Set(n >= 30 ? [...df].filter(([, c]) => c / n >= 0.05).map(([w]) => w) : []);
  return GENERIC_TITLE_WORDS;
}
// Same product is not the same event (owner via main, 20 Dec 2026): "Galaxy S27 Ultra screen leak" and
// "Galaxy S26 Ultra price and Fold 8 app" shared Galaxy, Ultra and Samsung, and were reported as one
// event. A brand and a model line are what every headline in this site carries; the event is what is
// left when they are taken out. The test is the owner's: if the two headlines can be written as two
// different one-line summaries, they are two events.
export const PRODUCT_WORDS = new Set(('samsung galaxy apple iphone xiaomi redmi poco oppo vivo honor infinix tecno realme itel nokia huawei motorola oneplus google pixel ' +
  'ultra pro max plus lite fe fold flip note edge lte 4g 5g ' +
  'سامسونج جالكسي جلاكسى جالاكسي ايفون آيفون شاومي ريدمي ريدمى اوبو أوبو فيفو هونر انفينكس إنفينكس تكنو ريلمي ريلمى نوكيا هواوي موتورولا ون بلس بيكسل ' +
  'الترا ألترا برو ماكس بلس لايت فولد فليب نوت ايدج إيدج').split(/\s+/).filter(Boolean));
const isProductWord = w => PRODUCT_WORDS.has(w) || /^[a-z]?\d{1,4}[a-z]?$/.test(w);

export function sameEvent(a, x, index) {
  const A = topicSig(a.title), B = topicSig(x.title);
  if (A.size < 3 || B.size < 3) return false;
  const EA = entsOf(a.source_title), EB = entsOf(x.source_title);
  let es = 0; for (const w of EA) if (EB.has(w)) es++;
  // Aliases: the same event is written two ways in the two headlines, so the entity count says zero and the
  // sixth Game Awards rewrite slips through (12 Dec). Bridge the two known pairs only; anything wider starts
  // blocking distinct stories that share a franchise name.
  const has = (S, w) => S.has(w);
  const alias = (SA, SB, one, many) => (has(SA, one) && many.every(w => has(SB, w))) || (has(SB, one) && many.every(w => has(SA, w)));
  if (alias(EA, EB, 'tga', ['game', 'awards'])) es += 2;   // one entity written two ways counts as both names
  if (alias(EA, EB, 'gta', ['grand', 'theft', 'auto'])) es += 2;
  if (es < 2) return false;
  const g = genericTitleWords(index);
  const shared = [...A].filter(w => B.has(w) && !g.has(w));
  if (shared.length < 2) return false;
  // at least two of the shared words must be about the event, not about the product line
  return shared.filter(w => !isProductWord(w)).length >= 2;
}
