# TD-Arabi working rules (owner standing rules, do not change without the owner)

## Images
1. Every article uses one of OUR OWN images only: (a) a free, licensed Pexels photo that matches the story, or (b) the branded TD card rendered from the headline. A photo taken from a source site is never used again (owner decision 8 Dec 2026, AdSense readiness: no reused third-party imagery).
2. The generator decides which: the AI sets `image_fit: generic` when a general photo of the category fits the story, and `image_fit: none` when the story is about a specific product and a generic photo would mislead the reader. `none` means the branded card.
3. Caption: Pexels -> "الصورة: Pexels"; branded card -> no caption.
4. Social previews (og:image, twitter:image, Telegram/Facebook) use news/<slug>/og-v3.jpg: the branded card (a stock photo may sit behind a light brand tint).
5. Older articles are migrated newest-first by scripts/adsense-backfill.mjs (the workflow `adsense-backfill.yml`).

## Sourcing and value-add (owner decision 8 Dec 2026, AdSense readiness)
- Every article ends with a clear, polite source block: the outlet name, the original headline and a link with rel="nofollow noopener".
- Every article carries an original `analysis` paragraph with an Egypt/Arab-reader angle: price only if the source states it, availability, quick comparison. Strictly no number, price or date that is not in the source, and no EGP conversion or invented local price. If the source has no price, the analysis carries no number.
- Byline: one named editor (pen name "أحمد سمير"), author page at /author/ahmed-samir/. No anonymous "team" byline.
- Volume: no daily cap (owner via main, 18 Dec 2026). The publish windows in data/slots.json are the rhythm: 04, 07, 09, 11, 13, 15, 17 UTC (06:17, 09:17, 11:17, 13:17, 15:17, 17:17, 19:17 Cairo), plus at most 1 Google Trends article. Any candidate that passes the quality gate publishes, whatever the count. Quality gate unchanged.

## Trending topics
- GTA 6 is a tracked topic (boost, bypasses the tech filter). Gaming is a standing category ("ألعاب") with GameSpot and VGC feeds, gated to gaming keywords.
- Verification: rely only on the source text. Rumors, player claims and unconfirmed leaks are written as unconfirmed claims, never as fact; no invented dates or features. Official sources (Rockstar) and credible outlets only.
- Quality gate always on (MIN_WORDS 650, no Markdown leaks, no dialect).

## Posting
- Publish to our own Telegram channel (t.me/TDArabi_News) and Facebook page (tdarabi) only. Never post in channels or groups that are not ours. No betting, politics or religion content.
- Bot promo on the site stays off until the owner says yes.

## Egypt phone prices (/prices/) — owner request 8 Dec 2026
- The page lists real, currently listed prices only: model, storage, price in EGP, the store and the date it was read. A model with no published price in a source is never shown and no price is estimated, converted or rounded from another market.
- Sources are stores that publish prices themselves: Dream 2000 (retailer, product JSON) and the Samsung Egypt official store (schema.org ItemList). Amazon Egypt and Noon Egypt block datacenter requests, so they are not scraped; nothing is ever copied from an aggregator or a comparison site.
- Update runs once a day (04:17 UTC) inside phone-prices.yml. A price that moves more than 30% in one day is rejected and the previous price is kept (marked "مُعلَّق") and reported as a GitHub issue. If a source returns under half its usual rows, or every source fails, the page keeps its last good data and the run fails loudly.
- Nothing is paid for: no API keys, no paid data provider.
