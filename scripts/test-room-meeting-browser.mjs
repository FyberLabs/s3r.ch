import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:https";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { createRoomMeetingSignaling } from "../lib/room-meeting-signaling-server.ts";
import { seaSessionCookieNames } from "../lib/identity/sea-session-http.ts";

if (process.env.GITHUB_ACTIONS !== "true") throw Error("CI only");
const vectors = JSON.parse(await readFile(new URL("../lib/identity/vectors/forums.json", import.meta.url), "utf8"));
const tenant = "11111111-1111-4111-8111-111111111111";
const room = "room_p_" + "a".repeat(192) + "_" + "b".repeat(32);
const identities = new Map([["first", vectors.seaPubkey], ["second", vectors.secondPubkey]]);
const permitted = new Set(identities.values());
const expiresAt = Date.now() + 60_000;
const directory = await mkdtemp(join(tmpdir(), "s3rch-room-meeting-"));
let server, browser, signal, origin;
try {
  const key = join(directory, "key"), cert = join(directory, "cert");
  execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
    "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const substitutions = {
    "./RoomAuthorityProvider": "export const useRoomAuthority = () => ({current:{meetingTenant:" + JSON.stringify(tenant) + "}});",
    "./useIdentitySession": "export const useIdentitySession = () => window.fixtureIdentity;",
    "./turn-ice": "export const fetchTurnAllocate = async () => null, iceHasTurn = () => false, rtcOptionsFromAllocation = () => ({iceServers:[]});",
    "./spanopticon": "export const spanFetch = fetch.bind(globalThis);",
  };
  const script = (await build({
    stdin: { contents: 'import {createRoot} from "react-dom/client"; import {RoomMeeting} from "./components/RoomMeeting";' +
      'createRoot(document.querySelector("main")).render(<RoomMeeting roomId={' + JSON.stringify(room) + '}/>);',
    loader: "tsx", resolveDir: process.cwd() },
    platform: "browser", format: "iife", bundle: true, write: false, jsx: "automatic",
    plugins: [{ name: "controlled-room-meeting-fixture", setup(plugin) {
      plugin.onResolve({ filter: /^\.\/(RoomAuthorityProvider|useIdentitySession|turn-ice|spanopticon)$/ }, args => ({
        path: args.path, namespace: "fixture-runtime",
      }));
      plugin.onLoad({ filter: /.*/, namespace: "fixture-runtime" }, args => ({ contents: substitutions[args.path] }));
    } }],
  })).outputFiles[0].contents;
  server = createServer({ key: await readFile(key), cert: await readFile(cert) }, async (incoming, response) => {
    try {
      if (incoming.method === "POST" && incoming.url === "/forums/meeting") {
        const result = await signal(new Request(origin + incoming.url, {
          method: "POST", headers: incoming.headers, body: Readable.toWeb(incoming), duplex: "half",
        }));
        response.writeHead(result.status, Object.fromEntries(result.headers));
        await pipeline(Readable.fromWeb(result.body), response);
      } else if (incoming.method === "GET" && incoming.url === "/app.js") {
        response.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
      } else if (incoming.method === "GET" && incoming.url === "/") {
        response.writeHead(200, { "Content-Type": "text/html" }).end(
          '<!doctype html><link rel="icon" href="data:,"><main></main><script src="/app.js"></script>');
      } else response.writeHead(404).end();
    } catch { if (!response.headersSent) response.writeHead(500); response.end(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "https://127.0.0.1:" + server.address().port;
  // The production handler runs. Authenticated session and room-grant lookup
  // use two fixture-only identities, and ICE uses runner-local candidates.
  signal = createRoomMeetingSignaling({
    origin, tenant,
    async verify(token) {
      const key = identities.get(token);
      if (!key) throw Error("Fixture session unknown");
      return { key, id: token, expiresAt };
    },
    async lookupPrincipal(key) { return key; },
    async authority(requestedRoom) {
      return { current: () => true, principal: key => key,
        mayJoin: key => requestedRoom === room && permitted.has(key) };
    },
  });
  browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  const externalAttempts = [];
  async function open(token, peer) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
    await context.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      externalAttempts.push(true);
      return route.abort();
    });
    await context.addCookies([{ name: seaSessionCookieNames()[0], value: token, url: origin,
      secure: true, httpOnly: true, sameSite: "Strict" }]);
    const page = await context.newPage();
    await page.addInitScript(identity => { window.fixtureIdentity = identity; }, {
      principal: identities.get(token), currentKey: identities.get(token), expiresAt,
    });
    await page.goto(origin);
    await page.getByLabel("Other participant’s identity").fill(identities.get(peer));
    await page.getByRole("button", { name: "Join with camera and microphone" }).click();
    return page;
  }
  async function leaveWaiting(page) {
    await page.getByText("Waiting for the other participant to join.").waitFor();
    await Promise.all([
      page.waitForResponse(response => response.url() === origin + "/forums/meeting" &&
        response.request().postDataJSON()?.operation === "cancel" && response.ok()),
      page.getByRole("button", { name: "Leave call" }).click(),
    ]);
    assert.equal(await page.locator("video").count(), 0);
    await page.context().close();
  }
  await leaveWaiting(await open("first", "second"));
  await leaveWaiting(await open("second", "first"));
  const first = await open("first", "second");
  await first.getByText("Waiting for the other participant to join.").waitFor();
  const second = await open("second", "first");
  await Promise.all([first, second].map(async page => {
    await page.getByText("Connected directly.", { exact: true }).waitFor({ timeout: 12_000 });
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return video?.currentTime > 0 && video.videoWidth > 0;
    }, undefined, { timeout: 10_000 });
  }));
  permitted.delete(identities.get("second"));
  await Promise.all([first, second].map(async page => {
    await page.getByText("Call stopped. Check room access and try again.").waitFor({ timeout: 5_000 });
    assert.equal(await page.locator("video").count(), 0);
  }));
  assert.equal(externalAttempts.length, 0);
  console.log(JSON.stringify({ browsers: 2, selectedPath: "direct", receivedVideo: 2, revocationStoppedBoth: true }));
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
