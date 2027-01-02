import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";
import { checkRedirects, previewPage, site as origin } from "./fixtures/pkce-redirects.mjs";
import { chromium } from "playwright-core";

// Test the production bundle. The dev server opens its own HMR socket.
const root = await mkdtemp(path.join(tmpdir(), "s3rch-static-feed-"));
const port = process.env.STATIC_FEED_TEST_PORT || "3927";
const preview = "http://127.0.0.1:" + port;
const body = "A cached public feed row";
const liveBody = "A delayed revision from the mesh";
const principal = "qofKIr6LBTeOscce8yCtdG4dO2KLp5uYWfdB4IJUKjhVAvJdv1UpbDpUXjhydgq3.NhfeSpYmLG9dnpi_kpLcKfj0Hb0omhR86doxE7XwuMAKYLHOHX6BnXpDHXyQ6g5f";
let server;
let browser;
try {
  await cp("dist", root, {recursive:true});
  // Bundle this fixture only into the temporary preview, never the release artifact.
  await build({
    configFile: false, publicDir: false,
    define: { "process.env": "{}" },
    build: {
      target: "es2022", outDir: root, emptyOutDir: false,
      lib: { entry: "scripts/fixtures/squad-browser.ts", formats: ["es"], fileName: () => "check-squad.js" },
    },
  });
  await writeFile(path.join(root, "check-squad.html"), "<!doctype html><title>Squad</title>");
  await writeFile(path.join(root, "feed-cache/snapshot.json"), JSON.stringify({
    items: [{ id: "rss:cached", source: "rss", kind: "post", author: "Reader", body,
      ts: 1, tags: ["cached"], provenance: "RSS", permalink: "https://example.org/post" }],
    seededAt: null, sourcesOk: 1, sourcesTried: 1, error: null,
  }));
  server = spawn(process.execPath, [path.resolve("node_modules/vite/bin/vite.js"), "preview", "--outDir", root, "--host", "127.0.0.1", "--strictPort", "--port", port], {
    env: { PATH: process.env.PATH, HOME: root, NODE_ENV: "production",
      PORT: port, HOSTNAME: "127.0.0.1" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", chunk => { log += chunk; });
  server.stderr.on("data", chunk => { log += chunk; });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(log);
    const res = await fetch(preview + "/feed-cache/snapshot.json").catch(() => null);
    if (res?.ok && (await res.json()).items?.[0]?.body === body) break;
    if (i === 99) throw new Error("Snapshot startup failed: " + log);
    await delay(100);
  }
  browser = await chromium.launch();
  const squad = await browser.newPage();
  await squad.goto(preview + "/check-squad.html");
  assert.deepEqual(await squad.evaluate(async () => (await import("/check-squad.js")).exerciseSquad()), {
    signed: true, confirmed: true, bounded: true, formula: true,
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  await squad.close();
  const page = await previewPage(browser, preview, root);
  // Identity and Gun are controlled fixture endpoints for this browser check.
  const feedRows = page.locator("[data-feed-item]");
  const issuer = "https://issuer.example/realms/controlplane";
  await checkRedirects(browser, preview, issuer, root);
  const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const headers = { "access-control-allow-origin": origin };
  await page.route(issuer + "/protocol/openid-connect/certs", async route => {
    await route.fulfill({ headers, json: { keys: [{ ...await exportJWK(publicKey), kid: "test" }] } });
  });
  await page.route(issuer + "/protocol/openid-connect/token", async route => {
    const form = new URLSearchParams(route.request().postData());
    assert.equal(form.get("code_verifier"), "v".repeat(43));
    assert.equal(form.get("redirect_uri"), origin + "/feed");
    assert.equal(route.request().headers().cookie, undefined);
    const token = await new SignJWT({
      principal, currentKey: principal, nonce: "fixture", address: "0x0000000000000000000000000000000000000735",
    }).setProtectedHeader({ alg: "RS256", kid: "test" }).setIssuer(issuer).setAudience("s3rch-web")
      .setSubject("test").setIssuedAt().setExpirationTime("5m").sign(privateKey);
    await route.fulfill({ headers, json: { id_token: token, token_type: "Bearer", access_token: "fixture", expires_in: 300 } });
  });
  await page.route("**/api/turn/allocate", route => route.fulfill({ status: 401, json: {} }));
  const requests = [];
  const sockets = [];
  let subscribed;
  const subscription = new Promise(resolve => { subscribed = resolve; });
  let connectSocket, closeSocket;
  const connected = new Promise(resolve => { connectSocket = resolve; });
  const closed = new Promise(resolve => { closeSocket = resolve; });
  await page.routeWebSocket("**/gun", socket => {
    sockets.push(socket);
    socket.onClose(closeSocket);
    connectSocket();
    if (sockets.length === 2) {
      socket.onMessage(message => {
        if (typeof message === "string" && message.includes('"get"') && message.includes('"s3rch"')) {
          subscribed(socket);
        }
      });
    }
  });
  page.on("request", req => requests.push(new URL(req.url()).pathname));
  const snapshot = page.waitForResponse(res => res.url() === origin + "/feed-cache/snapshot.json");
  await page.goto(origin + "/feed");
  assert.equal((await snapshot).ok(), true);
  assert.match(await (await import("node:fs/promises")).readFile(path.join(root, "_headers"), "utf8"), /public.*max-age=[1-9]/);
  await page.getByText(body, { exact: true }).waitFor();
  const anonymousRows = await feedRows.allTextContents();
  assert.equal(anonymousRows.length, 1);
  await page.getByRole("button", { name: /cached/i }).click();
  assert.equal(new URL(page.url()).searchParams.get("tag"), "cached");
  // Longer than two of the former four-second session polling intervals.
  await delay(8500);
  assert.deepEqual(requests.filter(url => url.startsWith("/api/")), [], "Public snapshot must not start identity or room API requests");
  assert.equal(requests.filter(url => url === "/feed-cache/snapshot.json").length, 1);
  assert.deepEqual(sockets, []);

  await page.getByRole("button", { name: "Network", exact: true }).click();
  await Promise.race([connected, delay(10000).then(() => { throw Error("Gun did not connect"); })]);
  await page.getByRole("button", { name: "Public", exact: true }).click();
  await Promise.race([closed, delay(10000).then(() => { throw Error("Gun did not disconnect"); })]);
  await page.getByText(body, { exact: true }).waitFor();
  await delay(500);
  const returned = requests.length;
  await delay(8500);
  assert.equal(sockets.length, 1);
  assert.deepEqual(requests.slice(returned).filter(url => url.startsWith("/api/")), []);
  assert.equal(requests.includes("/api/turn/allocate"), false);
  await page.evaluate(() => {
    sessionStorage.setItem("s3rch.pkce", JSON.stringify({
      state: "fixture", verifier: "v".repeat(43), nonce: "fixture", created: Date.now(), redirect: location.origin + "/feed",
      returnUrl: location.origin + "/feed?forum=example&task=one",
    }));
    history.replaceState(null, "", "/feed?code=example&state=fixture");
  });
  await page.getByRole("button", { name: "Account and posting", exact: true }).click();
  const signOut = page.getByRole("button", { name: "Sign out", exact: true });
  await signOut.waitFor();
  assert.equal(new URL(page.url()).search, "?forum=example&task=one");
  await page.getByText(body, { exact: true }).waitFor();
  assert.deepEqual(await feedRows.allTextContents(), anonymousRows);

  const privateBody = "A post visible only in Mine";
  await page.getByLabel("Body", { exact: true }).fill(privateBody);
  await page.getByRole("button", { name: "Post to Mine", exact: true }).click();
  await page.getByText("Saved.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Mine", exact: true }).click();
  await page.getByText(privateBody, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Network", exact: true }).click();

  const socket = await Promise.race([
    subscription, delay(10000).then(() => { throw Error("Gun did not subscribe"); }),
  ]);
  const state = Date.now() - 1000;
  const graphNode = (soul, fields) => ({
    _: { "#": soul, ">": Object.fromEntries(Object.keys(fields).map(key => [key, state])) },
    ...fields,
  });
  socket.send(JSON.stringify({ "#": "public-feed-parity", put: {
    s3rch: graphNode("s3rch", { items: { "#": "fixture/items" } }),
    "fixture/items": graphNode("fixture/items", { cached: { "#": "fixture/items/cached" } }),
    "fixture/items/cached": graphNode("fixture/items/cached", {
      id: "rss:cached", source: "rss", kind: "post", author: "Reader", body: liveBody,
      ts: 1, tags: "cached", provenance: "RSS", permalink: "https://example.org/post",
    }),
  } }));
  await page.getByText(liveBody, { exact: true }).waitFor();
  await page.getByRole("button", { name: "Public", exact: true }).click();
  assert.deepEqual(await feedRows.allTextContents(), anonymousRows);
  assert.equal(requests.filter(url => url === "/feed-cache/snapshot.json").length, 1);
  await page.getByRole("button", { name: "Account and posting", exact: true }).click();
  await page.locator('header a[href="/"]').click();
  await page.waitForURL(origin + "/");
  await page.getByRole("button", {name:"Sign out", exact:true}).first().waitFor();
  await page.locator('header a[href="/feed"]').click();
  await page.waitForURL(origin + "/feed");
  await page.getByRole("button", {name:"Account and posting", exact:true}).click();
  await signOut.click();
  await signOut.waitFor({ state: "hidden" });
  await page.getByText(body, { exact: true }).waitFor();
  assert.deepEqual(await feedRows.allTextContents(), anonymousRows);

  assert.ok(await page.evaluate(async () => {
    const client = await import("/squad-operations.js");
    return typeof client.squadProjectRequest === "function" && typeof client.squadRosterRequest === "function";
  }));
  await page.goto(origin + "/forum");
  await page.getByRole("button", { name: "Sign in with your account" }).waitFor();
  assert.equal(requests.some(path => /^\/api\/identity\/(?:oauth|startup|providers|nonce|verify|session|logout|sea|agent|device)\b/.test(path) || path === "/api/forum"), false);
  // Stop preview traffic before draining local asset callbacks and closing Chromium.
  await page.goto("about:blank");
  await page.unrouteAll({ behavior: "wait" });
  console.log("Public snapshot parity across account changes and delayed mesh traffic passed.");
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  await rm(root, { recursive: true, force: true });
}
