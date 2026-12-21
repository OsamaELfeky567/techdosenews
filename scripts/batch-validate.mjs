#!/usr/bin/env node
// The gate every batch commit must pass (owner via main, 21 Dec 2026).
//
// Why: a conflicted data/articles/index.json was committed with git conflict markers in it, so the file
// stopped being valid JSON and any build could have rebuilt the site from zero articles. Nothing commits
// until these three checks pass on the files a patch brings.
import { existsSync, readFileSync } from "node:fs";

const TEXT = /\.(html|json|mjs|cjs|js|md|txt|xml|css|yml|yaml|sh|svg|rss)$/i;

export function checkFile(f) {
  const out = [];
  if (!existsSync(f)) return out;
  const isText = TEXT.test(f);
  let text = null;
  if (isText) {
    try { text = readFileSync(f, "utf8"); } catch (e) { return out; }
  }
  // 1. no conflict markers, in any text file a patch touches
  if (text !== null && /^<<<<<<< |^>>>>>>> |^=======\s*$/m.test(text)) out.push(f + ": conflict markers");
  // 2. every data/**.json must parse
  if (/^data\/.*\.json$/i.test(f) || /(^|\/)index\.json$/i.test(f)) {
    try { JSON.parse(text === null ? readFileSync(f, "utf8") : text); } catch (e) { out.push(f + ": invalid JSON (" + String(e.message).slice(0, 80) + ")"); }
  }
  // 3. every news/**.html must be a complete document
  if (/^news\/.*\.html$/i.test(f) && text !== null && !/<\/html>/i.test(text)) out.push(f + ": no </html>");
  return out;
}

export function checkFiles(files) {
  const problems = [];
  for (const f of files) problems.push(...checkFile(f));
  return problems;
}

// Which paths does this patch write? The b/ side of every diff header, ignoring deletions.
export function patchPaths(patchText) {
  const paths = [];
  const re = /^diff --git a\/(.+?) b\/(.+)$/gm;
  let m;
  while ((m = re.exec(patchText))) paths.push(m[2].trim());
  return [...new Set(paths)];
}

if (process.argv[1] && process.argv[1].endsWith("batch-validate.mjs")) {
  const files = process.argv.slice(2);
  const problems = checkFiles(files);
  if (problems.length) { console.error(JSON.stringify({ ok: false, problems })); process.exit(1); }
  console.log(JSON.stringify({ ok: true, files: files.length }));
}
