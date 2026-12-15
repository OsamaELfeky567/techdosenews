// Tests for the generated-text guards. Run: node tools/test-article-guards.mjs
import { numbersIn, reportToPeopleMisread, totalOutageOverclaim, sentenceVerdict, bodyFactCheck } from "../scripts/article-guards.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra)); } };

// --- Arabic magnitudes count as figures ---------------------------------------------------
ok("ملايين is a figure", numbersIn("أثر على ملايين الحسابات").has(1e6), [...numbersIn("أثر على ملايين الحسابات")]);
ok("مليون is a figure", numbersIn("مليون مستخدم").has(1e6));
ok("مليار is a figure", numbersIn("مليار رسالة").has(1e9));
ok("آلاف still a figure", numbersIn("آلاف البلاغات").has(1000));
ok("digits still a figure", numbersIn("٣٢ ألف بلاغ").has(32000) || numbersIn("٣٢ ألف بلاغ").has(32), [...numbersIn("٣٢ ألف بلاغ")]);
ok("a plain sentence has no figures", numbersIn("تعطلت بعض الخدمات في عدة دول").size === 0);

// --- report counts must not become people --------------------------------------------------
const metaSources = [
  "وبدأت الشكاوى من المستخدمين أمام موقع DownDetector منذ مساء الأحد، حيث تجاوزت التقارير عن مشاكل Instagram وحده 32 ألف بلاغ في ذروة العطل.",
  "قالت Meta إنها أصلحت الخلل التقني الذي أدى لتوقف Facebook وInstagram وWhatsApp لساعات.",
];
ok("32 ألف بلاغ stays a report count in the source",
  reportToPeopleMisread("تجاوزت بلاغات إنستجرام 32000 بلاغ في ذروة العطل", metaSources) === false);
ok("32 ألف report cannot become 32 ألف حساب",
  reportToPeopleMisread("تأثر 32000 حساب بانقطاع إنستجرام", metaSources) === true);
ok("a sentence with no figure is untouched",
  reportToPeopleMisread("تعطلت الخدمات في عدة دول", metaSources) === false);
ok("a people sentence without a report figure in the source is untouched",
  reportToPeopleMisread("استخدم ملايين الأشخاص التطبيقات", ["قالت Meta إن الخدمة عادت للعمل."]) === false);

// --- partial outage must not become total -------------------------------------------------
ok("partial source + complete claim is rejected",
  totalOutageOverclaim("تعطل الوصول إلى خدمات فيسبوك وإنستجرام وواتساب بشكل كامل لساعات", metaSources) === true);
ok("partial source + partial claim is fine",
  totalOutageOverclaim("تعطلت بعض خدمات فيسبوك وإنستجرام في عدة دول", metaSources) === false);
ok("recovery said to be complete is fine",
  totalOutageOverclaim("أعلنت ميتا استعادة جميع الخدمات بشكل كامل", metaSources) === false);
ok("complete claim with a complete source is fine",
  totalOutageOverclaim("انقطع التيار بشكل كامل عن المدينة", ["انقطع التيار الكهربائي بشكل كامل عن المدينة كلها."]) === false);

// --- verdicts used by the pipeline --------------------------------------------------------
ok("verdict: report misread", sentenceVerdict("تأثر 32000 حساب بانقطاع إنستجرام", metaSources) === "report-count-as-people");
ok("verdict: total outage", sentenceVerdict("تعطلت الخدمات بشكل كامل لساعات", metaSources) === "partial-outage-as-total");
ok("verdict: clean sentence", sentenceVerdict("تعطلت بعض خدمات ميتا مساء الأحد وعادت فجر الاثنين", metaSources) === "");

// --- the real article's sentences ---------------------------------------------------------
const realBody = [
  "شهدت البنية التحتية لشركة ميتا توقفا مفاجئا أدى إلى تعطل الوصول إلى خدمات فيسبوك وإنستغرام وواتساب بشكل كامل لفترة زمنية استمرت لساعات طويلة بحسب المصادر الرسمية.",
  "واجه ملايين المشتركين صعوبات تقنية بالغة في تسجيل الدخول أو إرسال الرسائل.",
  "أعلنت شركة ميتا رسميا عن استعادة خدمات تطبيقات فيسبوك وإنستغرام وواتساب تماما بعد توقف مؤقت استمر لعدة ساعات.",
];
ok("real body: the complete-outage sentence is caught", sentenceVerdict(realBody[0], metaSources) === "partial-outage-as-total");
ok("real body: the recovery sentence is allowed", sentenceVerdict(realBody[2], metaSources) === "");
ok("real body: ملايين is a figure so the number rule can act on it", numbersIn(realBody[1]).has(1e6));

// --- the exact function the publishing pipeline calls, on the real article -----------------
// generate.mjs line 838: try { fc = bodyFactCheck(a.body, c); } ... a.body = fc.cleaned (before publish)
const realSource = {
  title: "Meta تعلن استعادة خدمات Facebook وInstagram وWhatsApp بعد انقطاع لساعات",
  fullText: "قالت Meta إنها أصلحت الخلل التقني الذي أدى لتوقف Facebook وInstagram وWhatsApp لساعات، مؤكدة استعادة جميع الخدمات بشكل كامل واعتذارها للمستخدمين عن أي إزعاج تسبب به الانقطاع. أعلنت Meta عن عودة خدماتها للعمل بشكل طبيعي بعد انقطاع أثر على مستخدمي Facebook وInstagram وWhatsApp في عدة دول حول العالم. وبدأت الشكاوى من المستخدمين أمام موقع DownDetector منذ مساء الأحد، حيث تجاوزت التقارير عن مشاكل Instagram وحده 32 ألف بلاغ في ذروة العطل. وأكد متحدث باسم Meta أن الخلل كان بسبب مشكلة تقنية أثرت على بعض الخدمات، وتم إصلاحها في أسرع وقت ممكن مع الاعتذار للمستخدمين عن أي إزعاج. وأظهرت صفحة الحالة الرسمية للشركة أن عدداً من خدمات الأعمال تعرضت لانقطاعات ملحوظة أثناء الأزمة. وبحلول الثالثة صباحاً بتوقيت شرق الولايات المتحدة، أظهرت صفحة الحالة عودة جميع الخدمات للعمل.",
};
const realArticleBody = '<p>شهدت البنية التحتية لشركة ميتا توقفا مفاجئا أدى إلى تعطل الوصول إلى خدمات فيسبوك وإنستغرام وواتساب بشكل كامل لفترة زمنية استمرت لساعات طويلة بحسب المصادر الرسمية.</p><p>واجه ملايين المشتركين صعوبات تقنية بالغة في تسجيل الدخول أو إرسال الرسائل وتحديث صفحاتهم عبر التطبيقات المذكورة.</p><p>وأعلنت شركة ميتا رسميا عن استعادة خدمات تطبيقات فيسبوك وإنستغرام وواتساب تماما بعد توقف مؤقت استمر لعدة ساعات.</p>';
const fc = bodyFactCheck(realArticleBody, realSource);
ok("pipeline path: the complete-outage sentence is removed", !fc.cleaned.includes("بشكل كامل"));
ok("pipeline path: the millions sentence is removed", !fc.cleaned.includes("ملايين"));
ok("pipeline path: the supported recovery sentence stays", fc.cleaned.includes("استعادة خدمات تطبيقات فيسبوك"));
ok("pipeline path: drops are recorded with a reason", fc.dropped.length >= 2, fc.dropped);
ok("pipeline path: one source means figures need corroboration", fc.sources === 1, fc.sources);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
