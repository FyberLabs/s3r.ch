// Real Kubo RPC round trip in a disposable offline repository. CI only.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { chromium } from "playwright-core";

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
    import { uploadIpfsRecording, openIpfsRecording } from "./lib/ipfs-recording";
    const binding = { tenant: "afee9b29-1706-5590-bbbf-e58df8945ac0", object: "claim_" + "56".repeat(32) };
    const recording = () => new Uint8Array(1024 * 1024 + 7).fill(43);
    const options = (endpoint, signal) => ({ endpoint, binding, signal, transport: fetch });
    window.produce = async endpoint => {
      const bytes = await uploadIpfsRecording(recording(), "video/webm", options(endpoint, new AbortController().signal));
      const descriptor = JSON.parse(new TextDecoder().decode(bytes));
      return { descriptor: Array.from(bytes), blocks: JSON.parse(descriptor.manifest).blocks.length };
    };
    window.consume = async ({ endpoint, descriptor, denied }) => {
      const controller = new AbortController();
      if (denied) controller.abort();
      try {
        const { bytes, mediaType } = await openIpfsRecording(Uint8Array.from(descriptor), options(endpoint, controller.signal));
        return mediaType === "video/webm" && bytes.length === recording().length && bytes.every(value => value === 43);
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
  app = createServer(tls, (req, res) => {
    appRequests.push([req.method, req.url]);
    if (req.method !== "GET") { res.writeHead(405).end(); return; }
    if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" }).end(code);
    } else {
      res.writeHead(200, { "Content-Type": "text/html" })
        .end('<!doctype html><link rel="icon" href="data:,"><script src="/app.js"></script>');
    }
  });
  const appOrigin = await listen(app);
  // The fixture terminates HTTPS on the selected provider origin. Only Kubo
  // implements block RPC, CID checks and storage. No application media route participates.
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
      await pipeline(reply, res);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  const endpoint = await listen(provider);
  browser = await chromium.launch({ args: ["--ignore-certificate-errors-spki-list=" + trust] });

  async function visit() {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", route => {
      if ([appOrigin, endpoint].includes(new URL(route.request().url()).origin)) return route.continue();
      unexpected.push(true);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(appOrigin);
    return { context, page };
  }

  const producer = await visit();
  const { descriptor, blocks } = await producer.page.evaluate(value => window.produce(value), endpoint);
  assert.equal(blocks, 2);
  await producer.context.close();
  const viewer = await visit();
  const granted = { endpoint, descriptor };
  assert.equal(await viewer.page.evaluate(value => window.consume({ ...value, denied: true }), granted), false);
  assert.equal(transfers.length, blocks, "refusal generated no provider traffic");
  assert.equal(await viewer.page.evaluate(value => window.consume(value), granted), true);
  await stopKubo();
  assert.equal(await viewer.page.evaluate(value => window.consume(value), granted), false);
  await startKubo();
  assert.equal(await viewer.page.evaluate(value => window.consume(value), granted), true);
  assert.equal(transfers.filter(row => row.path.endsWith("/put") && row.request > 0).length, 2);
  assert.equal(transfers.filter(row => row.path.endsWith("/get") && row.response > 0).length, 4);
  assert.ok(appRequests.every(([method, path]) => method === "GET" && ["/", "/app.js"].includes(path)));
  assert.equal(unexpected.length, 0);
  console.log(JSON.stringify({ kubo: "0.43.1", encryptedBlocks: blocks, uploaderClosedBeforeRead: true,
    independentReader: true, refusedBeforeProvider: true, unavailableRefused: true, readAfterDaemonRestart: true,
    providerRequestBodyBytes: transfers.reduce((sum, row) => sum + row.request, 0),
    providerResponseBodyBytes: transfers.reduce((sum, row) => sum + row.response, 0),
    applicationMediaPayloadBytes: 0 }));
} finally {
  await browser?.close();
  for (const server of [app, provider]) {
    if (server) await new Promise(resolve => server.close(resolve));
  }
  try { await stopKubo(); } finally { await rm(dir, { recursive: true, force: true }); }
}
