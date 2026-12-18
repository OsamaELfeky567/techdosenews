# Numeric limits in the pipeline

Rule, owner via main 18 Dec 2026:

> Any numeric limit we set is built on real consumption, never on failed attempts.

What that means here:

- **AI daily budget** (`scripts/ai-budget.mjs`, `data/ai-budget.json`). Default 600 productive calls a day.
  A call is charged only when it came back with text (`result.json` → `ai_calls`). A 401 (bad key), a 429
  (spent quota) or a network failure returned nothing and costs nothing. `ai_attempts` still records every
  attempt so the log stays honest about how much was tried.
- **The real governor is the provider.** When Gemini answers 429, the run does not need our own ceiling on
  top of it: the provider is already saying no. Our number exists to spread a free daily pool across the
  publishing day, not to stop work a provider would allow.
- **A bad credential is not a rate limit.** The first 401 removes that provider for the rest of the run
  (`scripts/lib/ai-retry.mjs`, `DEAD_STATUS`), and every Groq key is probed once at startup before it joins
  the rotation. On 18 Dec a wrong key produced 96 retries and charged the budget for all of them.
- **Publish volume has no cap.** No daily article ceiling, no publish slots (see `SITE_RULES.md`).
- **Pacing is about the audience, not a limit on work**: Facebook posts are spaced 10 minutes apart so the
  page does not read as spam, and a skipped post is logged as `missed` rather than disappearing.
