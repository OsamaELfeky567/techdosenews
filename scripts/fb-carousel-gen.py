#!/usr/bin/env python3
"""Daily Facebook page carousel builder (TD بالعربي).

Renders 6 slides at 1080x1350 into ./slides (01-cover, 02-hook, 03..05 item cards, 06-final),
then commit that folder to the repo as carousel/fb-<YYYY-MM-DD>/ together with meta.json
({"images": [...], "caption": "...", "fallback_caption": "..."}). The td-bot worker posts it on the
page at 17:30 Cairo from https://td-arabi.com/carousel/fb-<date>/meta.json, so never post by hand.

To reuse: set C to the category colour (AI #7c3aed, security #c81e1e, phones #2563eb, gaming
orange, companies green), then edit the pill, the cover/hook/final text and the `items` list.
Every fact must be checkable against a named source; no store names, no politics, religion,
gambling or medicine, and no other site's logo or watermark in the images.

Layout note (12 Dec 2026, from main): two cards per slide still leave the top of the frame empty.
Either lift the cards towards the header or go to three per slide (then the deck needs a sixth
content slide to keep 6-7 images).

Needs headless google-chrome and the Cairo font (loaded from Google Fonts at render time).
Run: python3 fb-carousel-gen.py   (then look at every slide before committing)
"""
import subprocess, pathlib, html
OUT = pathlib.Path('/tmp/fb13/slides'); OUT.mkdir(exist_ok=True)
C = '#16a34a'      # companies green
DARK = '#0b1530'
LIGHT = '#f5f7fa'
FOOT = 'TD بالعربي&nbsp; | &nbsp;تابعنا للمزيد'

def page(title, body, bg, cls=''):
    return f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&display=swap" rel="stylesheet">
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1080px;height:1350px;overflow:hidden}}
body{{font-family:Cairo,sans-serif;background:{bg};color:{DARK};position:relative;{cls}}}
.glow{{position:absolute;inset:0;background:radial-gradient(900px 700px at 78% 8%, {C}55, transparent 62%);}}
.glow2{{position:absolute;inset:0;background:radial-gradient(700px 600px at 15% 95%, {C}33, transparent 65%);}}
.wrap{{position:absolute;inset:0;padding:54px 64px 46px;display:flex;flex-direction:column}}
.top{{display:flex;align-items:center;justify-content:center;position:relative;height:96px}}
.num{{position:absolute;left:0;top:6px;width:74px;height:74px;border-radius:50%;border:2px solid #ffffff33;display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:700;color:#cbd5e1}}
.light .num{{border-color:#0b153022;color:#64748b}}
.light .glow,.light .glow2{{display:none}}
.logo{{font-size:40px;font-weight:900;letter-spacing:.5px;color:#fff}}
.light .logo{{color:{DARK}}}
.logo b{{color:{C}}}
.mid{{flex:1;display:flex;flex-direction:column;justify-content:center}}
.foot{{text-align:center;font-size:28px;font-weight:600;color:#94a3b8}}
.light .foot{{color:#94a3b8}}
.pill{{align-self:center;border:2px solid {C};color:{C};border-radius:999px;padding:10px 40px;font-size:32px;font-weight:700;margin-bottom:44px}}
h1{{font-size:104px;font-weight:900;line-height:1.22;text-align:center;color:#fff}}
.light h1{{color:{DARK}}}
.bar{{display:inline-block;background:{C};color:#fff;border-radius:26px;padding:2px 34px;margin-top:14px}}
.sub{{text-align:center;font-size:40px;font-weight:600;color:#cbd5e1;margin-top:46px;line-height:1.5}}
.light .sub{{color:#475569}}
.swipe{{text-align:center;font-size:38px;font-weight:800;color:{C};margin-top:56px}}
.cards{{display:flex;flex-direction:column;gap:44px}}
.card{{background:#fff;border-radius:44px;padding:66px 50px;box-shadow:0 22px 50px #0b153014;display:flex;gap:30px;align-items:flex-start}}
.badge{{flex:0 0 auto;width:116px;height:116px;border-radius:30px;background:linear-gradient(160deg,{C},{C}bb);color:#fff;font-size:42px;font-weight:900;display:flex;align-items:center;justify-content:center}}
.ctxt h2{{font-size:58px;font-weight:900;line-height:1.2;margin-bottom:12px;direction:ltr;text-align:right}}
.ctxt p{{font-size:40px;font-weight:600;line-height:1.55;color:#334155}}
.qbox{{background:#fff;border-radius:44px;padding:56px 44px;text-align:center;font-size:64px;font-weight:900;line-height:1.35;color:{DARK}}}
.cta{{margin-top:38px;background:linear-gradient(90deg,{C},#0ea5e9);border-radius:999px;padding:26px 40px;text-align:center;color:#fff;font-size:40px;font-weight:800}}
.site{{margin-top:34px;text-align:center;font-size:34px;font-weight:700;color:#93c5fd;direction:ltr}}
</style></head><body class="{cls}">
<div class="glow"></div><div class="glow2"></div>
<div class="wrap"><div class="top"><div class="num">{title['n']}</div><div class="logo"><b>TD</b> بالعربي</div></div>
<div class="mid">{body}</div><div class="foot">{FOOT}</div></div></body></html>"""

slides = {}

slides['01-cover.png'] = page({'n':'1'}, f"""
<div class="pill">شركات وتطبيقات</div>
<h1>6 اختصارات<br><span class="bar">في كروم</span></h1>
<div class="sub">توفّر عليك وقت كل يوم</div>
<div class="swipe">اسحب ←</div>""", DARK)

slides['02-hook.png'] = page({'n':'2'}, """
<h1 style="font-size:84px">بتستخدم كروم كل يوم؟<br><span style="color:#16a34a">فيه اختصارات</span><br><span style="color:#16a34a">معظم الناس مش عارفاها.</span></h1>
<div class="sub">ستة اختصارات بضغطة واحدة،<br>ومن غير أي إضافة.</div>""", LIGHT, 'light')

items = [
 ("Ctrl + Shift + T", "رجّع التبويب اللي قفلته بالغلط. بيجيبهم كلهم بنفس ترتيب الإغلاق."),
 ("Ctrl + Shift + N", "نافذة تصفّح متخفي من غير ما تفتح الإعدادات."),
 ("Ctrl + 1 … 8", "انتقل لأي تبويب برقمه على طول. وCtrl + 9 بيروح لآخر تبويب."),
 ("Ctrl + Tab", "التبويب اللي بعده. وCtrl + Shift + Tab بيرجعك للّي قبله."),
 ("Alt + ←", "رجّعك للصفحة اللي كنت فيها قبلها، زي زرار الرجوع."),
 ("F11", "ملء الشاشة، ومفيش أي حاجة حواليك غير الصفحة."),
]
for idx in range(0, 6, 2):
    n = 3 + idx//2
    cards = ''.join(f"""<div class="card"><div class="badge">{i+1:02d}</div>
      <div class="ctxt"><h2>{html.escape(items[i][0])}</h2><p>{items[i][1]}</p></div></div>""" for i in (idx, idx+1))
    slides[f'{n:02d}-items-{idx//2+1}.png'] = page({'n':str(n)}, f'<div class="cards">{cards}</div>', LIGHT, 'light')

slides['06-final.png'] = page({'n':'6'}, f"""
<div class="qbox">إيه أكتر اختصار<br>بتستخدمه كل يوم؟</div>
<div class="cta">احفظ البوست وشاركه مع اللي بيشتغل معاك</div>
<div class="site">td-arabi.com</div>""", DARK)

for name, doc in slides.items():
    h = OUT/name.replace('.png','.html')
    h.write_text(doc, encoding='utf-8')
    subprocess.run(['google-chrome','--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars',
        '--force-device-scale-factor=1','--window-size=1080,1350','--virtual-time-budget=9000',
        f'--screenshot={OUT/name}', 'file://'+str(h)], check=True, capture_output=True, timeout=90)
    print('rendered', name)
