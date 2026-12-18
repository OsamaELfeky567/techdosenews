# سجل الحقائق

**حقيقة واحدة لكل صف.** الكاتب هو صاحب المجال المذكور في `owner`. بعد `verify_by` تصير `stale` ولا تُقرأ كحقيقة.
**`confidence`:** `verified` (قُرئت من مصدرها) · `reported` (مذكورة في الدليل أو المواصفة ولم تُقرأ من المصدر) · `inferred` (استنتاج، ممنوع كأساس لقرار نشر أو دفع).

| subject | claim | owner | confidence | verified_at | verify_by | method |
|---|---|---|---|---|---|---|
| github.repo.visibility | الريبو عام، وهذا شرط بقاء Actions مجانية بلا سقف دقائق (L1) | site | reported | 2026-12-18 | 2027-01-18 | ملف الريبو |
| github.actions.concurrency | الخطة المجانية: 20 مهمة متوازية، 6 ساعات للمهمة | site | verified | 2026-12-18 | 2027-03-18 | وثيقة GitHub Actions limits |
| github.pages.limits | 1 GB للموقع، 100 GB/شهر نطاق ترددي (لين)، 10 builds/ساعة لا تنطبق عند البناء بـ Actions، مهلة نشر 10 دقائق (L5) | site | verified | 2026-12-18 | 2027-03-18 | وثيقة Pages limits |
| cloudflare.workers.cron | 5 cron triggers لكل حساب، والمستخدم منها 3 في `td-bot` (L3) | sched | verified (الحد) / reported (المستخدم) | 2026-12-18 | 2027-01-18 | وثيقة Workers limits + إعداد `td-bot` |
| cloudflare.workers.free | 100,000 طلب/يوم، 10 ms CPU، 50 subrequest، 100 Worker (L3) | site | verified | 2026-12-18 | 2027-03-18 | وثيقة Workers limits |
| cloudflare.kv.free | 100,000 قراءة/يوم، 1,000 كتابة/يوم لمفاتيح مختلفة، كتابة/ثانية للمفتاح، 1 GB (L4) | pub | verified | 2026-12-18 | 2027-03-18 | وثيقة KV limits |
| kv.stats.writes | `collectStats` كل 14 دقيقة ≈ 103 كتابة/يوم في مساحة 1,000 | pub | reported | 2026-12-18 | 2027-01-18 | الدليل التقني ص11 |
| github.dispatch-token.expiry | توكن الإطلاق ينتهي نحو 28 فبراير 2027، وبانتهائه يتوقف كل نشر | site | reported | 2026-12-18 | 2027-02-01 | الدليل + ذاكرة المشروع |
| github.account.2fa | GitHub يطلب 2FA على الحساب قبل 9 يناير 2027 وإلا يُقيَّد | site | reported | 2026-12-18 | 2027-01-02 | تقرير Omar 8 ديسمبر |
| facebook.page-token.expiry | `tokenhealth/` يعيد الأيام المتبقية؛ التجديد المتوقع نحو فبراير 2027 | pub | reported | 2026-12-18 | 2027-01-18 | الدليل + ذاكرة المشروع |
| quality.floor | 650 كلمة حد أدنى، سطر مصدر إلزامي، منع نسخ، طبقة تحريرية إلزامية | edit | verified | 2026-12-18 | 2027-06-18 | `SITE_RULES.md` + المواصفة |
| content.daily-cap | ثلاثة أرقام متعارضة: 3–4 و7–8 و40. لا رقم واحد معتمد | prod | reported | 2026-12-18 | قرار المالك | الدليل ص16 |
| onesignal.free | حتى 10,000 مشترك ثم يتوقف المسار الخارجي ويبقى VAPID (L11) | pub | reported | 2026-12-18 | 2027-03-18 | وثيقة OneSignal |
| gsc.api.quota | نحو 2,000 فحص URL/يوم للموقع (L9) | growth | reported | 2026-12-18 | 2027-03-18 | وثيقة Search Console API |
