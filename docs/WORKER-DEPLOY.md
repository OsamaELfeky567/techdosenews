# Worker deploy gate (td-bot, td-publish-keeper)

Written 18 Dec 2026, after the schedule was broken three times in one day by three different causes.
This file is the gate: a worker change is not "done" until the cron heartbeat proves it is alive.

## The one rule

**Cron changes go through `worker/wrangler.toml` and a deploy. Never through the Cloudflare API directly.**

`PUT /accounts/{account}/workers/scripts/{name}/schedules` rewrites the list but detaches the trigger
from the deployed version: the crons look right in the API and nothing fires. That is exactly what
happened on 18 Dec 2026 at 14:21Z. `wrangler deploy` sets the triggers and the version together, so it
is the only path that keeps them consistent.

## How a worker change ships

1. Change the code (or `wrangler.toml`) on `main`.
2. Run `bash /home/sandbox/td-deploy/deploy.sh`. It deploys from `git archive origin/main` with the
   token in the vault (never a repo secret), records the version id and `created_on` in
   `state.json`, checks `/health`, and rolls back on failure.
3. **Wait for the next cron fire and read `GET https://td-bot.td-arabi.workers.dev/beat`.**
   `last.at` must be later than the deploy time, and `by_cron` must list exactly the crons in
   `wrangler.toml`. Only then is the deploy successful. A deploy with a 200 health check and a dead
   schedule is a failed deploy.

## Why `/beat` and not `/stats`

`/stats.updated` only moves when a stats collection runs (it is cached and refreshed when stale), so it
never proved the cron fired. It was read as a heartbeat on 18 Dec 2026 and hid a dead schedule for
several minutes. `/beat` is written at the top of `scheduled()` on every invocation, before any branch,
whatever the outcome.

## Rollback

`wrangler rollback <version-id> --name td-bot --yes` restores code, and the triggers are re-applied by
the next `deploy.sh` run. After a rollback, remove any cron in `wrangler.toml` whose code the rollback
removed, or the worker will be woken for a branch it no longer has.
