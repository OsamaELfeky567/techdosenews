// Local proof for the AI retry path, with no real API key: a stub server stands in for Gemini.
//   node test/retry-live.mjs retry   -> 503, 503, then a good article: the run must survive and accept it
//   node test/retry-live.mjs thin    -> one model answers too short, another must be asked before giving up
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const mode = process.argv[2] || 'retry';
const index = JSON.parse(fs.readFileSync('data/articles/index.json', 'utf8'));
const ref = index.find(a => (a.body || '').length > 6000 && (a.analysis || '').split(/\s+/).length > 30) || index[0];
const analysis = 'الخبر يخص شريحة واسعة من مستخدمي الهواتف في مصر والمنطقة، ويستحق المتابعة لأنه يمس قرار الشراء والصيانة اليومية، ويستفيد منه القارئ العربي الذي يتابع أخبار التقنية باهتمام ولا يريد تفويت التفاصيل المهمة.';
const article = (body) => ({
  is_duplicate: false, title: 'اختبار آلي لمسار النشر والتوليد على الموقع', excerpt: ref.excerpt, body,
  category: ref.category, tags: (ref.tags || []).slice(0, 4), seo_title: ref.seo_title || ref.title,
  meta_description: ref.meta_description || ref.excerpt, seo_slug: 'retry-test-slug', focus_keyword: ref.focus_keyword || '',
  primary_company: ref.primary_company || '', telegram_summary: ref.excerpt, image_query: 'smartphone',
  image_fit: 'generic', analysis, hasEgyptImpact: true, is_rumor: false, social_title: ref.social_title || '', saves: '',
});
const para = 'تتسارع وتيرة التطور في سوق الهواتف الذكية خلال الأشهر الأخيرة مع دخول شركات جديدة وموديلات متوسطة الفئة تنافس الفئة العليا في المواصفات والتصميم، ويشير المتابعون إلى أن المنافسة الحالية تركز على عمر البطارية وجودة الشاشة وسرعة الشحن بدلا من زيادة عدد الميجابكسل في الكاميرا الخلفية.';
const chunk = (n) => '<p>' + Array(n).fill(para).join(' ') + '</p>';
const uniqueBody = () => chunk(5) + '<h2>ما يعنيه ذلك للمستخدم</h2>' + chunk(5) + chunk(5) + chunk(5);
const reply = (text) => ({ candidates: [{ content: { parts: [{ text }] } }] });
let calls = 0;
const server = http.createServer((req, res) => {
  let data = '';
  req.on('data', d => (data += d));
  req.on('end', () => {
    calls++;
    const model = (String(req.url).match(/models\/([^:]+):generateContent/) || [])[1] || 'unknown';
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    console.error('[stub] call ' + calls + ' model ' + model + ' key ' + (req.headers['x-goog-api-key'] || ''));
    if (mode === 'retry') {
      if (calls <= 2) return send(503, { error: { code: 503, message: 'This model is currently experiencing high demand.' } });
      return send(200, reply(JSON.stringify(article(uniqueBody()))));
    }
    if (model.includes('3.5-flash-lite')) return send(200, reply(JSON.stringify(article('<p>' + 'كلمة '.repeat(120) + '</p>'))));
    return send(200, reply(JSON.stringify(article(uniqueBody()))));
  });
});
server.listen(8791, '127.0.0.1', () => {
  const env = { ...process.env, DRY_RUN: 'true', MAX_PER_DAY: '99', BASE_PER_DAY: '99', FORCE: '1', MIN_WORDS: '650', RUN_BUDGET_MIN: '6',
    GEMINI_API_KEY: 'test-key-1', GEMINI_API_KEY_2: 'test-key-2', GEMINI_BASE_URL: 'http://127.0.0.1:8791/v1beta', GROQ_API_KEY: '' };
  const child = spawn('node', ['scripts/generate.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => { out += d; process.stdout.write(d); });
  child.stderr.on('data', d => process.stderr.write(d));
  child.on('close', (code) => {
    server.close();
    const checks = mode === 'retry'
      ? [['retried the 503', /gemini:gemini-3\.5-flash-lite HTTP 503 attempt 1\/3/.test(out)], ['used the second key', /attempt 2\/3/.test(out)], ['accepted a draft', /quality \d+/.test(out)], ['run finished clean', /RESULT (dry_run_ok|published)/.test(out)]]
      : [['asked another model', /retry on another model/.test(out)], ['accepted a draft', /quality \d+/.test(out)], ['run finished clean', /RESULT (dry_run_ok|published)/.test(out)]];
    for (const [name, ok] of checks) console.log((ok ? 'PASS ' : 'FAIL ') + name);
    console.log('exit code ' + code + ', stub calls ' + calls);
    process.exit(checks.every(c => c[1]) ? 0 : 1);
  });
});
