// Browser grant delivery and direct Kubo RPC in a disposable offline repository. CI only.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { Readable, Transform } from "node:stream";
import { createServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createMediaWrapService } from "../lib/media-wrap-service.ts";

if (process.env.GITHUB_ACTIONS !== "true" || !process.env.FIXTURE_KUBO) {
  throw Error("CI and a fixture Kubo executable are required");
}
const dir = await mkdtemp(join(tmpdir(), "s3rch-real-kubo-"));
const repo = join(dir, "repo");
const ipfsEnv = { PATH: process.env.PATH, IPFS_PATH: repo };
const kubo = process.env.FIXTURE_KUBO;
const runKubo = (args) => execFileSync(kubo, args, { env: ipfsEnv, stdio: "pipe", timeout: 10_000 });
let app, provider, daemon, exiting, rpcPort, browser;
const appRequests = [], transfers = [], unexpected = [];
const binding = { tenant: "afee9b29-1706-5590-bbbf-e58df8945ac0",
  object: "media_p_aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f_11111111111111111111111111111111" };
const grantContext = { object: binding.object, epoch: 1, revisionId: "ab".repeat(32) };
const viewerPub = "CNmZBXuj0tlpJgBFxVuX8IkCWVmm9DTWUdIH0Z-5bp5P4Ohuvg5k-FuWqcdSld9h.joDx-lsbPO23v-jf_W26dLJ12HW8bMQ-kE5QXyVqtCVf_UPpTTniLWFQHnAKlA6A";
const authorityOrigin = "https://media-authority.test";
const viewerApiKey = "isolated-viewer";
let granted = false, revokeAfterBlock = false, corruptNextBlock = false;
let encryptedDescriptor, reference, viewerEpub, wrapBase64;
let successfulGrants = 0, descriptorReads = 0;
const readerFor = async req => req.headers.get("cookie") === "fixture-session=viewer" ? viewerPub : null;

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "https://127.0.0.1:" + server.address().port;
}

async function stopKubo() {
  rpcPort = undefined;
  if (!daemon) return;
  daemon.kill("SIGTERM");
  const force = setTimeout(() => daemon.kill("SIGKILL"), 4_000);
  try { await exiting; } finally { clearTimeout(force); daemon = undefined; }
}

async function startKubo() {
  const api = join(repo, "api");
  await rm(api, { force: true });
  const reservation = createTcpServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  const expectedAddress = "/ip4/127.0.0.1/tcp/" + port;
  try { runKubo(["config", "Addresses.API", expectedAddress]); }
  finally { await new Promise(resolve => reservation.close(resolve)); }
  daemon = spawn(kubo, ["daemon", "--offline"], { env: ipfsEnv, stdio: "ignore" });
  exiting = once(daemon, "exit");
  for (let attempt = 0; attempt < 80; attempt++) {
    if (daemon.exitCode !== null) break;
    try {
      if ((await readFile(api, "utf8")).trim() === expectedAddress) {
        const check = await fetch("http://127.0.0.1:" + port + "/api/v0/version", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(500),
        });
        if (check.ok) {
          const { Version } = await check.json();
          assert.equal(Version, "0.43.1");
          rpcPort = port;
          return;
        }
      }
    } catch { /* Wait for the daemon to publish its bound local RPC address. */ }
    await delay(100);
  }
  throw Error("Fixture Kubo did not become ready");
}

const bundle = async () => (await build({
  stdin: { contents: `
    import { IPFS_RECORDING_TYPE, uploadIpfsRecording } from "./lib/ipfs-recording";
    import { sealMediaFile } from "./lib/media-file";
    import { createPrivateMediaReader } from "./lib/media-wrap-client";
    const binding = ${JSON.stringify(binding)};
    const grantContext = ${JSON.stringify(grantContext)};
    const pub = ${JSON.stringify(viewerPub)};
    const recording = () => new Uint8Array(1024 * 1024 + 7).fill(43);
    let viewerKey;
    window.enrollViewer = async () => {
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const { x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
      viewerKey = { epub: x + "." + y, epriv: d };
      return viewerKey.epub;
    };
    window.produce = async ({ endpoint, epub }) => {
      const descriptor = await uploadIpfsRecording(recording(), "video/webm", {
        endpoint, binding, signal: new AbortController().signal, transport: fetch,
      });
      const { manifest } = JSON.parse(new TextDecoder().decode(descriptor));
      const { bytes, sha256, wraps } = await sealMediaFile(descriptor, {
        name: "fixture.webm", mediaType: IPFS_RECORDING_TYPE,
      }, binding, grantContext, [{ account: pub, pub, identityPub: pub, epub }], [pub]);
      descriptor.fill(0);
      return { ciphertext: Array.from(bytes), sha256, wrap: wraps[0], blocks: JSON.parse(manifest).blocks.length };
    };
    window.consume = async endpoint => {
      try {
        const { bytes, description } = await createPrivateMediaReader().open(
          binding.object, binding.tenant, viewerKey.epriv, viewerKey.epub, undefined, endpoint,
        );
        return description.mediaType === "video/webm" && bytes.length === recording().length &&
          bytes.every(value => value === 43);
      } catch { return false; }
    };
  `, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, write: false, platform: "browser", format: "iife",
})).outputFiles[0].contents;

try {
  runKubo(["init", "--empty-repo", "--profile=test"]);
  runKubo(["config", "--json", "Addresses.Gateway", "[]"]);
  runKubo(["config", "--json", "Bootstrap", "[]"]);
  runKubo(["config", "--json", "AutoConf.Enabled", "false"]);
  await startKubo();

  const keyPath = join(dir, "key"), certPath = join(dir, "cert");
  execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const tls = { key: await readFile(keyPath), cert: await readFile(certPath) };
  const publicKey = new X509Certificate(tls.cert).publicKey.export({ type: "spki", format: "der" });
  const trust = createHash("sha256").update(publicKey).digest("base64");
  const code = await bundle();
  // Use the production site grant gate. Upstream ACL decisions, session
  // enrollment and the descriptor store are run-owned doubles.
  const browserGrant = (origin) => createMediaWrapService({
    origin: authorityOrigin, tenant: binding.tenant, readers: [{ principal: viewerPub, apiKey: viewerApiKey }],
  }, origin, readerFor, async (url, options) => {
    const headers = new Headers(options.headers);
    assert.equal(url, authorityOrigin + "/api/v1/acl/sociacl/media/read-wrap");
    assert.equal(headers.get("X-Api-Key"), viewerApiKey);
    assert.equal(headers.get("X-Tenant-ID"), binding.tenant);
    assert.deepEqual(JSON.parse(options.body), { object: binding.object });
    if (!granted) return new Response(null, { status: 403 });
    successfulGrants++;
    return Response.json({
      context: grantContext, readerEpub: viewerEpub, wrapBase64, expiresAt: Date.now() / 1000 + 2,
    });
  });
  app = createServer(tls, async (req, res) => {
    appRequests.push([req.method, req.url]);
    try {
      if (req.method === "POST" && req.url === "/api/media/read-wrap") {
        const reply = await readWrap(new Request(appOrigin + req.url, {
          method: req.method, headers: req.headers, body: Readable.toWeb(req), duplex: "half",
        }));
        res.writeHead(reply.status, Object.fromEntries(reply.headers));
        if (reply.body) await pipeline(Readable.fromWeb(reply.body), res);
        else res.end();
      } else if (req.method === "GET" && req.url === "/api/media/" + binding.object) {
        if (!granted || await readerFor(new Request(appOrigin, { headers: req.headers })) !== viewerPub) {
          res.writeHead(403).end();
          return;
        }
        descriptorReads++;
        res.writeHead(200, { "Content-Type": "application/octet-stream",
          "Content-Length": reference.length, ETag: '"' + reference.sha256 + '"' }).end(encryptedDescriptor);
      } else if (req.method === "GET" && req.url === "/app.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" }).end(code);
      } else if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" })
          .end('<!doctype html><link rel="icon" href="data:,"><script src="/app.js"></script>');
      } else {
        unexpected.push(true);
        res.writeHead(404).end();
      }
    } catch {
      unexpected.push(true);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const appOrigin = await listen(app);
  const readWrap = browserGrant(appOrigin);
  // The selected provider terminates HTTPS and forwards only Kubo block RPC.
  provider = createServer(tls, async (req, res) => {
    try {
      const path = new URL(req.url, appOrigin).pathname;
      if (req.method !== "POST" || req.headers.origin !== appOrigin ||
          req.headers.cookie || req.headers.authorization || req.headers.referer ||
          !["/api/v0/block/put", "/api/v0/block/get"].includes(path)) {
        res.writeHead(403).end();
        return;
      }
      if (!rpcPort) {
        res.writeHead(503, { "Access-Control-Allow-Origin": appOrigin }).end();
        return;
      }
      const transfer = { path, request: 0, response: 0 };
      transfers.push(transfer);
      const upstream = request({
        host: "127.0.0.1", port: rpcPort, path: req.url, method: req.method,
        headers: Object.fromEntries(["content-type", "content-length"].flatMap(name =>
          req.headers[name] === undefined ? [] : [[name, req.headers[name]]])),
      });
      const response = once(upstream, "response");
      upstream.setTimeout(8_000, () => upstream.destroy());
      req.on("data", part => { transfer.request += part.length; });
      req.pipe(upstream);
      const [reply] = await response;
      reply.on("data", part => { transfer.response += part.length; });
      res.writeHead(reply.statusCode, { "Access-Control-Allow-Origin": appOrigin,
        "Content-Type": reply.headers["content-type"] ?? "application/octet-stream" });
      if (path.endsWith("/get") && revokeAfterBlock) {
        revokeAfterBlock = false;
        granted = false;
      }
      if (path.endsWith("/get") && corruptNextBlock) {
        corruptNextBlock = false;
        let changed = false;
        const corrupt = new Transform({ transform(chunk, _, done) {
          if (!changed && chunk.length) {
            chunk[0] ^= 1;
            changed = true;
          }
          done(null, chunk);
        } });
        await pipeline(reply, corrupt, res);
      } else {
        await pipeline(reply, res);
      }
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  const endpoint = await listen(provider);
  browser = await chromium.launch({ args: ["--ignore-certificate-errors-spki-list=" + trust] });

  async function visit(session) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    if (session) await context.addCookies([{
      name: "fixture-session", value: session, url: appOrigin, httpOnly: true, secure: true, sameSite: "Strict",
    }]);
    await context.route("**/*", route => {
      if ([appOrigin, endpoint].includes(new URL(route.request().url()).origin)) return route.continue();
      unexpected.push(true);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(appOrigin);
    return { context, page };
  }

  const viewer = await visit("viewer");
  viewerEpub = await viewer.page.evaluate(() => window.enrollViewer());
  const producer = await visit("producer");
  const { ciphertext, sha256, wrap, blocks } = await producer.page.evaluate(
    value => window.produce(value), { endpoint, epub: viewerEpub },
  );
  assert.equal(blocks, 2);
  encryptedDescriptor = Buffer.from(ciphertext);
  assert.ok(encryptedDescriptor.length < 8192, "site holds a bounded encrypted descriptor");
  assert.deepEqual(encryptedDescriptor.subarray(0, 4), Buffer.from([0x73, 0x33, 0x6d, 1]));
  reference = { length: encryptedDescriptor.length, sha256 };
  wrapBase64 = Buffer.from(JSON.stringify({ wrap, reference })).toString("base64");
  await producer.context.close();

  const consume = (page = viewer.page) => page.evaluate(value => window.consume(value), endpoint);
  assert.equal(await consume(), false, "viewer has no grant yet");
  assert.equal(transfers.length, blocks, "refused reader did not contact provider");
  assert.equal(descriptorReads, 0);
  granted = true;
  const outsider = await visit("outsider");
  await outsider.page.evaluate(() => window.enrollViewer());
  assert.equal(await consume(outsider.page), false);
  assert.equal(transfers.length, blocks, "outsider did not contact provider");
  assert.equal(descriptorReads, 0);
  assert.equal(await consume(), true);
  assert.equal(transfers.length, blocks * 2);

  const beforeRevocation = transfers.length;
  revokeAfterBlock = true;
  assert.equal(await consume(), false, "mid-read revocation prevented playback");
  assert.equal(transfers.length, beforeRevocation + 1, "revocation stopped before the second block");
  assert.equal(await consume(), false, "revoked reader was refused");
  assert.equal(transfers.length, beforeRevocation + 1, "revoked reader did not contact provider");

  granted = true;
  corruptNextBlock = true;
  assert.equal(await consume(), false, "tampered provider response did not play");
  await stopKubo();
  assert.equal(await consume(), false, "provider outage did not play or fall back");
  await startKubo();
  assert.equal(await consume(), true);
  assert.equal(transfers.filter(row => row.path.endsWith("/put") && row.request > 0).length, blocks);
  assert.ok(transfers.filter(row => row.path.endsWith("/get") && row.response > 0).length >= 2 * blocks);
  assert.ok(successfulGrants >= 2 * (3 + blocks + 1), "delivery refreshed before blocks and playback");
  assert.ok(appRequests.every(([method, path]) => method === "GET" && ["/", "/app.js", "/api/media/" + binding.object].includes(path) ||
    method === "POST" && path === "/api/media/read-wrap"));
  assert.equal(unexpected.length, 0);
  console.log(JSON.stringify({ kubo: "0.43.1", encryptedBlocks: blocks, producerClosedBeforeRead: true,
    grantGate: "site-read-wrap", aclAuthority: "isolated-fixture", refusedBeforeProvider: true,
    midReadRevocation: true, corruptBlockRefused: true, unavailableRefused: true, readAfterDaemonRestart: true,
    providerRequestBodyBytes: transfers.reduce((sum, row) => sum + row.request, 0),
    providerResponseBodyBytes: transfers.reduce((sum, row) => sum + row.response, 0),
    applicationEncryptedDescriptorBytes: reference.length, applicationRecordingPayloadBytes: 0 }));
} finally {
  await browser?.close();
  for (const server of [app, provider]) {
    if (server) await new Promise(resolve => server.close(resolve));
  }
  try { await stopKubo(); } finally { await rm(dir, { recursive: true, force: true }); }
}
