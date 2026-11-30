// One-off: articles whose category is a piped list ("ai | cybersecurity | ...") get exactly one canonical category.
import fs from 'fs';
const F = 'data/articles/index.json';
const cats = JSON.parse(fs.readFileSync('data/categories.json', 'utf8')).map(c => c.id);
const KW = {
  ai: /ذكاء|اصطناع|\bai\b|gpt|gemini|openai|llm|claude|نموذج|chatgpt|anthropic|copilot|روبوت/i,
  cybersecurity: /سيبران|اختراق|ثغر|هجوم|احتيال|نصب|فدية|تجسس|خصوصية|cyber|security|malware|ransomware|breach|vulnerab/i,
  phones: /هاتف|آيفون|iphone|ايفون|سامسونج|galaxy|pixel|أندرويد|android|ios|موبايل|ساعة ذكية|oneplus|xiaomi|motorola/i,
  ev: /سيار|كهربائ|tesla|تسلا|\bev\b|بطارية سيارة|electric vehicle/i,
  gaming: /لعب|ألعاب|بلايستيشن|playstation|xbox|nintendo|steam|gta|gaming|جيم/i,
  companies: /شركة|ميتا|مايكروسوفت|جوجل|آبل|أمازون|استحواذ|تمويل|أسهم|إيرادات|ويندوز|تراخيص/i,
};
const db = JSON.parse(fs.readFileSync(F, 'utf8'));
let n = 0;
for (const a of db) {
  if (!String(a.category || '').includes('|')) continue;
  const opts = a.category.split('|').map(s => s.trim()).filter(c => cats.includes(c));
  const text = (a.title || '') + ' ' + (a.title || '') + ' ' + (a.tags || []).join(' ') + ' ' + (a.excerpt || '');
  let best = null, bs = -1;
  for (const c of (opts.length ? opts : cats)) {
    const m = text.match(new RegExp(KW[c].source, KW[c].flags + 'g'));
    const s = m ? m.length : 0;
    if (s > bs) { bs = s; best = c; }
  }
  a.category = best; n++;
}
fs.writeFileSync(F, JSON.stringify(db, null, 2) + '\n');
console.log('fixed', n);
