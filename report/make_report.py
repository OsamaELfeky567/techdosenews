# -*- coding: utf-8 -*-
"""Daily PDF report for Osama. Usage: python3 make_report.py YYYY-MM-DD am|pm
Reads snapshots/YYYY-MM-DD.json (+ earlier snapshots for comparisons), writes out/<date>-<kind>.pdf.
Day-specific Arabic text (notes, suggestions, open items, published list) lives in the snapshot under "text"."""
import sys, json, glob, os, subprocess, html, datetime as dt
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
import arabic_reshaper
from bidi.algorithm import get_display

HERE = os.path.dirname(os.path.abspath(__file__))
date, kind = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "pm")
snaps = {os.path.basename(p)[:-5]: json.load(open(p)) for p in sorted(glob.glob(HERE + "/snapshots/*.json"))}
T = snaps[date]
prev_dates = [d for d in sorted(snaps) if d < date]
Y = snaps[prev_dates[-1]] if prev_dates else {}
D1 = T.get("day_one_anchors", {}) or next((s.get("day_one_anchors") for s in snaps.values() if s.get("day_one_anchors")), {})
BF = D1.get("baseline_followers", {})
TX = T.get("text", {})
os.makedirs(HERE + "/charts", exist_ok=True); os.makedirs(HERE + "/out", exist_ok=True)

MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
DAYS = ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]
def dlabel(s, short=False):
    d = dt.date.fromisoformat(s); return f"{d.day} {MONTHS[d.month-1]}" if not short else f"{d.day}"
def n(v, dash="-"):
    if v is None: return dash
    return f"{v:,}" if isinstance(v, int) else str(v)
def g(d, *path, default=None):
    for p in path:
        if not isinstance(d, dict) or p not in d: return default
        d = d[p]
    return d
def arrow(now, before):
    if now is None or before is None: return '<span class="flat">-</span>'
    if now > before: return f'<span class="up">▲ +{now-before:g}</span>'
    if now < before: return f'<span class="warn">▼ {now-before:g}</span>'
    return '<span class="flat">ثابت</span>'
E = html.escape
def ar(s): return get_display(arabic_reshaper.reshape(s))

fonts = sorted(glob.glob("/usr/share/fonts/truetype/noto/NotoSansArabic-*.ttf"))
reg = [f for f in fonts if f.endswith("Arabic-Regular.ttf")] or fonts
bold = [f for f in fonts if f.endswith("Arabic-Bold.ttf")] or reg
for f in fonts: font_manager.fontManager.addfont(f)
FAM = ["Noto Sans Arabic", "DejaVu Sans"]
fp = font_manager.FontProperties(family=FAM); fpb = font_manager.FontProperties(family=FAM, weight="bold")
plt.rcParams["axes.unicode_minus"] = False
NAVY="#1b2a4a"; BLUE="#3b82f6"; GREY="#9aa5b1"; GREEN="#16a34a"
def style(ax):
    for s in ["top", "right"]: ax.spines[s].set_visible(False)
    ax.tick_params(colors=NAVY); ax.spines["left"].set_color(GREY); ax.spines["bottom"].set_color(GREY)
def save(fig, name): fig.tight_layout(); fig.savefig(f"{HERE}/charts/{name}.png"); plt.close(fig)
def fig_(): return plt.subplots(figsize=(6.6, 2.9), dpi=150)

# ---- charts ----
daily = {}
for s in snaps.values(): daily.update(g(s, "site", "statcounter_daily", default={}) or {})
ds = sorted(daily)[-7:]
if ds:
    fig, ax = fig_(); x = list(range(len(ds)))
    vv = [daily[d].get("views", 0) for d in ds]; vi = [daily[d].get("visitors", 0) for d in ds]
    ax.bar([i-0.2 for i in x], vv, 0.4, color=BLUE, label=ar("مشاهدات الصفحات")); ax.bar([i+0.2 for i in x], vi, 0.4, color=NAVY, label=ar("زوار"))
    for i, v in zip(x, vv): ax.text(i-0.2, v+max(vv+[1])*0.02, str(v), ha="center", fontsize=8, color=BLUE, fontproperties=fpb)
    for i, v in zip(x, vi): ax.text(i+0.2, v+max(vv+[1])*0.02, str(v), ha="center", fontsize=8, color=NAVY, fontproperties=fpb)
    ax.set_xticks(x); ax.set_xticklabels([ar(dlabel(d)) for d in ds], fontproperties=fp, fontsize=9)
    ax.set_title(ar("زيارات الموقع اليومية للبشر فقط (StatCounter)"), fontproperties=fpb, fontsize=11, color=NAVY)
    ax.legend(prop=fp, fontsize=8, frameon=False); style(ax); save(fig, "site")
# followers
fb, ig, tgm = g(T, "social", "facebook_followers"), g(T, "social", "instagram_followers"), g(T, "social", "telegram_members")
yt = g(T, "youtube", "subscribers")
def ysoc(k): return g(Y, "social", k)
plats = [ar("فيسبوك"), ar("انستجرام"), ar("تليجرام"), ar("يوتيوب")]
d1 = [BF.get("fb"), BF.get("ig"), BF.get("tg"), BF.get("yt")]
yv = [ysoc("facebook_followers"), ysoc("instagram_followers"), ysoc("telegram_members"), g(Y, "youtube", "subscribers")]
tv = [fb, ig, tgm, yt]
fig, ax = fig_(); x = list(range(4)); w = 0.26
for off, vals, col, lab in [(-w, d1, GREY, "أول يوم"), (0, yv, BLUE, "أمس"), (w, tv, NAVY, "اليوم")]:
    vals = [v if v is not None else 0 for v in vals]
    bars = ax.bar([i+off for i in x], vals, w, color=col, label=ar(lab))
    for r in bars: ax.text(r.get_x()+r.get_width()/2, r.get_height()*1.1+0.1, str(int(r.get_height())), ha="center", fontsize=8, color=NAVY, fontproperties=fpb)
ax.set_yscale("log"); ax.set_ylim(0.5, 500); ax.set_xticks(x); ax.set_xticklabels(plats, fontproperties=fp, fontsize=10)
ax.set_title(ar("المتابعون والمشتركون: أول يوم وأمس واليوم (مقياس لوغاريتمي)"), fontproperties=fpb, fontsize=11, color=NAVY)
ax.legend(prop=fp, fontsize=8, frameon=False, loc="upper left"); style(ax); save(fig, "followers")
# articles
pts = [(d, g(s, "site", "articles_total")) for d, s in sorted(snaps.items()) if g(s, "site", "articles_total")]
pts = (g(T, "site", "articles_history_seed", default=[]) and [tuple(p) for p in T["site"]["articles_history_seed"]] or []) + [p for p in pts if p[0] not in [q[0] for q in g(T, "site", "articles_history_seed", default=[])]]
pts = sorted(set(pts))
if len(pts) >= 2:
    fig, ax = fig_(); xs = [ar(dlabel(d)) for d, _ in pts]; ys = [v for _, v in pts]
    ax.plot(range(len(ys)), ys, marker="o", color=BLUE, lw=2.5); ax.fill_between(range(len(ys)), ys, min(ys)-10, color=BLUE, alpha=0.12)
    for i, v in enumerate(ys): ax.text(i, v+(max(ys)-min(ys))*0.04, str(v), ha="center", fontsize=9, color=NAVY, fontproperties=fpb)
    ax.set_xticks(range(len(ys))); ax.set_xticklabels(xs, fontproperties=fp, fontsize=9); ax.set_ylim(min(ys)-10, max(ys)+(max(ys)-min(ys))*0.2)
    ax.set_title(ar("عدد المقالات المنشورة على الموقع"), fontproperties=fpb, fontsize=11, color=NAVY); style(ax); save(fig, "articles")
# IG plan: baseline vs today
B = g(T, "social", "reels_plan_baseline_1450", default={}) or {}
cats = [("ig_reach_today", "وصول اليوم"), ("ig_views_today", "مشاهدات اليوم"), ("ig_reach_7d", "وصول 7 أيام"), ("ig_views_7d", "مشاهدات 7 أيام")]
cats = [c for c in cats if g(T, "social", c[0]) is not None]
IG_EMPTY = not cats
if IG_EMPTY:
    pass  # no chart: a slim note is rendered instead of an empty card
else:
    fig, ax = fig_(); x = list(range(len(cats))); w = 0.32
    b1 = ax.bar([i-w/2 for i in x], [B.get(k, 0) or 0 for k, _ in cats], w, color=GREY, label=ar("قبل الخطة (29 نوفمبر 14:50)"))
    b2 = ax.bar([i+w/2 for i in x], [g(T, "social", k, default=0) or 0 for k, _ in cats], w, color=GREEN, label=ar("الآن"))
    for bars in (b1, b2):
        for r in bars: ax.text(r.get_x()+r.get_width()/2, r.get_height()+0.2, str(int(r.get_height())), ha="center", fontsize=9, color=NAVY, fontproperties=fpb)
    ax.set_xticks(x); ax.set_xticklabels([ar(l) for _, l in cats], fontproperties=fp, fontsize=9)
    ax.set_title(ar("انستجرام: قبل وبعد خطة الريلز والستوريز"), fontproperties=fpb, fontsize=11, color=NAVY); ax.legend(prop=fp, fontsize=8, frameon=False); style(ax); save(fig, "ig")

# ---- html ----
d_ = dt.date.fromisoformat(date)
title_when = f"{DAYS[d_.weekday()]} {d_.day} {MONTHS[d_.month-1]} {d_.year}"
rep_name = "التقرير الصباحي (8:30 صباحاً بتوقيت القاهرة)" if kind == "am" else "التقرير المسائي (10:00 مساءً بتوقيت القاهرة)"
def tr(cells, cls=None):
    out = "<tr>"
    for i, c in enumerate(cells):
        out += f'<td class="r">{c}</td>' if i == 0 and cls != "plain" else f"<td>{c}</td>"
    return out + "</tr>"
def table(head, rows): return "<table><tr>" + "".join(f"<th>{h}</th>" for h in head) + "</tr>" + "".join(rows) + "</table>"
sc = g(T, "site", "statcounter_today", default={}) or {}; sc7 = g(T, "site", "statcounter_7d", default={}) or {}
kp = [(n(g(T, "site", "articles_total")), "مقالاً منشوراً على الموقع"), (n(sc7.get("visitors")), "زائراً حقيقياً آخر 7 أيام"),
      (f"{n(fb)} / {n(ig)} / {n(tgm)}", "متابعو فيسبوك / انستجرام / تليجرام"), (n(yt), "مشتركاً في يوتيوب"),
      (n(g(T, "bing", "indexed_pages")), "صفحة مفهرسة في Bing"), (n(g(T, "youtube", "top_video_views")), "مشاهدة لآخر شورت منشور")]
H = []
H.append(f'''<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>{open(HERE+"/style.css").read()}</style></head><body>
<div class="band"><h1>التقرير اليومي المنظم - TD بالعربي + قناة أخوكم stickman</h1><div class="sub">{title_when} - {rep_name}</div></div>
<div class="kpis">{"".join(f'<div class="kpi"><div class="v">{E(v)}</div><div class="l">{l}</div></div>' for v, l in kp)}</div>''')
# 1 site
rows = [tr(["حالة الموقع", '<span class="up">يعمل</span>' if g(T, "site", "status") == "up" else '<span class="warn">تحقق</span>', E(TX.get("site_status_note", ""))]),
        tr(["عدد المقالات", n(g(T, "site", "articles_total")), E(f"أمس: {n(g(Y,'site','articles_total'))}" if Y else "")]),
        tr(["أرباح الإعلانات (Adsterra)", f"${g(T,'site','adsterra','revenue_usd',default=0):.2f}", E(f"{n(g(T,'site','adsterra','impressions_24_to_28_nov'))} ظهوراً من 24 إلى 28 نوفمبر، {n(g(T,'site','adsterra','clicks',default=0))} نقرات")])]
H.append("<h2>1) الموقع td-arabi.com</h2>" + table(["البند", "الحالة", "التفاصيل"], rows))
if ds:
    H.append("<h3>الزيارات اليومية (StatCounter، بشر حقيقيون فقط)</h3>" + table(["اليوم"] + [dlabel(d) for d in ds],
        [tr([lab] + [str(daily[d].get(k, "-")) for d in ds]) for lab, k in [("مشاهدات الصفحات", "views"), ("الجلسات", "sessions"), ("الزوار", "visitors")]]))
    H.append(f'<div class="note">آخر 7 أيام: {n(sc7.get("views"))} مشاهدة، {n(sc7.get("sessions"))} جلسة، {n(sc7.get("visitors"))} زائراً. {E(TX.get("traffic_note",""))}</div><div class="chart"><img src="../charts/site.png"></div>')
    if TX.get("ga_rows"):
        H.append("<h3>Google Analytics مقابل StatCounter (نفس الفترة)</h3>" + table(["المقياس", "Google Analytics", "StatCounter", "ملاحظات"], ["<tr>" + "".join(f'<td class="r">{E(c)}</td>' for c in r) + "</tr>" for r in TX["ga_rows"]]) + (f'<div class="note">{E(TX["ga_note"])}</div>' if TX.get("ga_note") else ""))
# 2 search
bT, bY = g(T, "bing", default={}), g(Y, "bing", default={})
rows = [tr(["Google Search Console", "صفحات مفهرسة", n(g(Y, "gsc", "indexed")), n(g(T, "gsc", "indexed")), E(f"غير مفهرسة {n(g(T,'gsc','not_indexed'))}، بيانات بتاريخ {g(T,'gsc','data_dated',default='-')}")]),
        *[tr(["Google Search Console", E(r[0]), E(r[1]), "", E(r[2])]) for r in (g(T, "gsc", "perf_rows", default=[]) or [])],
        tr(["Bing", "نقرات / ظهور", f"{n(bY.get('clicks'))} / {n(bY.get('impressions'))}", f"{n(bT.get('clicks'))} / {n(bT.get('impressions'))} {arrow(bT.get('impressions'), bY.get('impressions'))}", ""]),
        tr(["Bing", "صفحات مفهرسة", n(bY.get("indexed_pages")), f"{n(bT.get('indexed_pages'))} {arrow(bT.get('indexed_pages'), bY.get('indexed_pages'))}", f"مستبعدة {n(bT.get('excluded'))}، أخطاء {n(bT.get('errors'))}"]),
        tr(["Bing", "روابط مكتشفة", n(bY.get("urls_discovered")), f"{n(bT.get('urls_discovered'))} {arrow(bT.get('urls_discovered'), bY.get('urls_discovered'))}", f"{n(bT.get('sitemaps'))} خرائط موقع"]),
        '<tr><td class="r">Yandex</td><td>الحالة</td><td colspan="2" class="warn">' + ("أرقامهم متوقفة من جهتهم" if g(T, "yandex", "status") == "frozen_by_yandex" else E(str(g(T, "yandex", "status")))) + f'</td><td class="r">أخطاء {n(g(T,"yandex","site_errors"))}، توصيات {n(g(T,"yandex","recommendations"))}، إشعارات غير مقروءة {n(g(T,"yandex","unread_notifications"))}</td></tr>']
H.append("<h2>2) محركات البحث والفهرسة</h2>" + table(["المصدر", "المؤشر", f"أمس", f"اليوم", "ملاحظات"], rows))
# 3 social
S = T.get("social", {}); SY = Y.get("social", {})
rows = [tr([lab, n(BF.get(k2)), n(SY.get(k)), n(S.get(k)), arrow(S.get(k), SY.get(k))]) for lab, k, k2 in [("فيسبوك (صفحة TD بالعربي)", "facebook_followers", "fb"), ("انستجرام td_arabi", "instagram_followers", "ig"), ("تليجرام t.me/TDArabi_News", "telegram_members", "tg")]]
H.append('<div class="pagebreak"></div><h2>3) السوشيال ميديا</h2><h3>المتابعون</h3>' + table(["المنصة", "أول يوم قياس", "أمس", "اليوم", "التغير عن أمس"], rows))
rows = [tr([lab, n(B.get(k)), n(S.get(k)), arrow(S.get(k), B.get(k))]) for lab, k in [("انستجرام - وصول اليوم", "ig_reach_today"), ("انستجرام - مشاهدات اليوم", "ig_views_today"), ("انستجرام - وصول آخر 7 أيام", "ig_reach_7d"), ("انستجرام - مشاهدات آخر 7 أيام", "ig_views_7d")]]
rows.append(tr(["فيسبوك - تفاعلات / تعليقات (7 أيام)", "0 / 1", f"{n(S.get('facebook_reactions_7d'))} / {n(S.get('facebook_comments_7d'))}", ""]))
H.append("<h3>خطة الريلز والستوريز: قبل الخطة (29 نوفمبر 14:50) مقابل الآن</h3>" + table(["المؤشر", "قبل الخطة", "الآن", "التغير"], rows) + ('<div class="note">مقاييس انستجرام غير متاحة اليوم من ميتا، لذلك لا تُعرض كصفر.</div>' if IG_EMPTY else '<div class="chart"><img src="../charts/ig.png"></div>'))
if TX.get("published_today"):
    H.append("<h3>ما نُشر اليوم</h3>" + table(["المرحلة", "الموعد", "النشر الفعلي", "الحالة"], [tr([E(a), E(b), E(c), f'<span class="{"up" if "تم" in d else "warn"}">{E(d)}</span>']) for a, b, c, d in TX["published_today"]]))
for sec_title, key in [("تجارب جارية", "experiments")]:
    if TX.get(key): H.append(f"<h3>{sec_title}</h3><ul>" + "".join(f"<li>{E(x)}</li>" for x in TX[key]) + "</ul>")
if TX.get("social_note"): H.append(f'<div class="note">{E(TX["social_note"])}</div>')
# 4 youtube
Yt, YY = T.get("youtube", {}), Y.get("youtube", {})
rows = [tr(["المشتركون", n(BF.get("yt")), n(YY.get("subscribers")), f"{n(Yt.get('subscribers'))} (آخر قراءة: {Yt.get('subscribers_confirmed_at','-')})"]),
        tr(["فيديوهات مجدولة قادمة", "-", n(YY.get("scheduled_queue")), E(f"{n(Yt.get('scheduled_queue'))} - {Yt.get('scheduled_detail','')}")])]
H.append('<div class="pagebreak"></div><h2>4) قناة يوتيوب - أخوكم stickman</h2>' + table(["البند", "أول يوم", "أمس", "اليوم"], rows))
# 4b) خريطة الوصول للربح - المرحلة الحالية فقط (500 مشترك + 3 فيديوهات + واحد من: 3,000 ساعة أو 3 ملايين مشاهدة شورتس)
M = Yt.get("milestone") or {}
m_dated = M.get("data_dated") or Yt.get("earn_data_dated") or Yt.get("watch_hours_data_dated", "-")
m_subs, m_subs_goal = M.get("subs", Yt.get("subscribers")), M.get("subs_goal", 500)
m_up, m_up_goal = M.get("uploads_90d"), M.get("uploads_goal", 3)
m_h, m_h_goal = M.get("watch_hours", Yt.get("long_form_watch_hours")), M.get("watch_hours_goal", 3000)
m_s, m_s_goal = M.get("shorts_views"), M.get("shorts_views_goal", 3000000)
def pct(a, b):
    try: return f"{a / b * 100:.0f}%"
    except Exception: return "-"
def big(v):
    if v is None: return "-"
    return f"{v/1000000:.1f} مليون".replace(".0 ", " ") if v >= 1000000 else (f"{v/1000:.1f} ألف".replace(".0 ", " ") if v >= 1000 else n(v))
rows = [tr(["المشتركون", n(m_subs_goal), n(m_subs), pct(m_subs, m_subs_goal)])]
if m_up is not None:
    rows.append(tr(["فيديوهات مرفوعة آخر 90 يوماً", n(m_up_goal), n(m_up), "مكتمل" if m_up >= m_up_goal else "غير مكتمل"]))
rows += [tr(["ساعات مشاهدة طويلة مؤهلة (12 شهراً)", n(m_h_goal), n(m_h), pct(m_h, m_h_goal)]),
        tr(["المسار ب: مشاهدات شورتس مؤهلة (90 يوماً)", big(m_s_goal), big(m_s), pct(m_s, m_s_goal)])]
H.append(f"<h3>خريطة الوصول للربح - المرحلة الحالية (بيانات يوتيوب حتى {E(str(m_dated))})</h3>"
         + table(["المتطلب", "المطلوب", "لدينا", "النسبة"], rows))
m_notes = []
wh_total, wh_shorts, wh_long = Yt.get("watch_hours_28d_total"), Yt.get("watch_hours_28d_shorts"), Yt.get("watch_hours_28d_long")
line = (f"خريطة الوصول للربح: 1,000 مشترك و4,000 ساعة مشاهدة طويلة في 12 شهراً. "
        f"لدينا {n(m_subs)} مشتركاً، والهدف 4,000 ساعة طويلة.")
if wh_total is not None:
    line += f" القراءة الحالية: {wh_total} ساعة مشاهدة إجمالية آخر 28 يوماً"
    if wh_long is not None:
        line += f"، منها {wh_long} ساعة على الفيديو الطويل فقط، وساعات الشورتس لا تُحتسب."
    else:
        line += "، والجزء الخاص بالفيديو الطويل لم يكن متاحاً في هذه القراءة فلم يُقدَّر."
    line += f" (نافذة {E(str(Yt.get('watch_hours_window','5 نوفمبر - 2 ديسمبر')))})."
m_notes.append(line)
try:
    views28 = Yt.get("views_28d")
    h_req = 4000 / 365
    if wh_long is not None:
        h_now = (wh_long or 0) / 28
        m_notes.append(f"المطلوب نحو {h_req:,.1f} ساعة طويلة يومياً مقابل {h_now:,.2f} الآن، أي أن المسار يحتاج فيديو طويلاً منتظماً وليس شورتس.")
    elif views28:
        m_notes.append(f"المطلوب نحو {h_req:,.1f} ساعة طويلة يومياً. لا فيديو طويل مجدول حالياً، فالمسار متوقف حتى يُجدول واحد.")
except Exception:
    pass
H.append('<div class="note">' + "<br>".join(E(x) for x in m_notes) + "</div>")
H.append("<h3>خط الإنتاج</h3>" + table(["المرحلة", "العدد"], [tr(["فيديوهات جديدة في Materials (فحص صباح اليوم)", n(Yt.get("materials_new_unproduced"))]), tr(["جاهزة في Production (آخر جرد، لم يُعاد العد اليوم)", E(Yt.get("production_note","غير متاح"))]), tr(["مجدولة على القناة", E(Yt.get("scheduled_detail",""))])]))
if TX.get("top_videos"):
    H.append(f"<h3>{E(TX.get('top_videos_title') or 'أقوى فيديوهات القناة')}</h3>" + table(["الفيديو", "مشاهدات", "لايكات", "ساعات مشاهدة", "ملاحظة"], ["<tr>" + f'<td class="r">{E(v[0])}</td>' + "".join(f"<td>{E(str(c))}</td>" for c in v[1:4]) + f'<td class="r">{E(v[4])}</td></tr>' for v in TX["top_videos"]]))
    if TX.get("top_videos_note"): H.append(f'<div class="note">{E(TX["top_videos_note"])}</div>')
# 5 day one
H.append("<h2>5) مقارنة \"أول يوم\"</h2>")
if TX.get("day_one_lines"): H.append("<ul>" + "".join(f"<li>{E(x)}</li>" for x in TX["day_one_lines"]) + "</ul>")
H.append('<div class="two"><div class="chart"><img src="../charts/followers.png"></div>' + ('<div class="chart"><img src="../charts/articles.png"></div>' if os.path.exists(HERE + "/charts/articles.png") else "") + "</div>")
if TX.get("youtube_note"): H.append(f'<div class="note">{E(TX["youtube_note"])}</div>')
# 6 open items, 7 suggestions
if TX.get("open_items"):
    H.append("<h2>6) عناصر مفتوحة تحتاج تدخلاً</h2>" + table(["العنصر", "المطلوب", "الأولوية"], ["<tr>" + f'<td class="r">{E(a)}</td><td class="r">{E(b)}</td><td class="{"warn" if c=="مهم" else ""}">{E(c)}</td></tr>' for a, b, c in TX["open_items"]]))
if TX.get("fixes"): H.append("<h2>إصلاحات تمت على الموقع</h2><ul>" + "".join(f"<li>{E(x)}</li>" for x in TX["fixes"]) + "</ul>")
if TX.get("suggestions"): H.append("<h2>7) اقتراحات للتحسين</h2><ul>" + "".join(f"<li>{E(x)}</li>" for x in TX["suggestions"]) + "</ul>")
H.append(f'<div class="foot">مصادر البيانات: StatCounter وGoogle Analytics (الموقع) - Meta Graph API (فيسبوك وانستجرام) - YouTube Studio - Bing وYandex Webmaster - Google Search Console. أُعد التقرير تلقائياً بتاريخ {date} ({"صباحي" if kind=="am" else "مسائي"}). القيم المعلّمة "آخر قراءة" مأخوذة من آخر قراءة مؤكدة.</div></body></html>')
# 8 shop
SH = TX.get("shop")
if SH:
    rows = ["<tr>" + "".join(f'<td class="r">{E(c)}</td>' for c in r) + "</tr>" for r in SH["rows"]]
    H.append("<h2>8) متجر TemplateNest</h2>" + table(["البند", "القيمة", "ملاحظات"], rows) + (f'<p class="note">{E(SH["note"])}</p>' if SH.get("note") else ""))
out_html = f"{HERE}/out/{date}-{kind}.html"
open(out_html, "w").write("".join(H))
pdf = f"{HERE}/out/{date}-{kind}.pdf"
subprocess.run(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf}", "file://" + out_html], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90)
print(pdf)
