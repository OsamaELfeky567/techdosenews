// Gulf-first ordering (owner via main, 18 Dec 2026): the audience is the Gulf first, but the carousel and
// the reel used to take whatever published last, so a "price in Egypt" headline ended up as the cover.
// This ranks a story before the section/cluster caps are applied: a Gulf or global story comes first,
// an Egypt-only story goes to a later slice (it is not banned, only ordered after).
const GULF_RX = /السعودية|السعودي|الرياض|جدة|الخليج|الخليجي|الإمارات|الامارات|دبي|أبوظبي|ابوظبي|الكويت|قطر|البحرين|عمان|مسقط|الشرق الأوسط/i;
const GLOBAL_RX = /عالمي|عالمية|حول العالم|أوروبا|اوروبا|أمريكا|الصين|اليابان|كوريا|الهند|بريطانيا|فرنسا|ألمانيا/i;
const EGYPT_RX = /في مصر|المصري|المصرية|القاهرة|الجيزة|الإسكندرية|الاسكندرية/i;
export function gulfRank(i) {
  const t = (i.title || '') + ' ' + (i.desc || '');
  if (GULF_RX.test(t)) return 0;       // Gulf story first
  if (EGYPT_RX.test(t)) return 2;      // Egypt-only last
  if (GLOBAL_RX.test(t)) return 1;     // global story before Egypt-only
  return 1;
}
