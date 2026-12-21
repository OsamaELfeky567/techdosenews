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
    // 21 Dec 2026 (owner via main): a patch built on a main that has since moved conflicts on the generated
    // pages (about.html, category pages, index.html). Dropping it loses the article the run already
    // announced. The data files apply cleanly; the HTML is derived, so keep main's copy of every conflicted
    // file and rebuild the pages from the patched data - the same recipe publish-commit-push.sh used.
    let cf = [];
    try { cf = run("git", ["diff", "--name-only", "--diff-filter=U"]).trim().split("\n").filter(Boolean); } catch (e2) {}
    if (!cf.length) {
      failed.push({ id: a.id, error: "apply: " + String(e.message || e).slice(0, 140) });
      continue;
    }
    say("conflicts on " + cf.length + " file(s) from artifact " + a.id + " - keeping main's copy and rebuilding: " + cf.slice(0, 6).join(", "));
    for (const f of cf) { try { run("git", ["checkout", "--ours", "--", f]); } catch (e3) {} }
    try { run("git", ["add", "-A"]); } catch (e3) {}
    try { run("node", ["scripts/build-site.mjs", "--all"]); } catch (e3) { say("rebuild after conflict failed: " + String(e3.message || e3).slice(0, 120)); }
    try { run("git", ["add", "-A"]); } catch (e3) {}
    // never commit conflict markers: if one survived, this patch is dropped and named in the log
    let markers = "";
    try { markers = run("bash", ["-lc", "git diff --cached -U0 | grep -c '^+<<<<<<<' || true"]).trim(); } catch (e3) {}
    if (markers && markers !== "0") { failed.push({ id: a.id, error: "conflict markers left after rebuild" }); continue; }
    applied.push(a.id);
  }
}
say("applied: " + applied.length + ", failed: " + failed.length);
if (failed.length) say(JSON.stringify(failed));

// 3. one commit, one push
const dirty = run("git", ["status", "--porcelain"]).trim();
if (!dirty) { say("nothing to commit"); console.log(JSON.stringify({ ok: true, applied: applied.length, failed: failed.length, committed: false })); process.exit(0); }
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
  console.log(JSON.stringify({ ok: false, applied: applied.length, failed: failed.length, error: "push failed", detail: lastErr }));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, applied: applied.length, failed: failed.length, committed: true, head, files }));
