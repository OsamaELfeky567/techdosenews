// The publish path against a concurrent push, on a scratch repo (owner via main, 20 Dec 2026).
// Reproduces run 742: the build leaves generated pages dirty, another bot pushes in between, and the old
// step died with "Your local changes ... would be overwritten by merge" three times with the article lost.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "..", "scripts", "publish-commit-push.sh");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "td-push-"));
  const bare = join(root, "origin.git");
  mkdirSync(bare);
  git(bare, "init", "--bare", "-q", "-b", "main");
  const seed = join(root, "seed");
  git(root, "clone", "-q", bare, seed);
  for (const [p, body] of [["index.html", "home v1\n"], ["about.html", "about v1\n"], ["prices/index.html", "prices v1\n"]]) {
    mkdirSync(dirname(join(seed, p)), { recursive: true });
    writeFileSync(join(seed, p), body);
  }
  writeFileSync(join(seed, ".gitignore"), ".run/\n");
  git(seed, "add", "-A");
  git(seed, "-c", "user.email=a@b.c", "-c", "user.name=seed", "commit", "-q", "-m", "seed");
  git(seed, "push", "-q", "origin", "main");
  const a = join(root, "publisher");
  const b = join(root, "otherbot");
  git(root, "clone", "-q", bare, a);
  git(root, "clone", "-q", bare, b);
  for (const c of [a, b]) {
    git(c, "config", "user.email", "bot@td-arabi.com");
    git(c, "config", "user.name", "td-bot");
  }
  return { root, bare, a, b };
}

// Production has real resolvers; the scratch repo gets the same behaviour in miniature: a conflicted
// generated page is taken from the rebuild (ours), and the rebuild tools are no-ops here.
function stubTools(cwd) {
  mkdirSync(join(cwd, "tools"), { recursive: true });
  mkdirSync(join(cwd, "scripts"), { recursive: true });
  writeFileSync(join(cwd, "tools", "resolve_conflicts.mjs"), String.raw`
import { execFileSync } from "node:child_process";
const files = execFileSync("git", ["diff", "--name-only", "--diff-filter=U"], { encoding: "utf8" }).split("\n").filter(Boolean);
for (const f of files) { execFileSync("git", ["checkout", "--ours", "--", f]); execFileSync("git", ["add", "--", f]); }
console.log("resolved " + files.length);
`);
  writeFileSync(join(cwd, "tools", "renumber-articles.mjs"), "console.log('renumber');\n");
  writeFileSync(join(cwd, "scripts", "hero-assets.mjs"), "console.log('hero');\n");
  writeFileSync(join(cwd, "scripts", "build-site.mjs"), "console.log('build');\n");
  writeFileSync(join(cwd, "tools", "generate-rss.mjs"), "console.log('rss');\n");
}

const runScript = (cwd) => {
  try {
    const out = execFileSync("bash", [SCRIPT, "auto: publish article art-test [bot]"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ATTEMPTS: "4" } });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout || "") + String(e.stderr || "") };
  }
};

let checkN = 0;
const originFile = (bare, path, root) => {
  const out = join(root, "check-" + ++checkN);
  git(root, "clone", "-q", bare, out);
  return readFileSync(join(out, path), "utf8");
};

test("a concurrent push does not lose the article, and the tree the build dirtied does not block the merge", () => {
  const { root, bare, a, b } = scratch();
  stubTools(a);

  // the build in the publishing run rewrites generated pages and adds one, none of them staged by name
  writeFileSync(join(a, "index.html"), "home v2\n");
  writeFileSync(join(a, "about.html"), "about v2\n");
  writeFileSync(join(a, "prices", "vivo.html"), "vivo row\n");
  mkdirSync(join(a, "news", "art-test"), { recursive: true });
  writeFileSync(join(a, "news", "art-test", "index.html"), "article\n");

  // another bot pushes first: one file the build also rewrote (a real conflict) and one new file of its own
  writeFileSync(join(b, "about.html"), "about from other bot\n");
  writeFileSync(join(b, "data-otherbot.json"), '{"bot":1}\n');
  git(b, "add", "-A");
  git(b, "commit", "-q", "-m", "other bot");
  git(b, "push", "-q", "origin", "main");

  const r = runScript(a);
  assert.equal(r.code, 0, "the publish path must converge, not fail: " + r.out);
  assert.match(r.out, /pushed on attempt \d+ and verified on origin/);

  const log = git(root, "--git-dir", bare, "log", "--oneline", "main");
  assert.match(originFile(bare, "news/art-test/index.html", root), /article/, "the article must reach main");
  assert.match(log, /other bot/, "the other bot's commit must stay on main");
  assert.match(originFile(bare, "data-otherbot.json", root), /"bot":1/, "the other bot's own file must survive");
  // a generated page both sides wrote is taken from the rebuild, which is what the production resolver does
  assert.match(originFile(bare, "about.html", root), /about v2/);
});

test("two concurrent pushes in a row still converge on the second attempt", () => {
  const { root, bare, a, b } = scratch();
  stubTools(a);
  writeFileSync(join(a, "index.html"), "home v2\n");
  writeFileSync(join(a, "prices", "vivo.html"), "vivo row\n");

  for (const n of [1, 2]) {
    writeFileSync(join(b, `bot-${n}.txt`), `push ${n}\n`);
    git(b, "add", "-A");
    git(b, "commit", "-q", "-m", `other bot ${n}`);
    git(b, "push", "-q", "origin", "main");
  }

  const r = runScript(a);
  assert.equal(r.code, 0, r.out);
  const log = git(root, "--git-dir", bare, "log", "--oneline", "main");
  assert.match(log, /other bot 1/);
  assert.match(log, /other bot 2/);
  assert.match(originFile(bare, "prices/vivo.html", root), /vivo row/);
});

test("nothing to publish and nothing to merge is a clean no-op, not a failure", () => {
  const { a } = scratch();
  stubTools(a);
  const r = runScript(a);
  assert.equal(r.code, 0, r.out);
});
