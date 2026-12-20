# One committer instead of seven (proposal from the content line, 21 Dec 2026)

## The problem, measured

GitHub Pages accepts about ten builds an hour. Every `git push` to `main` starts one. On 20 Dec 2026:

| UTC hour | builds | failed |
| --- | --- | --- |
| 14:00 | 2 | 1 |
| 15:00 | 6 | 2 |
| 16:00 | 7 | 2 |
| 17:00 | 9 | 3 |
| 18:00 | 9 | 4 |
| 19:00 | 11 | 3 |
| 20:00 | 4 | 1 |
| 21:00 | 27 | 16 (59%) |
| 22:00 | 25 | 14 (56%) |

Up to about eleven builds an hour the failure rate stays near 30%; past twenty-five it passes 55%. A failed build
means the live site stays on the previous commit: articles exist in the repo and 404 on the site until a later build
succeeds. That is the risk, not a broken site.

## The design

1. **Workflows stop committing.** Every workflow that currently runs `git commit` / `git push` keeps writing its
   files and exits. Current committers, by number of commit steps:
   `trend-desk.yml` (4), `generate.yml` (2), `health-check.yml` (2), `auto-publish.yml` (1), `rebuild.yml` (1),
   plus agent-written commits (fbstats, social records).
2. **One scheduled workflow commits.** A new workflow, e.g. `.github/workflows/commit-batch.yml`:

   ```yaml
   name: Batch commit
   on:
     schedule: [{ cron: '*/8 * * * *' }]
     workflow_dispatch:
   concurrency: { group: commit-batch, cancel-in-progress: false }
   permissions:
     contents: write
     pages: read
   jobs:
     commit:
       runs-on: ubuntu-latest
       timeout-minutes: 15
       steps:
         - uses: actions/checkout@v4
           with: { fetch-depth: 0 }
         - uses: actions/setup-node@v4
           with: { node-version: 20 }
         - name: Commit whatever is ready
           run: |
             git config user.name 'github-actions[bot]'
             git config user.email 'github-actions[bot]@users.noreply.github.com'
             node scripts/commit-batch.mjs
         - name: Verify the site went live
           env:
             GITHUB_TOKEN: ${{ github.token }}
           run: node scripts/verify-build.mjs --wait-minutes 12
   ```

   Eight minutes is 7.5 builds an hour at most, under the limit with headroom. The cost is that a new article can
   take up to eight minutes to appear live.
3. **Every workflow needs `contents: read` only** once it stops pushing, so a workflow that writes files must hand
   them over another way: keep the files in the workspace until the batch job runs. Two options:
   - simplest: the producing workflow commits nothing and the batch job rebuilds from data (the articles JSON is
     already written by generate.mjs into the workspace of *its own* run, so this only works for workflows whose
     output lands in the repo before the batch job runs);
   - correct for generate.yml: it keeps one commit of `data/articles/*` (the source of truth for "already
     published"), and drops the site-file commits, which `rebuild.yml` and the batch job replace.

   Practical split that keeps the promise: **generate.yml commits only `data/`** (one commit per run, its run is
   every ~40 minutes), and everything that touches HTML goes through the batch job. That is roughly one build per
   run plus one per batch, still under ten an hour at the current rate.

## Verification

`scripts/verify-build.mjs` runs right after the batch commit, waits for the Pages build of that commit, opens the
articles published in the last six hours, and if a page is 404 or still the old version it waits for one more build
and retries exactly once. It appends one record per run to `data/health/pages-builds.json`:

```json
{ "at": "...", "commit": "abc12345", "build": "built", "checked": 3, "ok": 3, "failed": [], "retried": false }
```

with a rolling `summary.failure_rate`. The daily content report quotes that rate.

## What the ops owner has to do

1. Add `.github/workflows/commit-batch.yml` as above.
2. Remove the `git commit` / `git push` steps from `trend-desk.yml`, `health-check.yml`, `auto-publish.yml`,
   `rebuild.yml`, and from `generate.yml` for anything outside `data/`.
3. Keep the bot identity steps in the batch job only.
4. Nothing else changes: the scripts are plain Node, no dependencies.
