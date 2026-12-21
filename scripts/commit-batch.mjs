#!/usr/bin/env node
// One commit for everybody (owner via main, 21 Dec 2026).
//
// Why: seven workflows each pushed their own commits, so Cloudflare Pages rebuilt on every one of them and
// 56% of builds failed over 25 builds an hour. The producers now only write their files and upload them as
// a "pending-changes" artifact; this job runs every 8 minutes, applies every pending artifact onto a fresh
// checkout, and makes ONE commit and ONE push - about 7.5 builds an hour instead of 25+.
//
// Rules: never force-push, never drop a producer's files (a patch that does not apply is reported, not
// skipped silently), and nothing is committed when nothing changed.
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const say = (m) => console.error(m);
// 21 Dec 2026 (owner via main): report every batch to the worker so an empty batch is an alarm, not a silent
// success. The 715-file patch from a pre-fix run reverted this once - if it disappears again, that is why
// /batchlog goes stale. Never fails the job: the report is telemetry, the commit is the work.
const WORKER = process.env.TD_WORKER || "https://td-bot.td-arabi.workers.dev";
async function report(row) {
  try {
    const r = await fetch(WORKER + "/batchreport", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(row) });
    say("batch report: http " + r.status + " " + JSON.stringify(row));
  } catch (e) {
    say("batch report failed: " + String(e.message || e).slice(0, 160) + " cause=" + String((e.cause && e.cause.message) || "").slice(0, 120));
  }
}
// An artifact whose patch is already on main keeps failing to apply on every later batch, which would page
// the owner every 45 minutes for a non-event. Delete what landed, only after the push is verified, so the
// alarm only ever fires for a real loss.
function dropArtifacts(ids) {
  for (const id of ids) {
    try { run("gh", ["api", "-X", "DELETE", `/repos/${REPO}/actions/artifacts/${id}`], { stdio: ["ignore", "ignore", "ignore"] }); }
    catch (e) { say("could not delete artifact " + id + ": " + String(e.message || e).slice(0, 100)); }
  }
}
const REPO = process.env.GITHUB_REPOSITORY || "OsamaELfeky567/techdosenews";
const LOOKBACK_MIN = +(process.env.LOOKBACK_MIN || 90);
const MAX_ARTIFACTS = +(process.env.MAX_ARTIFACTS || 25);

// 1. list recent artifacts named pending-changes
let arts = [];
try {
  const out = run("gh", ["api", `/repos/${REPO}/actions/artifacts?per_page=100`]);
  const j = JSON.parse(out);
  const cut = Date.now() - LOOKBACK_MIN * 60000;
  arts = (j.artifacts || [])
    .filter((a) => a.name === "pending-changes" && !a.expired && Date.parse(a.created_at) >= cut)
    .slice(0, MAX_ARTIFACTS);
} catch (e) {
  say("cannot list artifacts: " + String(e.message || e).slice(0, 200));
}
say("pending artifacts: " + arts.length);

// 2. download and apply each one (a patch of the files the producer wrote)
const work = mkdtempSync(join(tmpdir(), "td-batch-"));
const applied = [];
const failed = [];
for (const a of arts) {
  const dir = join(work, String(a.id));
  try {
    run("gh", ["run", "download", String(a.workflow_run ? a.workflow_run.id : a.id), "-n", "pending-changes", "-D", dir], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    failed.push({ id: a.id, error: "download: " + String(e.message || e).slice(0, 120) });
    continue;
  }
  const patch = join(dir, "changes.patch");
  if (!existsSync(patch) || statSync(patch).size === 0) { failed.push({ id: a.id, error: "empty or missing changes.patch" }); continue; }
  try {
    run("git", ["apply", "--3way", "--whitespace=nowarn", patch]);
    applied.push(a.id);
  } catch (e) {
    failed.push({ id: a.id, error: "apply: " + String(e.message || e).slice(0, 140) });
  }
}
say("applied: " + applied.length + ", failed: " + failed.length);
if (failed.length) say(JSON.stringify(failed));

// 3. one commit, one push
const dirty = run("git", ["status", "--porcelain"]).trim();
if (!dirty) {
  say("nothing to commit");
  if (applied.length) dropArtifacts(applied);   // applied with a clean tree = already on main, not a loss
  await report({ applied: applied.length, failed: failed.length, files: 0, committed: false });
  console.log(JSON.stringify({ ok: true, applied: applied.length, failed: failed.length, committed: false }));
  process.exit(0);
}
const files = dirty.split("\n").length;
run("git", ["add", "-A"]);
run("git", ["-c", "user.name=td-bot", "-c", "user.email=td-bot@td-arabi.com", "commit", "-q", "-m", `batch: ${files} files from ${applied.length} producer run(s) [bot]`]);
let head = run("git", ["rev-parse", "--short", "HEAD"]).trim();
// Other workflows still push directly while they are being switched over, so main can move between our
// checkout and our push. Retry the push after syncing - never force, never drop our commit.
let pushed = false, lastErr = "";
for (let i = 1; i <= 4 && !pushed; i++) {
  try {
    run("git", ["push", "origin", "HEAD:main"], { stdio: ["ignore", "pipe", "pipe"] });
    pushed = true;
    break;
  } catch (e) {
    lastErr = String(e.message || e).slice(0, 200);
    say("push attempt " + i + " failed: " + lastErr);
    try {
      run("git", ["fetch", "-q", "origin", "main"]);
      run("git", ["-c", "user.name=td-bot", "-c", "user.email=td-bot@td-arabi.com", "rebase", "-q", "origin/main"]);
    } catch (e2) {
      say("rebase failed: " + String(e2.message || e2).slice(0, 160));
      run("git", ["rebase", "--abort"], { stdio: ["ignore", "ignore", "ignore"] });
    }
    head = run("git", ["rev-parse", "--short", "HEAD"]).trim();
    await sleep(i * 5000);
  }
}
if (!pushed) {
  say("push failed after 4 attempts: " + lastErr);
  await report({ applied: applied.length, failed: failed.length, files: 0, committed: false, error: "push failed" });
  console.log(JSON.stringify({ ok: false, applied: applied.length, failed: failed.length, error: "push failed", detail: lastErr }));
  process.exit(1);
}
dropArtifacts(applied);
await report({ applied: applied.length, failed: failed.length, files, committed: true, head });
console.log(JSON.stringify({ ok: true, applied: applied.length, failed: failed.length, committed: true, head, files }));
