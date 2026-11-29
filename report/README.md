# Daily PDF report (08:30 and 22:00 Cairo)
1. Write `snapshots/YYYY-MM-DD.json` (copy yesterday's, update numbers; keep `day_one_anchors`, `reels_plan_baseline_1450`).
   Collect: StatCounter humans-only (daily views/sessions/visitors, 7d), articles_total, GSC, Bing, Yandex, FB/IG/TG (`node scripts/social-metrics.mjs --report`), YouTube + GSC from main (carry forward as "as of" if not sent), Adsterra.
   Day-specific Arabic text goes in `text` (published_today, notes, open_items, suggestions, day_one_lines, top_videos).
2. `python3 report/make_report.py YYYY-MM-DD am|pm` (needs matplotlib, arabic-reshaper, python-bidi, Noto Sans Arabic, google-chrome) -> `report/out/<date>-<kind>.pdf`.
3. Send the PDF to main with a 2-3 line Arabic summary by 08:25 / 22:00. Commit the snapshot.
