# Content machine — state

Last updated: 19 Dec 2026, 06:10 Cairo, by the content-machine task agent (expires 07:02 the same morning).
Written so the next agent continues from here instead of rediscovering it.

## The goal

No day passes without publishing, and no manual step blocks the middle. One daily check at 07:00 Cairo that
repairs what it can and otherwise says, in one file, why the day did not publish.

## What runs today

| Piece | Where | When | Notes |
|---|---|---|---|
| Article pipeline | `.github/workflows/generate.yml` → `scripts/generate.mjs` | dispatched by the worker every ~40 min | publishes at most `MAX_PER_DAY = 6` |
| Daily health check | `.github/workflows/health-check.yml` → `scripts/health-check.mjs` | 07:00 Cairo, one run per day | writes `data/health/latest.json` + `HEALTH-LOG.md` |
| Rejected-candidate record | `scripts/record-candidates.mjs` | after every generate run | `data/health/candidates.json` |
| AI budget | `scripts/ai-budget.mjs` + a gate step in `generate.yml` | every run | 300 calls/day, paced across 07:00–23:00 Cairo |
| Source block | `scripts/ensure-sources.mjs` | after every build and in `rebuild.yml` | every article page ends with source name + link + date |
| X ledger | `data/social/x-last.json` | after each post | committed by its own step |
| Worker | `worker/worker.js` on Cloudflare | schedules Telegram/FB/X posts, the evening roundup | see "worker deploy" below |

## What changed on 18–19 Dec 2026

- **Bot Fight Mode was on** for td-arabi.com and answered 403 to the worker and to every script reading an
  article. Turned off in the zone (Security → Settings → Bot traffic). Site, worker and Googlebot all answer
  200 now. This was the whole "the worker cannot read the page" incident.
- **X posts** now open with two sentences of the site's own analysis, then the link (X counts original
  content only).
- **YouTube**: the evening roundup is scheduled with `publishAt` 21:30 Cairo and dispatched at 21:05; copy
  says «الرابط في الوصف».
- **AI retry**: a model that answers 429/503 cools down 75 s instead of being banned for the run; one attempt
  per provider; `MAX_PROVIDER_FAILS = 6`; backoff 40 s; `RUN_BUDGET_MS = 22 min`.
- **Daily AI budget** (owner via main): 300 calls/day paced across the day. A run that finds the day's line
  reached records `deferred_quota` and waits for tomorrow — it is not a failure and must not be reported as
  one. The health check prints `X/300 AI calls used today, N run(s) deferred`.
- **AdSense content rules** (owner via main, after a "low-value content" rejection):
  1. every article page ends with a source block: name + link + date (`ensure-sources.mjs`, deterministic);
  2. the first two sentences answer the search question — enforced by `openingProblem()` in
     `generate.mjs`, which rejects a draft that opens with an introduction, runs past 50 words before the
     answer, or names no number/company/product;
  3. no number without a source — already enforced (unverified numbers are dropped, and a draft that goes
     thin is rejected);
  4. at most 6 articles a day, and an article that fails the rules is not published;
  5. the writer's prompt now states the opening shape explicitly, `finishReason` is logged, and the Gemini
     output ceiling is 16384 tokens.

## Open, and the next move for each

1. **The opening gate rejects most drafts.** Measured against the last 40 published articles: 12 pass, 28 do
   not. The prompt fix is in `main` now but has not been measured for a full day. Target set by main: 4 of 6
   attempts pass. If it stays under that, the next step is a one-shot repair — ask the model to rewrite only
   the first paragraph — before rejecting the candidate.
2. **GROQ_API_KEY answers 401.** Seen in `candidates.json`:
   `groq:openai/gpt-oss-120b :: other (groq HTTP 401 …)`. The Groq fallback is dead until the key is
   replaced, which means Gemini's daily quota is the only provider. Needs the owner.
3. **Gemini quota.** 300 calls/day is a guess; the first full day of `data/ai-budget.json` will show the real
   consumption. If 3–4 articles a day cannot fit, ask for a second key.
4. **`deploy-workers.yml` is a green no-op.** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not in
   the repo secrets, so the Deploy step is skipped every time. The worker nevertheless runs recent code, so
   something else deploys it (Workers Builds or another agent). Do not assume a push reaches production:
   verify `/health` and `/xpost?dry_run=1` after any worker change.
5. **td-bot lives in a Cloudflare account the browser is not signed into.** The dashboard session is
   `osamaelfeky.fl` (account `a97cf49e…`), which holds the zone but no Workers. `wrangler.toml` names
   `bf3f4d5c…`. Signing in there needs credentials this agent cannot read.
6. **TikTok is not ours.** The line in the daily report says so on purpose; TikTok belongs to the TikTok
   platform agent.
7. **TD Lab** (not this machine): Sat/Tue/Thu 20:30 Cairo.

## Rejection reasons, 18 Dec 2026 (18 runs)

Statuses: 3 published, 4 `no_article_passed`, 10 `ai_failed`, 1 `deferred_quota`.

Rejected candidates by gate:

| Reason | Count |
|---|---|
| thin, expansion budget spent | 264 |
| thin before expansion | 36 |
| no editorial layer | 17 |
| thin after unverified numbers dropped | 17 |
| no named entity | 14 |
| thin body (Nw) | 12 |
| structure (empty list item / heading) | 5 |
| duplicate per AI | 1 |
| number written in words | 1 |

Provider failures: Gemini 429/503 (3.1-flash-lite 17, 3.5-flash-lite 17+3, 3.6-flash 14+6) and Groq 429 ×5,
401 ×1.

## Where to look

- Map of every platform, owner, time and failure point: `data/health/PUBLISHING-MAP.md`
- The one file to read each morning: `data/health/HEALTH-LOG.md` (and `latest.json` for detail)
- What the pipeline refused and why: `data/health/candidates.json`
- AI spend: `data/ai-budget.json`
- Live site checks: `https://td-arabi.com/data/health/latest.json`, `/data/health/HEALTH-LOG.md`
