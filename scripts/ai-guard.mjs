// حارس قسم الذكاء الاصطناعي.
// scripts/build-site.mjs بيتعدّل من أكتر من workflow، وأي نسخة جديدة منه بتمسح سطرين بنضيفهم:
// لينك «ذكاء اصطناعي» في الهيدر، وصفحات /ai/ في sitemap-pages.xml. الحارس ده بيرجّعهم لو اتمسحوا،
// وبيضمن إن كل لينكات /ai/ موجودة في السايت ماب بعد أي rebuild. شغّله بعد build-site دائمًا.
// Usage: node scripts/ai-guard.mjs [--check]
import fs from 'node:fs';

const CHECK = process.argv.includes('--check');
const pages = (() => { try { return JSON.parse(fs.readFileSync('data/ai/pages.json', 'utf8')); } catch { return []; } })();
const changes = [];

// 1) لينك القسم في هيدر الموقع
const BS = 'scripts/build-site.mjs';
if (fs.existsSync(BS)) {
  let s = fs.readFileSync(BS, 'utf8');
  const before = s;
  if (!/'ai','\/ai\/'/.test(s)) {
    s = s.replace("const NAV = [['news','/news/','آخر الأخبار'],", "const NAV = [['news','/news/','آخر الأخبار'],['ai','/ai/','ذكاء اصطناعي'],");
  }
  if (!/rel\.startsWith\('ai\/'\)/.test(s)) {
    s = s.replace("  if (rel.startsWith('guides/')) return 'guides';", "  if (rel.startsWith('ai/')) return 'ai';\n  if (rel.startsWith('guides/')) return 'guides';");
  }
  if (!/data\/ai\/pages\.json/.test(s)) {
    const tail = "...(() => { try { return JSON.parse(fs.readFileSync('data/phones/pages.json', 'utf8')); } catch { return []; } })()]";
    if (s.includes(tail)) {
      s = s.replace(tail, "...(() => { try { return JSON.parse(fs.readFileSync('data/phones/pages.json', 'utf8')); } catch { return []; } })(), ...(() => { try { return JSON.parse(fs.readFileSync('data/ai/pages.json', 'utf8')); } catch { return []; } })()]");
    }
  }
  if (s !== before) {
    changes.push('build-site.mjs: re-added the AI nav link / sitemap source');
    if (!CHECK) fs.writeFileSync(BS, s);
  }
}

// 2) لينكات /ai/ في sitemap-pages.xml (بعد أي rebuild بيمسحها)
const SM = 'sitemap-pages.xml';
if (pages.length && fs.existsSync(SM)) {
  let x = fs.readFileSync(SM, 'utf8');
  const missing = pages.filter(p => !x.includes(`<loc>https://td-arabi.com${p}</loc>`));
  if (missing.length) {
    const today = new Date().toISOString().slice(0, 10);
    const add = missing.map(p => `  <url><loc>https://td-arabi.com${p}</loc><lastmod>${today}</lastmod></url>`).join('\n');
    x = x.replace('</urlset>', `${add}\n</urlset>`);
    changes.push(`sitemap-pages.xml: added ${missing.length} /ai/ URLs`);
    if (!CHECK) fs.writeFileSync(SM, x);
  }
}
console.log(changes.length ? `[ai-guard] ${changes.join('; ')}` : '[ai-guard] nothing to fix');
