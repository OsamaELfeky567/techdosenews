# Verify every batch commit is live (content line, 21 Dec 2026)

The batch committer (`.github/workflows/commit-batch.yml` + `scripts/commit-batch.mjs`) already makes one push
every eight minutes. What is still missing is the step that answers "did the site actually go live with it?".

`scripts/verify-build.mjs` does that, and writes the number the daily report quotes.

## What it does

1. Takes the commit that was just pushed (or `--commit <sha>`).
2. Polls the GitHub Pages build list until that commit's build is `built` or `errored` (default wait 12 minutes).
3. Opens every article published in the last six hours (`--hours`), with a cache-buster, and checks the page
   returns 200 and contains the article's title.
4. If a page is 404 or still the old version: waits for one more build and retries **exactly once**.
5. Appends one record to `data/health/pages-builds.json` and keeps a rolling `summary.failure_rate`:

```json
{ "at": "2026-12-21T00:30:00Z", "commit": "abc12345", "build": "built", "checked": 3, "ok": 3,
  "failed": [], "retried": false }
```

It always exits 0: it is a report, not a gate. `failed[]` entries name the path and what was seen
(`http 404`, `old-version`, `error: ...`).

## The step to append to `commit-batch.yml`

```yaml
      # content line, 21 Dec 2026: did the site go live with the commit we just pushed?
      - name: Verify the site went live
        if: always()
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: node scripts/verify-build.mjs --wait-minutes 12
```

and one line in that workflow's `permissions:` block:

```yaml
  pages: read
```

Without `pages: read` the build poll returns 403 and the script records `build: timeout`; it still checks the
pages themselves, so a missing permission shows up as a timeout, not as a silent pass.

## What the report uses

`data/health/pages-builds.json` → `summary.failure_rate` (share of recorded runs that had at least one page not
live after one retry). The daily closing report states it next to the article counts.
