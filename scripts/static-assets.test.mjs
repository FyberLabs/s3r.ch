import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

test("asset validation refuses missing files, API trees and runtime handlers", t => {
  const dir = mkdtempSync(join(tmpdir(), "static-output-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const dist = join(dir, "dist");
  mkdirSync(dist);
  const check = () => spawnSync(process.execPath, [resolve("scripts/check-assets.mjs")], {cwd:dir});
  const key = "fd36ace81eec6d6a1a6a16da6515961e";
  const seo = (canonical, extra = "") =>
    `<title>fixture</title><meta name="description" content="d">` +
    `<meta property="og:title" content="t"><meta property="og:description" content="d">` +
    `<meta property="og:url" content="${canonical}"><meta property="og:image" content="https://s3r.ch/brand/og.png">` +
    `<meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="${canonical}">` +
    extra +
    `<div id="root"><h1>fixture</h1></div>`;
  const sitemap =
    "<urlset>" +
    "<url><loc>https://s3r.ch</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/features</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/features/security</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/feed</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/privacy</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/terms</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/open-source</loc><lastmod>2027-01-01</lastmod></url>" +
    "<url><loc>https://s3r.ch/open-source/sociacl</loc><lastmod>2027-01-01</lastmod></url>" +
    "</urlset>";
  const contents = {
    "index.html": seo("https://s3r.ch", '<script type="application/ld+json">{"@type":"Organization","name":"Fyber Labs TN LLC"}</script><script type="application/ld+json">{"@type":"WebSite"}</script>'),
    "squad-operations.js": "fixture",
    "_redirects": "fixture",
    "_headers": "fixture",
    "version.json": "fixture",
    "robots.txt": "User-agent: *\nAllow: /\n\nSitemap: https://s3r.ch/sitemap.xml\n",
    "sitemap.xml": sitemap,
    [`${key}.txt`]: key,
    "features/index.html": seo("https://s3r.ch/features"),
    "features/security/index.html": seo("https://s3r.ch/features/security"),
    "feed/index.html": seo("https://s3r.ch/feed"),
    "privacy/index.html": seo("https://s3r.ch/privacy"),
    "terms/index.html": seo("https://s3r.ch/terms"),
    "open-source/index.html":
      seo("https://s3r.ch/open-source").replace("<h1>fixture</h1>", "<h1>Open source</h1>") +
      "<p>SociACL is the open possession</p>",
    "open-source/sociacl/index.html":
      seo("https://s3r.ch/open-source/sociacl", '<script type="application/ld+json">{}</script>Grants come from relationships'),
  };
  for (const file of Object.keys(contents)) {
    assert.equal(check().status, 1);
    const target = join(dist, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents[file]);
  }
  assert.equal(check().status, 0);
  for (const entry of ["api", "nested/api", "node_modules", ".next", "_worker.js"]) {
    const target = join(dist, entry);
    mkdirSync(target, {recursive:true});
    assert.equal(check().status, 1);
    rmSync(target, {recursive:true});
  }
});

test("static packaging validates output before upload and never publishes an image", () => {
  const workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
  assert.match(workflow, /npm run build[\s\S]*upload-artifact@[0-9a-f]{40}/);
  assert.match(workflow, /if-no-files-found: error/);
  assert.doesNotMatch(workflow, /docker|publish-immutable-sha|advance-registry/);
});

test("TEST waits for the feed page after the target revision appears, within a fixed deadline", () => {
  const sha = "a".repeat(40);
  const fixture = `
    import timers from "node:timers/promises";
    import { syncBuiltinESMExports } from "node:module";
    let now = 0;
    Date.now = () => now;
    timers.setTimeout = async (ms) => { now += ms; };
    syncBuiltinESMExports();
    globalThis.fetch = async (url) => {
      if (now > 600000) throw Error("unbounded verification");
      if (now >= Number(process.env.UNAVAILABLE_AT)) return new Response(null, { status: 503 });
      const visible = now >= Number(process.env.TARGET_AT) && now < Number(process.env.TARGET_UNTIL);
      const revision = visible ? "${sha}" : "b".repeat(40);
      if (url.endsWith("/version.json")) return Response.json({ revision });
      if (!url.endsWith("/feed")) throw Error("unexpected web probe");
      const type = now >= Number(process.env.READY_AT) ? "text/html" : "text/plain";
      return new Response("feed", { headers: { "content-type": type } });
    };
    let gunConnections = 0;
    globalThis.WebSocket = class extends EventTarget {
      static CLOSED = 3;
      readyState = 0;
      constructor(url) {
        super();
        if (url !== "wss://test.s3r.ch/gun") throw Error("unexpected Gun route");
        gunConnections++;
        queueMicrotask(() => {
          if (gunConnections > fixtureGunConnectionLimit) {
            this.dispatchEvent(new Event("error"));
            return;
          }
          this.readyState = 1;
          this.dispatchEvent(new Event("open"));
        });
      }
      close() {
        this.readyState = 3;
        this.dispatchEvent(Object.assign(new Event("close"), { wasClean: true }));
      }
    };
    process.on("exit", () => console.log("elapsed", now, "gun connections", gunConnections));
  `;
  function verify(origin, readyAt, { targetAt = 240000, targetUntil = Infinity, unavailableAt = Infinity, gunConnectionLimit = Infinity, priorRevision } = {}) {
    return spawnSync(process.execPath, [
      "--import", "data:text/javascript," + encodeURIComponent(`const fixtureGunConnectionLimit = ${gunConnectionLimit};` + fixture),
      "scripts/verify-deployed-release.mjs", origin, sha, ...(priorRevision ? [priorRevision] : []),
    ], { encoding: "utf8", timeout: 5000, env: { ...process.env, READY_AT: String(readyAt), TARGET_AT: String(targetAt),
      TARGET_UNTIL: String(targetUntil), UNAVAILABLE_AT: String(unavailableAt) } });
  }
  const cold = verify("https://test.s3r.ch", 360000);
  assert.equal(cold.status, 0, cold.stderr);
  assert.match(cold.stdout, /gun connections 2/);
  const noReconnect = verify("https://test.s3r.ch", 0, { targetAt: 0, gunConnectionLimit: 1 });
  assert.equal(noReconnect.status, 1, noReconnect.stderr);
  const unavailable = verify("https://test.s3r.ch", Infinity);
  assert.equal(unavailable.status, 1, unavailable.stderr);
  assert.match(unavailable.stderr, /"available":false/);
  assert.match(unavailable.stdout, /elapsed 540000/);
  const prod = verify("https://s3r.ch", 360000);
  assert.equal(prod.status, 1, prod.stderr);
  assert.match(prod.stdout, /elapsed 300000/);

  const staleTest = verify("https://test.s3r.ch", 0, { targetAt: Infinity });
  assert.equal(staleTest.status, 3, staleTest.stderr);
  assert.match(staleTest.stderr, /"available":true/);
  const unreadyTest = verify("https://test.s3r.ch", Infinity, { targetAt: Infinity });
  assert.equal(unreadyTest.status, 1, unreadyTest.stderr);
  const staleProd = verify("https://s3r.ch", 0, { targetAt: Infinity });
  assert.equal(staleProd.status, 1, staleProd.stderr);

  const interrupted = verify("https://test.s3r.ch", 0, { targetAt: Infinity, unavailableAt: 297000 });
  assert.equal(interrupted.status, 3, interrupted.stderr);
  assert.match(interrupted.stderr, /candidateObserved=false/);
  const disappeared = verify("https://test.s3r.ch", 360000, { targetUntil: 270000 });
  assert.equal(disappeared.status, 1, disappeared.stderr);
  assert.match(disappeared.stderr, /candidateObserved=true/);

  const knownPrior = verify("https://test.s3r.ch", Infinity, { targetAt: Infinity, priorRevision: "b".repeat(40) });
  assert.equal(knownPrior.status, 3, knownPrior.stderr);
  const differentPrior = verify("https://test.s3r.ch", 0, { targetAt: Infinity, priorRevision: "c".repeat(40) });
  assert.equal(differentPrior.status, 1, differentPrior.stderr);
  const targetUnready = verify("https://test.s3r.ch", Infinity, { priorRevision: "b".repeat(40) });
  assert.equal(targetUnready.status, 1, targetUnready.stderr);
});
