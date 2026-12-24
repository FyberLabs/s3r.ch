import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { TRUSTED_RELEASE_FILES } from "./require-release-gates.mjs";

const image = "ghcr.io/fyberlabs/s3r.ch", digest = `sha256:${"ab".repeat(32)}`;
function run(mode = "ok", override = {}) {
  const dir = mkdtempSync(join(tmpdir(), "published-image-")), log = join(dir, "calls.jsonl");
  const executable = (name, source) => writeFileSync(join(dir, name), `#!${process.execPath}\n${source}`, { mode: 0o755 });
  executable("docker", `
    const fs = require("node:fs"), args = process.argv.slice(2), mode = process.env.TEST_MODE;
    fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(args)+"\\n");
    if (args[0] === "--config") {
      if (fs.readdirSync(args[1]).length !== 0) process.exit(8);
      process.exit(mode === "pull-fails" ? 1 : 0);
    }
    if (args[0] === "image") {
      if (args.includes("{{.Config.User}}")) console.log("nextjs");
      else if (args.some(arg => arg.includes("org.opencontainers.image.revision"))) console.log("a".repeat(40));
      else process.exit(1);
    }
    if (args[0] === "run" && args.includes("id")) console.log("1001");
    if (args[0] === "run" && args.includes("node") && mode === "package-missing") process.exit(1);
    if (args[0] === "run" && args.includes("-d")) console.log("container-id");
    if (args[0] === "inspect") console.log(mode === "boot-fails" ? "false" : "true");
  `);
  executable("curl", `
    const path = new URL(process.argv.at(-1)).pathname;
    if (path === "/api/health") console.log(JSON.stringify({status:"ok",dependencies:{spanopticon:{status:"not-configured"},gun:{status:"external"}}}));
    else if (path === "/api/version") console.log(JSON.stringify({revision:(process.env.TEST_MODE === "wrong-revision" ? "b" : "a").repeat(40)}));
    else process.exit(1);
  `);
  executable("node", `
    const fs = require("node:fs"), args = process.argv.slice(2);
    if (args[0]?.endsWith("check-legal-routes.mjs")) {
      fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(["legal-routes",args[1]])+"\\n");
      process.exit(process.env.TEST_MODE === "legal-fails" ? 1 : 0);
    }
    const result = require("node:child_process").spawnSync(${JSON.stringify(process.execPath)},args,{stdio:"inherit"});
    process.exit(result.status ?? 1);
  `);
  executable("sleep", "");
  try {
    const result = spawnSync("bash", [resolve("scripts/require-anonymous-pull.sh")], {
      encoding: "utf8", timeout: 15000,
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "FyberLabs/s3r.ch",
        IMAGE: image, VERSION: "0.1.0", DIGEST: digest, TEST_MODE: mode, TEST_LOG: log, ...override },
    });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
    for (const args of calls.filter(args => args[0] === "--config")) assert.equal(existsSync(args[1]), false, "temporary credentials removed");
    return { ...result, calls };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("pulls and boots the immutable published digest, never the local rebuild or mutable version tag", () => {
  const r = run(); assert.equal(r.status, 0, r.stderr);
  const pulls = r.calls.filter(args => args[0] === "--config");
  assert.equal(pulls.length, 1); assert.deepEqual(pulls[0].slice(2), ["pull", `${image}@${digest}`]);
  assert.deepEqual(r.calls.filter(args => args[0] === "legal-routes"), [["legal-routes","http://127.0.0.1:3921"]]);
  const runs = r.calls.filter(args => args[0] === "run");
  assert.ok(runs.some(args => args.includes("-d")), "actually boots the published image");
  assert.ok(runs.some(args => args.some(a => a.includes("require.resolve('viem')"))));
  assert.ok(runs.every(args => args.includes(`${image}@${digest}`)));
  assert.ok(!r.calls.flat().includes("s3rch:release"));
  assert.ok(!r.calls.flat().includes(`${image}:0.1.0`));
});
for (const mode of ["pull-fails", "package-missing", "boot-fails", "wrong-revision", "legal-fails"]) test(`published artifact gate fails closed when ${mode}`, () => {
  const r = run(mode); assert.notEqual(r.status, 0);
  if (mode === "pull-fails") {
    assert.equal(r.calls.filter(args => args[0] === "--config").length, 5);
    assert.equal(r.calls.filter(args => args[0] === "run").length, 0);
  }
});
for (const value of ["", "sha256:bad", `sha256:${"ab".repeat(32)};echo injected`]) test(`rejects invalid digest ${JSON.stringify(value)}`, () => {
  const r = run("ok", { DIGEST: value }); assert.notEqual(r.status, 0); assert.equal(r.calls.length, 0);
});
test("image smoke reports independently of TEST deploy; merge publication has no release-record job", () => {
  const testWorkflow = readFileSync(".github/workflows/deploy.yml", "utf8");
  const job = name => testWorkflow.split(new RegExp('^  ' + name + ':\\r?$', 'm'))[1]?.split(/^  [\w-]+:/m)[0];
  assert.match(job('smoke'), /needs: build-image/);
  assert.doesNotMatch(job('smoke'), /publish-acr/);
  assert.match(job('smoke'), /scripts\/smoke-image.sh/);
  assert.match(job('deploy'), /needs: build-image/);
  assert.doesNotMatch(job('deploy'), /publish-acr/);
  assert.doesNotMatch(job('deploy'), /needs:.*smoke/);
  assert.match(job('advance-latest'), /environment: test/);
  assert.match(job('advance-latest'), /vars\.S3RCH_TEST_DEPLOY_CLIENT_ID/);
  assert.doesNotMatch(job('advance-latest'), /S3RCH_RELEASE_CLIENT_ID/);
  assert.doesNotMatch(testWorkflow, /^  version:/m);
  assert.doesNotMatch(testWorkflow, /:test|:prod/);
  assert.match(testWorkflow, /resolve-immutable-sha-build\.mjs/);
  assert.match(testWorkflow, /publish-immutable-sha\.mjs/);
  assert.match(testWorkflow, /steps\.immutable\.outputs\.skip_build != 'true'/);
  assert.match(testWorkflow, /advance-registry-latest\.mjs/);
  assert.match(testWorkflow, /tags:\s*\["v\*"\]/);
  const build = job('build-image');
  assert.match(build, /github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(build, /id: final[\s\S]*shell: bash[\s\S]*\[\[ "\$digest" =~ \^sha256:\[0-9a-f\]\{64\}\$ \]\]/);
  assert.match(build, /Authenticate to the existing ACR for version tags/);
  assert.match(build, /vars\.S3RCH_TEST_DEPLOY_CLIENT_ID/);
  assert.match(job('advance-latest'), /group: s3rch-advance-latest/);
  assert.equal(job('publish'), undefined);
  assert.ok(TRUSTED_RELEASE_FILES.includes("scripts/container-registry.mjs"));
});

test("TEST waits for storage after the target revision appears, within a fixed deadline", () => {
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
      const writable = now >= Number(process.env.READY_AT);
      const body = url.endsWith("/api/version") ? { revision } : {
        status: "ok", dependencies: { identity: { status: writable ? "ok" : "checking", writable }, gun: { status: "ok" } }
      };
      return Response.json(body);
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
  assert.match(unavailable.stderr, /"writable":false/);
  assert.match(unavailable.stdout, /elapsed 540000/);
  const prod = verify("https://s3r.ch", 360000);
  assert.equal(prod.status, 1, prod.stderr);
  assert.match(prod.stdout, /elapsed 300000/);

  const staleTest = verify("https://test.s3r.ch", 0, { targetAt: Infinity });
  assert.equal(staleTest.status, 3, staleTest.stderr);
  assert.match(staleTest.stderr, /"writable":true/);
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
