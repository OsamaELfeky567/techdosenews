#!/usr/bin/env node
// data/articles/index.json is the list every page, sitemap and feed is built from, and it kept losing
// entries: a stale producer patch replaces the whole file, so an article that landed a minute earlier
// vanishes from the index and its page drops out of the site. Owner via main, 21 Dec 2026.
//
// Rules this enforces, in order:
//   1. An entry that was in the index at HEAD is never dropped unless its page is really gone; a real drop is
//      written to data/health/removed-articles.json with the reason.
//   2. Every page under news/ has an entry: if it is missing, it is rebuilt from the page itself (title,
//      date, category, excerpt, slug).
//   3. The index stays sorted newest first.
// Read-only check with --check (exit 1 on any difference); --fix rewrites the files.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const IDX = "data/articles/index.json";
const ARC = "data/articles/archive.json";
const REMOVED = "data/health/removed-articles.json";
const DUPES = "data/health/duplicate-pages.json";
const FIX = process.argv.includes("--fix");

const readJson = (p, fallback) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch (e) { return fallback; } };
const slugOf = (p) => String(p || "").replace(/^\/?news\//, "").replace(/\/.*$/, "");
const keyOf = (a) => a.id || slugOf(a.path) || a.path;

function headIndex() {
  try { return JSON.parse(execFileSync("git", ["show", "HEAD:" + IDX], { encoding: "utf8" })); } catch (e) { return []; }
}

function pageMeta(slug) {
  const f = "news/" + slug + "/index.html";
  if (!existsSync(f)) return null;
  const html = readFileSync(f, "utf8");
  const pick = (re) => { const m = html.match(re); return m ? m[1].trim() : ""; };
  const title = pick(/<meta property="og:title" content="([^"]+)"/) || pick(/<title>([^<]+)<\/title>/);
  const date = pick(/"datePublished"\s*:\s*"([^"]+)"/) || pick(/<meta property="article:published_time" content="([^"]+)"/);
  const cat = pick(/<meta property="article:section" content="([^"]+)"/);
  const excerpt = pick(/<meta name="description" content="([^"]+)"/);
  const image = pick(/<meta property="og:image" content="([^"]+)"/);
  const canonical = pick(/<link rel="canonical" href="https:\/\/td-arabi\.com\/news\/([^\/"]+)/);
  if (!title) return null;
  return { id: "art-" + slug, path: "/news/" + slug + "/", title, date: date || "", category: cat || "", excerpt, image, canonical, rebuilt_from_page: true };
}

const index = readJson(IDX, []);
const archive = readJson(ARC, []);
const before = headIndex();
const pages = existsSync("news") ? readdirSync("news", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
const pageSet = new Set(pages);

// 21 Dec 2026 (owner via main): a removed article kept coming back into the archive. Step 2 rebuilds an
// entry from any page file on disk, so as long as the page was still there the row returned even though the
// article had been removed. data/health/removed-articles.json is the ban list: an id, path, slug, merged
// alternate or removed file named there is never written into the index again. Nothing else changes here.
const removedLog = readJson(REMOVED, []);
const blockedIds = new Set();
const blockedSlugs = new Set();
for (const r of (Array.isArray(removedLog) ? removedLog : [])) {
  if (!r) continue;
  if (r.id) blockedIds.add(String(r.id));
  if (r.slug) blockedSlugs.add(String(r.slug));
  for (const v of [r.path, r.source_url, r.alternate]) {
    if (!v) continue;
    const clean = String(v).replace(/^https?:\/\/[^/]+/, "");
    blockedSlugs.add(slugOf(clean));
  }
  for (const f of (Array.isArray(r.files_removed) ? r.files_removed : [])) blockedSlugs.add(slugOf(f));
}
const isBlocked = (slug, id) => blockedSlugs.has(slug) || (id && blockedIds.has(String(id)));

const inIndex = new Set(index.map(keyOf));
const indexSlugs = new Set(index.map((a) => slugOf(a.path)));
const archiveSlugs = new Set((Array.isArray(archive) ? archive : []).map((a) => slugOf(a.path)));
const problems = [];
const removed = [];
const dupes = [];
let next = index.slice();

// 1. an entry at HEAD must not vanish while its page is still there
for (const a of before) {
  const k = keyOf(a);
  if (inIndex.has(k)) continue;
  const slug = slugOf(a.path);
  if (isBlocked(slug, k)) { problems.push("kept out (removed article): " + (a.path || k)); continue; }
  // The page is rebuilt from this entry by build-site, so a missing page is a reason to restore, not to drop:
  // a run whose page never got pushed used to disappear here without a trace (owner via main, 21 Dec 2026).
  problems.push("restored to the index" + (pageSet.has(slug) ? "" : " and rebuilt its page") + ": " + (a.path || k));
  next.push(a);
  inIndex.add(k);
  indexSlugs.add(slug);
}

// 2. every page on disk has an entry somewhere
for (const slug of pages) {
  if (slug === "page") continue;
  if (indexSlugs.has(slug) || archiveSlugs.has(slug)) continue;
  if (isBlocked(slug, "art-" + slug)) continue;
  const meta = pageMeta(slug);
  if (!meta) continue;
  // A leftover page whose canonical points at another slug is a duplicate of that article, not a lost one:
  // it stays out of the index and is recorded instead.
  const canon = meta.canonical || "";
  if (canon && canon !== slug) { dupes.push({ slug, path: meta.path, canonical: canon, at: new Date().toISOString(), reason: "page canonical points at another article" }); continue; }
  problems.push("added from page: " + meta.path);
  next.push(meta);
  inIndex.add(meta.id);
  indexSlugs.add(slug);
}

// 3. entries whose page is gone come out, with the reason recorded
next = next.filter((a) => {
  const slug = slugOf(a.path);
  if (!slug || pageSet.has(slug) || a.rebuilt_from_page) return true;
  removed.push({ id: a.id || keyOf(a), path: a.path || "", date: a.date || "", at: new Date().toISOString(), reason: "no page under news/ for this entry" });
  problems.push("dropped (no page): " + (a.path || keyOf(a)));
  return false;
});

next.sort((x, y) => String(y.date || "").localeCompare(String(x.date || "")));

if (!problems.length) { console.log(JSON.stringify({ ok: true, entries: next.length, changes: 0 })); process.exit(0); }
console.log(JSON.stringify({ ok: !FIX, entries: next.length, changes: problems.length, problems: problems.slice(0, 20) }));
if (!FIX) process.exit(1);

writeFileSync(IDX, JSON.stringify(next, null, 1) + "\n");
if (dupes.length) {
  const prev = readJson(DUPES, []);
  writeFileSync(DUPES, JSON.stringify((Array.isArray(prev) ? prev : []).concat(dupes).slice(-300), null, 1) + "\n");
}
if (removed.length) {
  const prev = readJson(REMOVED, []);
  const all = (Array.isArray(prev) ? prev : []).concat(removed);
  try { mkdirSync("data/health", { recursive: true }); } catch (e) {}
  writeFileSync(REMOVED, JSON.stringify(all.slice(-200), null, 1) + "\n");
}
console.log(JSON.stringify({ ok: true, entries: next.length, changes: problems.length, removed: removed.length }));
