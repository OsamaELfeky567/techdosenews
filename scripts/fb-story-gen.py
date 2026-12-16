#!/usr/bin/env python3
"""TD بالعربي Facebook Story card builder (1080x1920).

Usage: python3 fb-story-gen.py --config story.json --out /tmp/story.jpg

story.json:
{
  "color": "#f97316",              # category colour: AI #7c3aed, security #c81e1e, phones #2563eb,
                                   # gaming orange #f97316, companies green #16a34a
  "category": "ألعاب",             # pill label
  "lines": ["سطر أول", "سطر تاني", "سطر تالت"],   # headline, one entry per line
  "sub": "تفصيل صحيح من الخبر، سطر أو سطرين."
}

The card is only half the job: commit the JPEG to story/<YYYY-MM-DD>/1-<slot>.jpg in the site repo,
wait for it to serve at https://td-arabi.com/story/<date>/1-<slot>.jpg, then post it with
  curl -X POST https://td-bot.td-arabi.workers.dev/fbstory -H 'content-type: application/json' \
       -d '{"slot":"morning","image_url":"https://td-arabi.com/story/<date>/1-morning.jpg"}'
The worker owns the Graph call and the Cairo windows (06:30-09:30 morning, 20:30-23:00 evening) and
refuses a duplicate, so never post the same slot twice. Facts must come from the day's article; if the
day has no fresh article, use the newest one on the news sitemap instead of skipping the slot.
Needs headless google-chrome, ImageMagick convert and the Cairo font.
"""
import argparse, json, pathlib, subprocess, tempfile

ap = argparse.ArgumentParser()
ap.add_argument('--config', required=True)
ap.add_argument('--out', required=True)
a = ap.parse_args()
c = json.loads(pathlib.Path(a.config).read_text(encoding='utf-8'))
COL = c.get('color', '#f97316')
lines = '<br>'.join(c['lines'])
html = f"""<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@600;700;800;900&display=swap" rel="stylesheet">
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:1080px;height:1920px;overflow:hidden}}
body{{font-family:Cairo,sans-serif;background:#0b1530;color:#fff;position:relative}}
.grid{{position:absolute;inset:0;background-image:linear-gradient(#ffffff08 1px,transparent 1px),linear-gradient(90deg,#ffffff08 1px,transparent 1px);background-size:90px 90px}}
.g1{{position:absolute;inset:0;background:radial-gradient(900px 700px at 85% 6%, {COL}44, transparent 62%)}}
.g2{{position:absolute;inset:0;background:radial-gradient(800px 700px at 5% 96%, #1d4ed844, transparent 66%)}}
.wrap{{position:absolute;inset:0;padding:90px 70px 80px;display:flex;flex-direction:column}}
.logo{{text-align:right;font-size:56px;font-weight:900;letter-spacing:.5px}}
.logo b{{color:{COL}}}
.pill{{align-self:flex-start;background:{COL};color:#fff;border-radius:999px;padding:12px 46px;font-size:40px;font-weight:800;margin-top:150px}}
h1{{font-size:100px;font-weight:900;line-height:1.28;margin-top:64px}}
.bar{{width:200px;height:12px;background:{COL};border-radius:6px;margin:38px 0 0 auto}}
.sub{{font-size:46px;font-weight:600;line-height:1.6;color:#cbd5e1;margin-top:56px}}
.bottom{{margin-top:auto;display:flex;justify-content:space-between;align-items:center;font-size:36px;font-weight:700;color:#94a3b8}}
.site{{direction:ltr;display:flex;align-items:center;gap:14px}}
.dot{{width:16px;height:16px;border-radius:50%;background:{COL}}}
</style></head><body>
<div class="grid"></div><div class="g1"></div><div class="g2"></div>
<div class="wrap">
  <div class="logo"><b>TD</b> بالعربي</div>
  <div class="pill">{c['category']}</div>
  <h1>{lines}</h1>
  <div class="bar"></div>
  <div class="sub">{c['sub']}</div>
  <div class="bottom"><div>أخبار التقنية كل يوم</div><div class="site"><span class="dot"></span><span>td-arabi.com</span></div></div>
</div></body></html>"""
tmp = pathlib.Path(tempfile.mkdtemp())
(tmp/'s.html').write_text(html, encoding='utf-8')
png = tmp/'s.png'
subprocess.run(['google-chrome','--headless=new','--no-sandbox','--disable-gpu','--hide-scrollbars',
  '--force-device-scale-factor=1','--window-size=1080,1920','--virtual-time-budget=9000',
  f'--screenshot={png}','file://'+str(tmp/'s.html')], check=True, capture_output=True, timeout=90)
subprocess.run(['convert', str(png), '-quality', '90', a.out], check=True, capture_output=True, timeout=60)
print(a.out)
