#!/usr/bin/env python3
"""TD بالعربي - Facebook page carousel builder (article shape, approved 16 Dec 2026).

Shape: 6-8 slides from ONE article. Every point slide carries one capability, a number
taken from the source, and a visual piece of evidence (chips / specs / bars / timeline /
prices) instead of text alone. The last slide is a short close with the TD logo.

Usage:
  python3 fb-carousel-gen.py --config carousel.json --out ./slides

carousel.json:
{
  "color": "#2563eb",            # AI #7c3aed, security #c81e1e, phones #2563eb, gaming #f97316, companies #16a34a
  "category": "هواتف",
  "cover": {"title": "...", "sub": "...", "source": "المصدر: ..."},
  "points": [
    {"title": "كاميرا لايكا ثلاثية", "stat": "200", "unit": "ميجابكسل", "note": "...",
     "evidence": {"kind": "chips", "items": [{"k": "رئيسية", "v": "200"}, ...], "foot": "..."}}
  ],
  "close": {"line": "...", "cta": "...", "source": "..."}
}
Evidence kinds: chips, specs (rows [[label, value], ...]), bars (items [{label, value, unit}], max),
timeline (items [{date, label}]), prices (items [{label, value}], unit), stat2 (items [{v, k}]).

The deck is only half the job: commit the PNGs plus meta.json
({"images": [...], "caption": "...", "fallback_caption": "..."}) to carousel/fb-<date>/ in the site
repo. The td-bot worker posts it at 17:30 Cairo from
https://td-arabi.com/carousel/fb-<date>/meta.json - never post by hand.

Every fact must be checkable against a named source; no store names, no politics, religion,
gambling or medicine, and no other site's logo or watermark in the images.

RTL safety: every Latin run in the config text is auto-wrapped in <span class="ltr">
(dir=ltr, unicode-bidi:isolate) so Arabic text cannot reorder it. Never glue a lone
Arabic conjunction straight onto a Latin name ("وPixel 7"): it renders as a floating
و between two Latin words and reads wrong. Attach the conjunction to an Arabic word
instead ("وهواتف Pixel 7"). Render and look at every slide before committing.
Needs headless google-chrome and the Cairo font (loaded from Google Fonts at render time).
"""
import argparse, json, pathlib, subprocess, html, re

ap = argparse.ArgumentParser()
ap.add_argument('--config', required=True)
ap.add_argument('--out', default='./slides')
a = ap.parse_args()
cfg = json.loads(pathlib.Path(a.config).read_text(encoding='utf-8'))
OUT = pathlib.Path(a.out); OUT.mkdir(parents=True, exist_ok=True)
C = cfg.get('color', '#2563eb')
DARK = '#0b1530'
LIGHT = '#f5f7fa'
FOOT = 'TD بالعربي&nbsp; | &nbsp;تابعنا للمزيد'
esc = html.escape

LATRUN = re.compile(r"[A-Za-z0-9][A-Za-z0-9\.\+\-&'’]*(?:[ ][A-Za-z0-9][A-Za-z0-9\.\+\-&'’]*)*")
HASLAT = re.compile(r"[A-Za-z]")


def _iso_run(m):
    """Wrap a run only when it carries a Latin letter: bare numbers stay plain."""
    t = m.group(0)
    return f'<span class="ltr">{t}</span>' if HASLAT.search(t) else t



def iso(s):
    """Isolate every Latin run so RTL text cannot reorder it.

    A run inside an existing <span class="ltr"> is left alone. Latin names in an
    Arabic line ('وPixel 7', 'Galaxy 7g Pixel') otherwise flip order at render time.
    """
    if not s:
        return s
    out, ltr = [], 0
    for part in re.split(r'(<[^>]+>)', s):
        if part.startswith('<') and part.endswith('>'):
            if re.match(r'<span[^>]*class="ltr"', part):
                ltr += 1
            elif part == '</span>' and ltr:
                ltr -= 1
            out.append(part)
        else:
            out.append(part if ltr else LATRUN.sub(_iso_run, part))
    return ''.join(out)



def page(n, body, bg, cls=''):
    return f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&display=swap" rel="stylesheet">
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1080px;height:1350px;overflow:hidden}}
body{{font-family:Cairo,sans-serif;background:{bg};color:{DARK};position:relative;{cls}}}
.glow{{position:absolute;inset:0;background:radial-gradient(900px 700px at 78% 8%, {C}55, transparent 62%);}}
.glow2{{position:absolute;inset:0;background:radial-gradient(700px 600px at 15% 95%, {C}33, transparent 65%);}}
.light .glow,.light .glow2{{display:none}}
.wrap{{position:absolute;inset:0;padding:52px 62px 44px;display:flex;flex-direction:column}}
.top{{display:flex;align-items:center;justify-content:center;position:relative;height:92px}}
.num{{position:absolute;left:0;top:4px;width:70px;height:70px;border-radius:50%;border:2px solid #ffffff33;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:700;color:#cbd5e1}}
.light .num{{border-color:#0b153022;color:#64748b}}
.logo{{font-size:40px;font-weight:900;letter-spacing:.5px;color:#fff}}
.light .logo{{color:{DARK}}}
.logo b{{color:{C}}}
.mid{{flex:1;display:flex;flex-direction:column;justify-content:center;padding:18px 0}}
.foot{{text-align:center;font-size:27px;font-weight:600;color:#94a3b8}}
.pill{{align-self:center;border:2px solid {C};color:{C};border-radius:999px;padding:8px 38px;font-size:30px;font-weight:700;margin-bottom:30px}}
h1{{font-size:88px;font-weight:900;line-height:1.24;text-align:center;color:#fff}}
.light h1{{color:{DARK};font-size:74px;line-height:1.3}}
h1 .hl{{color:{C}}}
.sub{{text-align:center;font-size:38px;font-weight:600;color:#cbd5e1;margin-top:34px;line-height:1.5}}
.light .sub{{color:#475569}}
.swipe{{text-align:center;font-size:38px;font-weight:800;color:{C};margin-top:48px}}
.src{{text-align:center;font-size:24px;font-weight:600;color:#94a3b8;margin-top:26px}}
.stat{{display:flex;align-items:baseline;justify-content:center;gap:16px;margin:6px 0 30px;direction:rtl}}
.stat b{{font-size:168px;font-weight:900;line-height:1;color:{C};letter-spacing:-2px}}
.stat span{{font-size:40px;font-weight:800;color:#475569}}
.ev{{background:#fff;border-radius:42px;padding:38px 40px;box-shadow:0 18px 44px #0b15300f;border:2px solid #0b15300a}}
.note{{text-align:center;font-size:32px;font-weight:600;line-height:1.5;color:#475569;margin-top:28px}}
.evfoot{{text-align:center;font-size:23px;font-weight:600;color:#94a3b8;margin-top:20px}}
.chips{{display:flex;gap:20px;justify-content:center}}
.chip{{flex:1;background:{C}0f;border:2px solid {C}33;border-radius:30px;padding:24px 12px;text-align:center}}
.chip b{{display:block;font-size:56px;font-weight:900;color:{C};line-height:1.1}}
.chip span{{display:block;font-size:27px;font-weight:700;color:#475569;margin-top:8px}}
.chip i{{display:block;font-style:normal;font-size:21px;font-weight:600;color:#94a3b8;margin-top:2px}}
.ltr{{direction:ltr;unicode-bidi:isolate;display:inline-block}}
.row{{display:flex;justify-content:space-between;align-items:center;padding:17px 6px;border-bottom:2px solid #0b15300d;font-size:33px;font-weight:700}}
.row:last-child{{border-bottom:0}}
.row .k{{color:#64748b;font-weight:600}}
.row .v{{color:{DARK};font-weight:900}}
.bar{{margin:16px 0}}
.bar .bl{{display:flex;justify-content:space-between;font-size:29px;font-weight:700;color:#475569;margin-bottom:8px}}
.bar .bt{{height:34px;border-radius:17px;background:#e2e8f0;overflow:hidden}}
.bar .bf{{height:100%;border-radius:17px;background:linear-gradient(90deg,{C},{C}aa)}}
.tl{{position:relative;padding-right:34px}}
.tl .it{{position:relative;padding:0 0 26px 0}}
.tl .it:last-child{{padding-bottom:0}}
.tl .it:before{{content:'';position:absolute;right:-30px;top:14px;width:18px;height:18px;border-radius:50%;background:{C}}}
.tl .it:after{{content:'';position:absolute;right:-22px;top:32px;bottom:0;width:3px;background:{C}33}}
.tl .it:last-child:after{{display:none}}
.tl .d{{font-size:28px;font-weight:800;color:{C}}}
.tl .l{{font-size:33px;font-weight:700;color:{DARK};margin-top:2px}}
.price{{display:flex;gap:22px}}
.pc{{flex:1;background:{C}0f;border:2px solid {C}33;border-radius:30px;padding:26px 14px;text-align:center}}
.pc .pv{{font-size:52px;font-weight:900;color:{C};line-height:1.1}}
.pc .pu{{font-size:24px;font-weight:700;color:#64748b;margin-top:2px}}
.pc .pl{{font-size:27px;font-weight:700;color:#475569;margin-top:10px}}
.close{{text-align:center}}
.close h1{{font-size:96px}}
.cta{{margin-top:44px;background:linear-gradient(90deg,{C},#0ea5e9);border-radius:999px;padding:24px 34px;text-align:center;color:#fff;font-size:37px;font-weight:800}}
.site{{margin-top:34px;text-align:center;font-size:34px;font-weight:700;color:#93c5fd;direction:ltr}}
</style></head><body class="{cls}">
<div class="glow"></div><div class="glow2"></div>
<div class="wrap"><div class="top"><div class="num">{n}</div><div class="logo"><b>TD</b> بالعربي</div></div>
<div class="mid">{body}</div><div class="foot">{FOOT}</div></div></body></html>"""


def evidence(ev):
    if not ev:
        return ''
    k = ev.get('kind')
    if k == 'chips':
        inner = ''.join(f'<div class="chip"><b>{iso(i["v"])}</b><span>{iso(i["k"])}</span>{("<i>" + iso(i["u"]) + "</i>") if i.get("u") else ""}</div>' for i in ev['items'])
        body = f'<div class="chips">{inner}</div>'
    elif k == 'specs':
        body = ''.join(f'<div class="row"><span class="k">{iso(r[0])}</span><span class="v">{iso(r[1])}</span></div>' for r in ev['rows'])
    elif k == 'bars':
        mx = ev.get('max') or max(i['value'] for i in ev['items'])
        body = ''.join(
            f'<div class="bar"><div class="bl"><span>{iso(i["label"])}</span><span>{i["value"]} {i.get("unit","")}</span></div>'
            f'<div class="bt"><div class="bf" style="width:{max(6, round(i["value"]/mx*100))}%"></div></div></div>'
            for i in ev['items'])
    elif k == 'timeline':
        body = '<div class="tl">' + ''.join(
            f'<div class="it"><div class="d">{iso(i["date"])}</div><div class="l">{iso(i["label"])}</div></div>' for i in ev['items']) + '</div>'
    elif k == 'prices':
        body = '<div class="price">' + ''.join(
            f'<div class="pc"><div class="pv">{iso(i["value"])}</div><div class="pu">{ev.get("unit","")}</div>'
            f'<div class="pl">{iso(i["label"])}</div></div>' for i in ev['items']) + '</div>'
    else:
        body = ''
    foot = f'<div class="evfoot">{iso(ev["foot"])}</div>' if ev.get('foot') else ''
    return f'<div class="ev">{body}{foot}</div>'


slides = {}
cov = cfg['cover']
slides['01-cover.png'] = page(1, f"""
<div class="pill">{cfg['category']}</div>
<h1>{iso(cov['title'])}</h1>
<div class="sub">{iso(cov['sub'])}</div>
<div class="swipe">اسحب ←</div>
<div class="src">{iso(cov.get('source',''))}</div>""", DARK)

n = 2
for p in cfg['points']:
    stat = ''
    if p.get('stat'):
        stat = f'<div class="stat"><b>{p["stat"]}</b><span>{p.get("unit","")}</span></div>'
    note = f'<div class="note">{iso(p["note"])}</div>' if p.get('note') else ''
    slides[f'{n:02d}-point-{n-1}.png'] = page(n, f"""
<h1>{iso(p["title"])}</h1>
{stat}
{evidence(p.get('evidence'))}
{note}""", LIGHT, 'light')
    n += 1

cl = cfg['close']
slides[f'{n:02d}-close.png'] = page(n, f"""
<div class="close"><h1>{iso(cl['line'])}</h1></div>
<div class="cta">{iso(cl.get('cta',''))}</div>
<div class="site">td-arabi.com</div>""", DARK)

for name, doc in slides.items():
    h = OUT / name.replace('.png', '.html')
    h.write_text(doc, encoding='utf-8')
    subprocess.run(['google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
                    '--force-device-scale-factor=1', '--window-size=1080,1350', '--virtual-time-budget=9000',
                    f'--screenshot={OUT/name}', 'file://' + str(h)], check=True, capture_output=True, timeout=90)
    print('rendered', name)
print(len(slides), 'slides')
