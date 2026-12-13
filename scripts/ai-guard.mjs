// حارس الأقسام الجديدة (الذكاء الاصطناعي والعملات الرقمية).
// scripts/build-site.mjs بيتعدّل من أكتر من workflow، وأي نسخة جديدة منه بتمسح لينك القسم من الهيدر
// وصفحاته من sitemap-pages.xml. الحارس بيرجّعهم لو اتمسحوا، وبيضمن إن كل لينكات الأقسام في السايت ماب.
// Usage: node scripts/ai-guard.mjs [--check]
import fs from 'node:fs';

const CHECK = process.argv.includes('--check');
const SECTIONS = [
  { id: 'ai', dir: 'ai', label: 'ذكاء اصطناعي', data: 'data/ai/pages.json' },
  { id: 'crypto', dir: 'crypto', label: 'عملات رقمية', data: 'data/crypto/pages.json' },
];
const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const changes = [];

// 1) لينكات الأقسام في هيدر الموقع
const BS = 'scripts/build-site.mjs';
if (fs.existsSync(BS)) {
  let s = fs.readFileSync(BS, 'utf8');
  const before = s;
  for (const sec of SECTIONS) {
    if (!new RegExp(`'${sec.id}','/${sec.dir}/'`).test(s)) {
      s = s.replace("const NAV = [['news','/news/','آخر الأخبار'],", `const NAV = [['news','/news/','آخر الأخبار'],['${sec.id}','/${sec.dir}/','${sec.label}'],`);
    }
    if (!new RegExp(`rel\\.startsWith\\('${sec.dir}/'\\)`).test(s)) {
      s = s.replace("  if (rel.startsWith('guides/')) return 'guides';", `  if (rel.startsWith('${sec.dir}/')) return '${sec.id}';\n  if (rel.startsWith('guides/')) return 'guides';`);
    }
    if (!s.includes(`data/${sec.dir}/pages.json`)) {
      // بنعلّق المصدر الجديد على آخر IIFE موجود في staticPages (الهواتف أو أي قسم قبلنا).
      const anchor = "...(() => { try { return JSON.parse(fs.readFileSync('data/ai/pages.json', 'utf8')); } catch { return []; } })()]";
      const phones = "...(() => { try { return JSON.parse(fs.readFileSync('data/phones/pages.json', 'utf8')); } catch { return []; } })()]";
      const add = "...(() => { try { return JSON.parse(fs.readFileSync('data/" + sec.dir + "/pages.json', 'utf8')); } catch { return []; } })()]";
      if (s.includes(anchor)) s = s.replace(anchor, anchor.slice(0, -1) + ", " + add.slice(4));
      else if (s.includes(phones)) s = s.replace(phones, phones.slice(0, -1) + ", " + add.slice(4));
    }
  }
  if (s !== before) {
    changes.push('build-site.mjs: re-added the section nav links / sitemap sources');
    if (!CHECK) fs.writeFileSync(BS, s);
  }
}

// 2) لينكات الأقسام في sitemap-pages.xml (بعد أي rebuild بيمسحها)
const SM = 'sitemap-pages.xml';
if (fs.existsSync(SM)) {
  let x = fs.readFileSync(SM, 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  const missing = [];
  for (const sec of SECTIONS) {
    for (const p of readJson(sec.data, [])) {
      if (typeof p === 'string' && !x.includes(`<loc>https://td-arabi.com${p}</loc>`)) missing.push(p);
    }
  }
  if (missing.length) {
    const add = missing.map(p => `  <url><loc>https://td-arabi.com${p}</loc><lastmod>${today}</lastmod></url>`).join('\n');
    x = x.replace('</urlset>', `${add}\n</urlset>`);
    changes.push(`sitemap-pages.xml: added ${missing.length} section URLs`);
    if (!CHECK) fs.writeFileSync(SM, x);
  }
}
console.log(changes.length ? `[section-guard] ${changes.join('; ')}` : '[section-guard] nothing to fix');
