// Guard tests for the Instagram carousel. Nothing is published: fetch is stubbed and every
// call is counted, so the assertions are about what the worker WOULD do.
// Guard tests for the Instagram carousel: no network, no publishing, every call counted.
// Run with: node tools/test-carousel-guard.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// The worker files are ES modules inside a repo with no "type": "module", so copy them to a
// temp dir as .mjs and import those. Same source bytes, only the extension and import paths differ.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "carousel-guard-"));
for (const f of ["worker/worker.js", "worker/fbstory.js", "worker/carousel-logic.js"]) {
  const text = fs.readFileSync(path.join(process.cwd(), f), "utf8")
    .replace(/\.\/fbstory\.js/g, "./fbstory.mjs")
    .replace(/\.\/carousel-logic\.js/g, "./carousel-logic.mjs");
  fs.writeFileSync(path.join(tmp, path.basename(f, ".js") + ".mjs"), text);
}
const worker = (await import(pathToFileURL(path.join(tmp, "worker.mjs")).href)).default;
const { carouselGate, carouselTodayFrom, resolvePublish, cairoDayWindow } = await import(pathToFileURL(path.join(tmp, "carousel-logic.mjs")).href);

// The worker waits 2.5s between status polls and 20s between account re-reads; the test
// keeps the logic and drops the wall clock.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, extra !== undefined ? JSON.stringify(extra) : ""); } };

const DATE = "2026-12-14";
const SITE = "https://td-arabi.com";
const media = (id, ts, type = "CAROUSEL_ALBUM", caption = "other") => ({ id, timestamp: ts, media_type: type, permalink: "https://www.instagram.com/p/" + id + "/", caption });

function makeEnv({ kvBroken = false, kvStore = {} } = {}) {
  return {
    SITE, IG_PAGE_TOKEN: "tok", IG_USER_ID: "iguser",
    SUBS: {
      get: async (k) => (k in kvStore ? kvStore[k] : null),
      put: async (k, v) => { if (kvBroken) throw new Error("KV PUT failed: daily write limit"); kvStore[k] = v; },
    },
  };
}

function makeFetch({ list = [], publishReturns = { id: "pub1" }, listAfterPublish = null, log }) {
  return async (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || "GET").toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (u.startsWith(SITE + "/carousel/")) {
      return { ok: true, status: 200, json: async () => ({ slides: ["s1.jpg", "s2.jpg", "s3.jpg", "s4.jpg", "s5.jpg", "s6.jpg"], caption: "كابشن اليوم", stories: [] }) };
    }
    if (u.includes("/media_publish")) { log.publishCalls++; return { ok: true, json: async () => publishReturns }; }
    if (method === "POST" && /\/media$/.test(u.split("?")[0])) {
      if (body.media_type === "CAROUSEL") return { ok: true, json: async () => ({ id: "car1" }) };
      log.childCalls++;
      return { ok: true, json: async () => ({ id: "kid" + log.childCalls }) };
    }
    if (method === "GET" && /\/media\?/.test(u)) {
      log.listCalls++;
      const nowList = log.publishCalls > 0 && listAfterPublish ? listAfterPublish : list;
      return { ok: true, json: async () => ({ data: nowList }) };
    }
    if (/fields=status_code/.test(u)) return { ok: true, json: async () => ({ status_code: "FINISHED" }) };
    if (/fields=permalink/.test(u)) return { ok: true, json: async () => ({ permalink: "https://www.instagram.com/p/landed/" }) };
    return { ok: true, json: async () => ({}) };
  };
}

async function run(label, { envOpts, fetchOpts, probe = false }) {
  const log = { publishCalls: 0, childCalls: 0, listCalls: 0 };
  const env = makeEnv(envOpts);
  globalThis.fetch = makeFetch({ ...fetchOpts, log });
  const req = new Request("https://td-bot.td-arabi.workers.dev/igcarousel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: DATE, ...(probe ? { probe: true } : {}) }),
  });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const body = await res.json();
  return { body, log, status: res.status, env };
}

// ---- pure logic ---------------------------------------------------------------------------
{
  const w = cairoDayWindow("2026-12-13");
  ok("cairo window 13 Dec starts 22:00Z on 12 Dec", new Date(w.start).toISOString() === "2026-12-12T22:00:00.000Z", new Date(w.start).toISOString());
  const list = [media("A", "2026-12-13T18:46:18+00:00"), media("B", "2026-12-13T19:58:16+00:00"), media("C", "2026-12-12T20:45:03+00:00")];
  ok("both 13 Dec carousels are inside the 13 Dec Cairo day", carouselTodayFrom(list, "2026-12-13").id === "A");
  ok("nothing on the account for 14 Dec", carouselTodayFrom(list, "2026-12-14") === null);
  ok("a reel today does not count as a carousel", carouselTodayFrom([media("R", "2026-12-14T01:00:00Z", "VIDEO")], "2026-12-14") === null);

  ok("kv guard present -> skip", carouselGate({ kvGuardId: "X", kvOk: true, accountOk: true }).action === "skip");
  ok("kv broken but a carousel is on the account today -> skip", carouselGate({ kvGuardId: null, kvOk: false, accountOk: true, todayCarousel: { id: "A" } }).action === "skip");
  ok("kv broken and account unreadable -> hold", carouselGate({ kvGuardId: null, kvOk: false, accountOk: false }).action === "hold");
  ok("kv broken, account readable and empty -> post", carouselGate({ kvGuardId: null, kvOk: false, accountOk: true, todayCarousel: null }).action === "post");

  const landed = resolvePublish({ publishedId: "pub1", publishedPermalink: "p", landed: null, recordSaved: false });
  ok("published + record failed is still ok, with record_error", landed.ok === true && landed.status === "published" && /record write failed/.test(landed.record_error));
  const rec = resolvePublish({ publishedId: "", landed: { id: "L", permalink: "pl" }, recordSaved: true });
  ok("ambiguous reply but the account shows the post -> published, recovered", rec.ok === true && rec.recovered === true && rec.media_id === "L");
  const unv = resolvePublish({ publishedId: "", landed: null, recordSaved: false });
  ok("ambiguous reply and nothing on the account -> unverified, no retry", unv.ok === false && unv.needs_verification === true && unv.retry === false);
}

// ---- worker behaviour ---------------------------------------------------------------------
{
  // 1) The 13 Dec case: the record write is dead and a carousel is already on the account.
  const r = await run("dup", { envOpts: { kvBroken: true }, fetchOpts: { list: [media("A", "2026-12-14T01:00:00+00:00")] } });
  ok("13 Dec repeat: no publish at all when a carousel is already on the account today", r.log.publishCalls === 0 && r.log.childCalls === 0, r.log);
  ok("13 Dec repeat: reported as skipped with the account guard", r.body.ok === true && /already on the account/.test(r.body.skipped || ""), r.body);
}
{
  // 2) KV dead, account empty -> post once, publish succeeds, record write fails -> ok, no retry.
  const r = await run("kvdown", { envOpts: { kvBroken: true }, fetchOpts: { list: [] } });
  ok("kv down: exactly one publish call", r.log.publishCalls === 1, r.log);
  ok("kv down: publish still reported as ok with record_error", r.body.ok === true && !!r.body.record_error, r.body);
  ok("kv down: record_error says the post landed", /record write failed/.test(r.body.record_error || ""), r.body);
}
{
  // 3) Ambiguous publish reply, account never shows it -> unverified, no second publish.
  const r = await run("ambiguous", { envOpts: {}, fetchOpts: { list: [], publishReturns: {} } });
  ok("ambiguous: exactly one publish attempt (no automatic retry)", r.log.publishCalls === 1, r.log);
  ok("ambiguous: not reported as success", r.body.ok === false && r.body.needs_verification === true && r.body.retry === false, r.body);
  ok("ambiguous: exactly one account read after the publish (no polling loop)", r.log.listCalls === 2, r.log);
}
{
  // 4) Ambiguous reply, account shows the post -> published, recovered, single attempt.
  const r = await run("recovered", { envOpts: {}, fetchOpts: { list: [], publishReturns: {}, listAfterPublish: [media("L", new Date().toISOString(), "CAROUSEL_ALBUM", "كابشن اليوم")] } });
  ok("recovered: one publish attempt", r.log.publishCalls === 1, r.log);
  ok("recovered: reported published with recovered flag", r.body.ok === true && r.body.recovered === true, r.body);
}
{
  // 5) Normal path still works: kv healthy, nothing on the account -> publishes and records.
  const r = await run("normal", { envOpts: {}, fetchOpts: { list: [] } });
  ok("normal: publishes once", r.log.publishCalls === 1 && r.body.ok === true, r.body);
  ok("normal: the date guard is written", r.env.SUBS && (await r.env.SUBS.get("igcar:" + DATE)) === "pub1", await r.env.SUBS.get("igcar:" + DATE));
}
{
  // 6) Probe is read-only: it reports the decision and creates nothing.
  const env = makeEnv({ kvBroken: true });
  env.PUSH_TEST_TOKEN = "probetok";
  const log = { publishCalls: 0, childCalls: 0, listCalls: 0 };
  globalThis.fetch = makeFetch({ list: [media("A", "2026-12-14T01:00:00+00:00")], log });
  const req = new Request("https://td-bot.td-arabi.workers.dev/igcarousel", { method: "POST", headers: { "content-type": "application/json", "x-probe-token": "probetok" }, body: JSON.stringify({ date: DATE, probe: true }) });
  const body = await (await worker.fetch(req, env, { waitUntil() {} })).json();
  ok("probe: no publish, no containers", log.publishCalls === 0 && log.childCalls === 0, log);
  ok("probe: returns the decision", body.probe === true && body.decision && body.decision.action === "skip", body);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
