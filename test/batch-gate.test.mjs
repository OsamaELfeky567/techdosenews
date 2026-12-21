// The batch gate (owner via main, 21 Dec 2026): nothing commits while a data json is invalid, a file
// carries git conflict markers, or a news page is not a complete document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkFiles, patchPaths } from "../scripts/batch-validate.mjs";

const git = (dir, args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });

function repoWith(files) {
  const dir = mkdtempSync(join(tmpdir(), "td-gate-"));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "t@t"]);
  git(dir, ["config", "user.name", "t"]);
  mkdirSync(join(dir, "data/articles"), { recursive: true });
  mkdirSync(join(dir, "news/x"), { recursive: true });
  writeFileSync(join(dir, "data/articles/index.json"), "[]\n");
  writeFileSync(join(dir, "news/x/index.html"), "<html></html>\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
  git(dir, ["add", "-A"]);
  process.chdir(dir);   // the gate reads the paths it is given, relative to the checkout it runs in
  return dir;
}

test("a patch that commits conflict markers into index.json is rejected", () => {
  const dir = repoWith({
    "data/articles/index.json": '[\n<<<<<<< HEAD\n{"id":"a"}\n=======\n{"id":"b"}\n>>>>>>> patch\n]\n',
  });
  const patch = git(dir, ["diff", "--cached", "--binary"]);
  const problems = checkFiles(patchPaths(patch));
  assert.ok(problems.some((p) => p.includes("conflict markers")), JSON.stringify(problems));
  assert.ok(problems.some((p) => p.includes("invalid JSON")), JSON.stringify(problems));
});

test("a data json that does not parse is rejected even without markers", () => {
  const dir = repoWith({ "data/articles/index.json": '[{"id":"a"},]\n' });
  const problems = checkFiles(patchPaths(git(dir, ["diff", "--cached", "--binary"])));
  assert.ok(problems.some((p) => p.includes("invalid JSON")), JSON.stringify(problems));
});

test("a news page without </html> is rejected", () => {
  const dir = repoWith({ "news/x/index.html": "<html><body>cut" });
  const problems = checkFiles(patchPaths(git(dir, ["diff", "--cached", "--binary"])));
  assert.ok(problems.some((p) => p.includes("no </html>")), JSON.stringify(problems));
});

test("a clean patch passes", () => {
  const dir = repoWith({
    "data/articles/index.json": '[{"id":"a"}]\n',
    "news/x/index.html": "<html><body>ok</body></html>\n",
  });
  const patch = git(dir, ["diff", "--cached", "--binary"]);
  const paths = patchPaths(patch);
  const problems = checkFiles(paths);
  assert.deepEqual(problems, []);
  assert.ok(readFileSync(join(dir, paths[0]), "utf8").length > 0);
});
