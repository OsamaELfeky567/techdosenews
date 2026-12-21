#!/usr/bin/env node
// One commit for everybody (owner via main, 21 Dec 2026).
//
// Why: seven workflows each pushed their own commits, so Cloudflare Pages rebuilt on every one of them and
// 56% of builds failed over 25 builds an hour. The producers now only write their files and upload them as
// a "pending-changes" artifact; this job runs every 8 minutes, applies every pending artifact onto a fresh
// checkout, and makes ONE commit and ONE push - about 7.5 builds an hour instead of 25+.
//
// Rules: never force-push, never drop a producer's files silently (a patch that does not apply, or that
// fails the gate, is named in the log and in the batch report), nothing is committed when nothing changed,
// and no commit is made while a data/*.json is invalid or a file carries git conflict markers.
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, statSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkFiles, patchPaths } from "./batch-validate.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const say = (m) => console.error(m);
const REPO = process.env.GITHUB_REPOSITORY || "OsamaELfeky567/techdosenews";
const LOOKBACK_MIN = +(process.env.LOOKBACK_MIN || 90);
const MAX_ARTIFACTS = +(process.env.MAX_ARTIFACTS || 25);
const MAX_AGE_MIN = +(process.env.MAX_AGE_MIN || 40);
// Owner via main, 21 Dec 2026: a producer writes content, never the pipeline. Those sections are cut out of
// the patch before it is applied (stripPipelineFiles) - the article inside still lands.
const FORBIDDEN = /^(scripts|worker|workers|\.github)\//;

// Report every batch to the worker so an empty batch is an alarm, not a silent success. Never fails the
// job: the report is telemetry, the commit is the work.
const WORKER = process.env.TD_WORKER || "https://td-bot.td-arabi.workers.dev";
async function report(row) {
  try {
    const r = await fetch(WORKER + "/batchreport", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(row) });
    say("batch report: http " + r.status + " " + JSON.stringify(row));
  } catch (e) {
    say("batch report failed: " + String(e.message || e).slice(0, 160) + " cause=" + String((e.cause && e.cause.message) || "").slice(0, 120));
  }
}

// An artifact whose patch already landed keeps failing to apply on every later batch, which would page the
// owner every 45 minutes for a non-event. Delete what landed, only after the push is verified.
function dropArtifacts(ids) {
  for (const id of ids) {
    try { run("gh", ["api", "-X", "DELETE", `/repos/${REPO}/actions/artifacts/${id}`], { stdio: ["ignore", "ignore", "ignore"] }); }
    catch (e) { say("could not delete artifact " + id + ": " + String(e.message || e).slice(0, 100)); }
  }
}

// Owner via main, 21 Dec 2026: a producer patch that carries scripts/, worker/ or .github/ is not thrown
// away - those sections are cut out and the content is applied. The article must not be lost because the
// operator happened to be editing the worker.
function stripPipelineFiles(txt) {
  return txt.split(/^(?=diff --git )/m).filter((sec) => !/^diff --git a\/(scripts|worker|workers|\.github)\//.test(sec)).join("");
}

// A conflicted data json is usually a list (articles index, archive, list) where main and the patch each
// added entries. Taking one side drops somebody's article, so merge the two sides by id instead. Anything
// that does not parse on both sides keeps main's copy.
function mergeConflictedJson(f) {
  try {
    const ours = JSON.parse(run("git", ["show", ":2:" + f]));
    const theirs = JSON.parse(run("git", ["show", ":3:" + f]));
    if (!Array.isArray(ours) || !Array.isArray(theirs)) return false;
    const key = (x) => (x && (x.id || x.path || x.url)) || JSON.stringify(x).slice(0, 40);
    const map = new Map();
    for (const x of ours) map.set(key(x), x);
    for (const x of theirs) {
      const k = key(x);
      const prev = map.get(k);
      if (!prev) { map.set(k, x); continue; }
      if (String(x.date || "") > String(prev.date || "")) map.set(k, x);
    }
    // Owner via main, 21 Dec 2026: an article the owner removed must stay removed. A patch built before the
    // removal still carries its index entry, and a plain union put it back. Anything recorded in
    // data/health/removed-articles.json is dropped from the merge.
    let removed = new Set();
    try {
      const hist = JSON.parse(readFileSync("data/health/removed-articles.json", "utf8"));
      for (const r of Array.isArray(hist) ? hist : []) {
        if (r && r.id) removed.add(String(r.id));
        if (r && r.path) removed.add(String(r.path));
      }
    } catch (e) {}
    const keep = [...map.values()].filter((x) => {
      if (!removed.size) return true;
      const k = String(key(x));
      const path = String((x && x.path) || "");
      return !removed.has(k) && !(path && removed.has(path)) && !(path && [...removed].some((r) => r && path.startsWith(String(r).replace(/\/$/, ""))));
    });
    writeFileSync(f, JSON.stringify(keep, null, 1) + "\n");
    run("git", ["add", "--", f]);
    return true;
  } catch (e) { return false; }
}

// A patch whose generated HTML conflicts can still carry the article itself. data/ and news/ are the work;
// every page is derived from them, so apply just those and rebuild.
function applyDataOnly(patch, dir) {
  let txt = "";
  try { txt = readFileSync(patch, "utf8"); } catch (e) { return 0; }
  // Owner via main, 21 Dec 2026: when the whole patch will not apply, drop only the files that conflict and
  // keep the rest - the article inside must not be lost because one file moved on main.
  const keep = txt.split(/^(?=diff --git )/m).filter((p) => /^diff --git a\//.test(p) && !/^diff --git a\/(scripts|worker|workers|\.github)\//.test(p));
  let touched = 0, i = 0;
  for (const section of keep) {
    const f = join(dir, "s" + (i++) + ".patch");
    try { writeFileSync(f, section); } catch (e) { continue; }
    // one counter file that conflicts must not take the article down with it
    try { run("git", ["apply", "--3way", "--whitespace=nowarn", f]); touched++; } catch (e) { }
  }
  return touched;
}

function conflicted() {
  try { return run("git", ["diff", "--name-only", "--diff-filter=U"]).trim().split("\n").filter(Boolean); } catch (e) { return []; }
}

function resolveConflicts(files) {
  for (const f of files) {
    if (/^data\/.*\.json$/.test(f) && mergeConflictedJson(f)) { say("merged " + f + " by id"); continue; }
    try { run("git", ["checkout", "--ours", "--", f]); } catch (e) {}
  }
  try { run("git", ["add", "-A"]); } catch (e) {}
}

// A patch that fails the gate is undone file by file, so the patches before it stay applied and the bad one
// is named instead of blocking every other producer.
function dropPaths(paths) {
  for (const f of paths) {
    try { run("git", ["checkout", "HEAD", "--", f], { stdio: ["ignore", "ignore", "ignore"] }); }
    catch (e) {
      try { unlinkSync(f); } catch (e2) {}
      try { run("git", ["rm", "--cached", "--ignore-unmatch", "-q", f], { stdio: ["ignore", "ignore", "ignore"] }); } catch (e2) {}
    }
  }
}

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

// 2. download, apply and gate each one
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
  // 21 Dec 2026 (owner via main): a patch that waited is a patch that ships old code over newer work. Drop
  // anything older than MAX_AGE_MIN, and anything whose own files moved on main after it was built - that is
  // how a script edit was silently reverted twice tonight.
  // 21 Dec 2026: the limit was 15 min against a ~14 min batch cadence, so a producer that finished a minute
  // after a batch was 16-17 min old at the next one and got dropped as stale (run 50816328695, artifact
  // 17443539056 - no article in it, only health files). The real hazard is a patch carrying OLD PIPELINE code,
  // and that is checked separately below; age alone must never throw away an article a run already announced.
  const ageMin = (Date.now() - Date.parse(a.created_at)) / 60000;
  if (ageMin > MAX_AGE_MIN) {
    // The article exception is narrow on purpose: a patch from the old full-site-build era carries every page
    // and would revert hours of work, so it must stay dropped no matter what is inside it.
    const touchedNow = patchPaths(readFileSync(patch, "utf8"));
    const articlePages = touchedNow.filter((f) => /^news\/[^/]+\/index\.html$/.test(f) && !existsSync(f));
    const newArticle = articlePages.length > 0 && articlePages.length <= 3 && touchedNow.length <= 40 && ageMin <= 120;
    if (!newArticle) {
      say("dropping artifact " + a.id + ": " + Math.round(ageMin) + " minutes old (limit " + MAX_AGE_MIN + "), no new article inside");
      failed.push({ id: a.id, error: "stale: " + Math.round(ageMin) + " min old, dropped" });
      dropArtifacts([a.id]);
      continue;
    }
    say("artifact " + a.id + " is " + Math.round(ageMin) + " minutes old but carries a new article page - applying it instead of dropping");
  }
  let touched = patchPaths(readFileSync(patch, "utf8"));
  const forbidden = touched.filter((f) => FORBIDDEN.test(f));
  let patchFile = patch;
  if (forbidden.length) {
    const kept = stripPipelineFiles(readFileSync(patch, "utf8"));
    if (!kept.trim()) {
      say("artifact " + a.id + " carries only pipeline files (" + forbidden.slice(0, 4).join(", ") + ") - nothing to apply");
      failed.push({ id: a.id, error: "only pipeline files: " + forbidden.slice(0, 4).join(", ") });
      dropArtifacts([a.id]);
      continue;
    }
    patchFile = join(dir, "content-only.patch");
    writeFileSync(patchFile, kept);
    touched = patchPaths(kept);
    say("stripped " + forbidden.length + " pipeline file(s) from artifact " + a.id + " (" + forbidden.slice(0, 4).join(", ") + ") and kept the content");
  }
  let runHead = a.workflow_run && a.workflow_run.head_sha;
  if (!runHead && a.workflow_run && a.workflow_run.id) {
    try { runHead = JSON.parse(run("gh", ["api", `/repos/${REPO}/actions/runs/${a.workflow_run.id}`])).head_sha; } catch (e) { runHead = null; }
  }
  if (runHead) {
    let moved = [];
    try {
      const out = run("git", ["diff", "--name-only", runHead, "HEAD", "--"].concat(touched)).trim();
      moved = out ? out.split("\n").filter(Boolean) : [];
    } catch (e) { moved = []; }
    // Owner via main, 21 Dec 2026: this check dropped whole article patches as "stale" because every build
    // rewrites 600-700 pages (ad slots), so any push between the producer run and the batch made the patch
    // look stale - publishing stopped for 90 minutes and the Xiaomi price page was lost twice. Only a PIPELINE
    // file moving is a real hazard (that is how a script got reverted twice); page and data churn is handled by
    // the conflict path below, which merges the data lists and rebuilds every page from them.
    if (moved.length) {
      const scripts = moved.filter((f) => /^(scripts|worker|workers|\.github)\//.test(f));
      if (scripts.length) {
        say("dropping artifact " + a.id + ": a pipeline file changed on main after it was built (" + scripts.slice(0, 4).join(", ") + ")");
        failed.push({ id: a.id, error: "stale base: pipeline file moved on main (" + scripts.slice(0, 3).join(",") + ")" });
        dropArtifacts([a.id]);
        continue;
      }
      say("artifact " + a.id + " is behind main on " + moved.length + " generated file(s) - applying it and rebuilding, not dropping it");
    }
  }
  let applyError = null;
  try {
    run("git", ["apply", "--3way", "--whitespace=nowarn", patch]);
  } catch (e) {
    applyError = e;
  }
  if (applyError) {
    // A patch built on a main that has since moved conflicts on the generated pages, or on a counter file.
    // Dropping it loses the article the run already announced, so keep what is ours for the pages, merge the
    // data lists by id, and rebuild every page from the patched data.
    const cf = conflicted();
    if (cf.length) {
      say("conflicts on " + cf.length + " file(s) from artifact " + a.id + " - resolving and rebuilding: " + cf.slice(0, 6).join(", "));
      resolveConflicts(cf);
      try { run("node", ["scripts/build-site.mjs", "--all"]); } catch (e3) { say("rebuild after conflict failed: " + String(e3.message || e3).slice(0, 120)); }
      try { run("git", ["add", "-A"]); } catch (e3) {}
    } else {
      const appliedCount = applyDataOnly(patchFile, dir);
      const ok = appliedCount > 0;
      if (ok) {
        const cf3 = conflicted();
        say("artifact " + a.id + " applied as data-only (" + appliedCount + " file(s)); resolving " + cf3.length + " conflicted file(s)");
        resolveConflicts(cf3);
        try { run("node", ["scripts/build-site.mjs", "--all"]); } catch (e4) { say("rebuild failed: " + String(e4.message || e4).slice(0, 120)); }
        try { run("git", ["add", "-A"]); } catch (e4) {}
      }
      if (!ok) {
        failed.push({ id: a.id, error: "apply: " + String(applyError.message || applyError).slice(0, 140) });
        continue;
      }
    }
  }
  // The gate: no conflict markers anywhere, every data json parses, every news page is a full document.
  const problems = checkFiles(touched);
  if (problems.length) {
    say("gate rejected artifact " + a.id + ": " + problems.join("; ").slice(0, 300));
    dropPaths(touched);
    failed.push({ id: a.id, error: problems.join("; ").slice(0, 300) });
    continue;
  }
  applied.push(a.id);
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
// Final gate over everything that is about to be committed, not only what the patches named.
// 21 Dec 2026: GitHub refuses any push from the Actions token that creates or updates a file under
// .github/ ("refusing to allow a GitHub App to create or update workflow"), and one producer patch carrying a
// workflow file blocked every other producer for 15 minutes. Keep main's copy here; workflow changes ship
// from my own commits, which use the account token.
try {
  const wf = run("git", ["diff", "--cached", "--name-only", "--", ".github"]).trim();
  if (wf) {
    say("workflow files kept as main's (the Actions token cannot change them): " + wf.replace(/\n/g, " "));
    run("git", ["checkout", "HEAD", "--", ".github"]);
    run("git", ["add", "-A"]);
  }
} catch (e) { say("could not reset .github: " + String(e.message || e).slice(0, 120)); }
// 21 Dec 2026 (owner via main): index.json lost entries twice tonight - a stale patch replaces the whole
// file, so an article that landed a minute earlier dropped out of the index and its page disappeared. The
// pages on disk are the truth; reconcile the index against them before anything is committed.
try {
  const out = run("node", ["scripts/index-consistency.mjs", "--fix"]);
  if (out && !/"changes":0/.test(out)) say("index consistency: " + out.trim().slice(0, 300));
  run("git", ["add", "-A"]);
} catch (e) { say("index consistency failed: " + String(e.message || e).slice(0, 200)); }
// Owner via main, 21 Dec 2026, two different cases:
//  1) a patch that ADDS or EDITS a pipeline file is normal noise - cut it out of the commit and ship the content.
//  2) a patch that DELETES one is never normal - stop the whole batch, keep the artifacts, and report it at once.
// (A stale copy of scripts/commit-batch.mjs once rode inside a batch commit and silently reverted a rule; the
//  cut keeps that from happening without stopping publishing.)
// 22 Dec 2026 (owner via main): a stale carousel patch deleted carousel/2026-12-21 twenty minutes after
// that carousel had been published, so /carousel/2026-12-21/meta.json answered 404 until it was restored
// by hand. A carousel is built once and never removed: a deletion under carousel/ is undone, the rest of
// the batch ships.
try {
  const carDel = run("git", ["diff", "--cached", "--name-status", "--", "carousel"]).trim().split("\n").filter((l) => /^D/.test(l));
  if (carDel.length) {
    say("carousel deletions undone: " + carDel.join(" | ").slice(0, 300));
    for (const line of carDel) {
      const path = line.split("\t")[1];
      if (path) { try { run("git", ["checkout", "HEAD", "--", path]); } catch (e) {} }
    }
  }
} catch (e) { say("carousel delete guard failed: " + String(e.message || e).slice(0, 150)); }
const pipeStaged = run("git", ["diff", "--cached", "--name-status", "--", "scripts", "worker", "workers"]).trim();
if (pipeStaged) {
  const pipeLines = pipeStaged.split("\n").filter(Boolean);
  const deleted = pipeLines.filter((l) => /^D/.test(l));
  if (deleted.length) {
    const line = deleted.join(" | ").slice(0, 400);
    say("STOP: this batch would delete pipeline files, nothing committed: " + line);
    await report({ applied: applied.length, failed: failed.length, files: 0, committed: false, error: "pipeline files deleted in a batch: " + line.slice(0, 250) });
    console.log(JSON.stringify({ ok: false, applied: applied.length, failed: failed.length, error: "pipeline deleted", staged: line }));
    process.exit(1);
  }
  say("pipeline files cut from the batch (not deletions, main's copy kept): " + pipeLines.join(" | ").slice(0, 300));
  run("git", ["checkout", "HEAD", "--", "scripts", "worker", "workers"]);
}
// Duplicate gate (owner via main, 21 Dec 2026): the same story under two URLs hurts AdSense more than a quiet
// day. A NEW article whose headline shares most of its words with one published in the last 48 hours is not
// published: its page leaves this commit and the pair is recorded. Everything is logged, nothing is silent.
const DUP_WINDOW_MS = 48 * 3600e3;
const words = (s) => String(s || "").toLowerCase()
  .replace(/[^\u0621-\u064aa-z0-9\s]/g, " ")
  .split(/\s+/).filter((w) => w.length > 2);
const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
};
// The primary entity is the Latin/digit part of a headline ("One UI 9.5", "Galaxy S26 Ultra", "iPhone 17"):
// two stories about the same product are the same news even when the Arabic wording is completely different.
const entities = (s) => (String(s || "").toLowerCase().match(/[a-z][a-z0-9.+-]*|\d+(?:\.\d+)?/g) || []);
try {
  const added = run("git", ["diff", "--cached", "--name-status", "--", "news"]).split("\n").filter((l) => /^A\s/.test(l));
  if (added.length) {
    const idxPath = "data/articles/index.json";
    const idx = JSON.parse(readFileSync(idxPath, "utf8"));
    const now = Date.now();
    const recent = idx.filter((a) => a && a.title && a.date && now - Date.parse(a.date) <= DUP_WINDOW_MS);
    const dropped = [];
    for (const line of added) {
      const file = line.split(/\s+/).pop();
      const m = /^news\/([^/]+)\/index\.html$/.exec(file || "");
      if (!m) continue;
      const slug = m[1];
      const entry = idx.find((a) => String(a.path || "").replace(/^\//, "").replace(/\/$/, "") === "news/" + slug);
      if (!entry || !entry.title) continue;
      const mine = words(entry.title);
      let worst = null;
      for (const other of recent) {
        if (other === entry) continue;
        if (String(other.path || "").replace(/^\//, "").replace(/\/$/, "") === "news/" + slug) continue;
        const score = jaccard(mine, words(other.title));
        const entA = entities(entry.title), entB = entities(other.title);
        const entScore = jaccard(entA, entB);
        const sharedEnt = entA.filter((w) => new Set(entB).has(w)).length;
        // 3+ shared Latin/digit tokens is a product name, not a coincidence ("one ui 9.5", "galaxy s26 ultra");
        // 2 is too common ("iphone 17" covers a review and a price story) and is left alone.
        const sameStory = score >= 0.8 || (entScore >= 0.6 && sharedEnt >= 3);
        if (sameStory && (!worst || score > worst.score)) worst = { score: Math.max(score, entScore), title: other.title, path: other.path, why: score >= 0.8 ? "same headline" : "same product: " + entA.join(" ") };
      }
      if (!worst) continue;
      say("duplicate: " + slug + " repeats \"" + worst.title + "\" (" + worst.why + ", " + worst.score.toFixed(2) + ") - not publishing it");
      try { run("git", ["rm", "-r", "-q", "--cached", "--", "news/" + slug]); } catch (e) {}
      try { run("rm", ["-rf", "news/" + slug]); } catch (e) {}
      const at = idx.indexOf(entry);
      if (at > -1) idx.splice(at, 1);
      dropped.push({ slug, title: entry.title, duplicate_of: worst.path, duplicate_title: worst.title, score: Number(worst.score.toFixed(2)) });
    }
    if (dropped.length) {
      writeFileSync(idxPath, JSON.stringify(idx, null, 2) + "\n");
      try {
        mkdirSync("data/health", { recursive: true });
        const hp = "data/health/duplicate-articles.json";
        let hist = [];
        try { hist = JSON.parse(readFileSync(hp, "utf8")); } catch (e) { hist = []; }
        for (const d of dropped) hist.push({ at: new Date().toISOString(), ...d });
        writeFileSync(hp, JSON.stringify(hist.slice(-100), null, 2) + "\n");
      } catch (e) {}
      run("git", ["add", "-A"]);
    }
  }
} catch (e) { say("duplicate gate failed: " + String(e.message || e).slice(0, 160)); }
const staged = run("git", ["diff", "--cached", "--name-only"]).trim().split("\n").filter(Boolean);
const finalProblems = checkFiles(staged);
if (finalProblems.length) {
  say("gate rejected the commit: " + finalProblems.join("; ").slice(0, 300));
  await report({ applied: applied.length, failed: failed.length, files: 0, committed: false, error: "gate: " + finalProblems.join("; ").slice(0, 200) });
  console.log(JSON.stringify({ ok: false, applied: applied.length, failed: failed.length, error: "gate", problems: finalProblems.slice(0, 10) }));
  process.exit(1);
}
run("git", ["-c", "user.name=td-bot", "-c", "user.email=td-bot@td-arabi.com", "commit", "-q", "-m", `batch: ${files} files from ${applied.length} producer run(s) [bot]`]);
let head = run("git", ["rev-parse", "--short", "HEAD"]).trim();
// main can move between our checkout and our push. Retry after syncing - never force, never drop our commit.
let pushed = false, lastErr = "";
for (let i = 1; i <= 4 && !pushed; i++) {
  try {
    run("git", ["push", "origin", "HEAD:main"], { stdio: ["ignore", "pipe", "pipe"] });
    pushed = true;
    break;
  } catch (e) {
    lastErr = String(e.message || e).slice(0, 200) + " | stderr: " + String((e.stderr || "")).slice(0, 300).replace(/\n/g, " ");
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
// Owner via main, 21 Dec 2026: a pushed batch has to reach a built site, not just a green push. A superseded
// build is not a failure - GitHub records a cancelled "pages build and deployment" run as status "errored" in
// /pages/builds, which is what the 07:47-08:15 burst of 11 was: every one of them has a cancelled workflow run
// at the same second, and every burst ended in a successful build. So only a build of OUR commit counts, and it
// gets one automatic rebuild before the batch stops and says so.
const buildStatusFor = (sha) => {
  const j = JSON.parse(run("gh", ["api", `/repos/${REPO}/pages/builds?per_page=15`]));
  const list = Array.isArray(j) ? j : (j.builds || []);
  const mine = list.filter((b) => b && b.commit === sha);
  if (!mine.length) return null;
  const b = mine[0];
  // 21 Dec 2026: GitHub records a build that a newer push superseded as status "errored" with duration 0 and
  // no message. Counting those as failures raised a false alarm on 5c5124f2 and would have stopped a batch
  // that had nothing wrong with it. A build that never ran is not a failed build.
  if (b.status === "errored" && !(Number(b.duration) > 0)) return "superseded";
  return b.status;
};
const fullSha = run("git", ["rev-parse", "HEAD"]).trim();
let bstatus = null;
try { await sleep(15000); bstatus = buildStatusFor(fullSha); } catch (e) { say("build check failed: " + String(e.message || e).slice(0, 140)); }
if (bstatus === "errored") {
  say("pages build errored for " + head + " - asking Pages for one rebuild");
  try { run("gh", ["api", "-X", "POST", `/repos/${REPO}/pages/builds`], { stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { say("rebuild request failed: " + String(e.message || e).slice(0, 140)); }
  await sleep(50000);
  try { bstatus = buildStatusFor(fullSha); } catch (e) {}
  if (bstatus === "errored") {
    say("STOP: pages build errored twice for " + head + " - reporting and stopping");
    await report({ applied: applied.length, failed: failed.length, files, committed: true, head, error: "pages build errored twice for " + head });
    console.log(JSON.stringify({ ok: false, committed: true, head, error: "pages build errored twice" }));
    process.exit(1);
  }
  say("rebuild after the error: " + bstatus);
}
await report({ applied: applied.length, failed: failed.length, files, committed: true, head });
console.log(JSON.stringify({ ok: true, applied: applied.length, failed: failed.length, committed: true, head, files }));
