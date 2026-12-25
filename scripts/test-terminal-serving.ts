import { withSecretFiles, childSecretPaths } from "./secret-file-fixtures";
import { createSeaPair } from "@/lib/identity/sea";
import { compareStrings } from "../lib/compare-strings";
// Built Next HTTP/native signing contracts: CI only. Remote owners are explicit substitutes.
import { fixtureUnrotatedPrincipal } from "../lib/identity/sea-session.test-helpers";
import { request as httpRequest } from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash, generateKeyPairSync } from "node:crypto";
import path from "node:path";
import { parseTerminalOwnerConfig } from "../lib/identity/terminal-owner-config";
import { createIdentitySessions } from "../lib/identity/sea-session";
import { createSeaSessionClient } from "../lib/identity/sea-session-client";
import { signForumRecord } from "../lib/forum-sign";
import { seaSessionCookieNames } from "../lib/identity/sea-session-http";
import type { SeaPair } from "../lib/identity/sea";
async function main() {
const origin = "https://test.s3r.ch", issuer = "https://auth.test.hyperme.sh/realms/controlplane", tenant = "22222222-2222-2222-2222-222222222222";
const pair = await createSeaPair(), other = await createSeaPair(), unrelated = await createSeaPair(), signing = generateKeyPairSync("ed25519");
  const common = { subject: "11111111-1111-1111-1111-111111111111", tenant, organization: "", realm: "controlplane", issuer, clients: ["s3rch-web"], origins: [origin], identities: { sea: [pair.pub] } };
  const scopes = { "flags-s3rch-browser": { ...common, suite: "flags-s3rch-browser" }, "s3rch-device-transfer": { ...common, suite: "s3rch-device-transfer", tenant: "33333333-3333-3333-3333-333333333333", subject: "44444444-4444-4444-4444-444444444444" } };
  const config = { version: 1, owner: "s3rch", origin, authOrigin: "https://api.test.hyperme.sh", controllerKey: "a".repeat(64), ownerKey: "b".repeat(64), scopes };
  const env: Record<string, string> = withSecretFiles({ S3RCH_SESSION_SIGNING_KEY: "s".repeat(40), S3RCH_OAUTH_ISSUER: issuer, S3RCH_OAUTH_CLIENT_ID: "s3rch-web",
    S3RCH_DEVICE_TRANSFER_CONFIG: JSON.stringify({ v: 1, scope: { sourceOrigin: origin, destinationOrigin: origin, application: "s3r.ch", tenant: scopes["s3rch-device-transfer"].tenant, audience: "device" }, auth: "https://api.test.hyperme.sh/auth/sea-device-link/v1/", acl: "https://api.test.hyperme.sh/api/v1/acl/sociacl/device-transfer/", provider: "spanopticon" }),
    S3RCH_IDENTITY_REPLAY_BACKEND: "spanopticon", S3RCH_IDENTITY_REPLAY_ORIGIN: "https://api.test.hyperme.sh", S3RCH_IDENTITY_REPLAY_TENANT_ID: "55555555-5555-5555-5555-555555555555", S3RCH_SERVICE_CREDENTIAL: "dedicated-replay",
    S3RCH_EXPERIMENTS_ENABLED: "1", S3RCH_EXPERIMENT_ORIGIN: origin, S3RCH_EXPERIMENT_TENANT: "66666666-6666-6666-6666-666666666666", S3RCH_EXPERIMENT_SECRET: "d".repeat(64), S3RCH_EXPERIMENT_STORAGE_ORIGIN: "https://api.test.hyperme.sh",
    S3RCH_EXPERIMENT_CACHE_KEY: "cache-key-1234567890", S3RCH_EXPERIMENT_OUTBOX_KEY: "outbox-key-1234567890", S3RCH_EXPERIMENT_PUBLIC_KEY: signing.publicKey.export({ type: "spki", format: "pem" }).toString(),
    APPLICATIONINSIGHTS_CONNECTION_STRING: "InstrumentationKey=11111111-1111-4111-8111-111111111111" });

config.scopes["s3rch-device-transfer"].identities = { sea: [other.pub] };
const sessions = createIdentitySessions({ principalAuthority: fixtureUnrotatedPrincipal, origin, secret: env.S3RCH_SESSION_SIGNING_KEY, consume: async () => true });
async function legacy(key: SeaPair) { const challenge = await sessions.challenge(key.pub); return (await sessions.exchange(challenge, (await signForumRecord(challenge, key))!))!; }
const oldFixture = await legacy(pair), oldUnrelated = await legacy(unrelated);
const { forumRotationTestPub, mintOwnerForumRotation, ownerRotateChainTip } = await import("../lib/identity/forum-rotation-test-helpers");
const floorCasAt = Math.floor(Date.now() / 1000);
const floorCasOwner = forumRotationTestPub(42);
const floorCasSecret = Buffer.alloc(48);
floorCasSecret[47] = 43;
const floorCasSigner = { ...pair, pub: forumRotationTestPub(43), priv: floorCasSecret.toString("base64url") };
const floorCasRotation = mintOwnerForumRotation({
  principal: floorCasOwner,
  owner: 42,
  prev: 42,
  next: 43,
  at: floorCasAt - 120,
  seq: 1,
});
const terminalAclSnapshot = JSON.stringify({
  rows: [],
  history: {
    completeThrough: floorCasAt,
    links: [],
    accounts: [
      ...[pair.pub, other.pub, unrelated.pub].map((principal) => ({
        principal,
        rotations: [] as const,
        revocations: [] as const,
        genesisEpubBindings: [] as const,
      })),
      {
        principal: floorCasOwner,
        rotations: [floorCasRotation],
        revocations: [],
        genesisEpubBindings: [],
      },
    ],
  },
});
const port = "3939", local = "http://127.0.0.1:" + port;
async function boot(raw?: string) {
  const acl = withSecretFiles({
    S3RCH_AUTHORITY_BACKEND: "acl",
    S3RCH_SITE_ORIGIN: origin,
    S3RCH_STATEMENT_SOURCE_ORIGIN: "https://api.test.hyperme.sh",
    S3RCH_STATEMENT_SOURCE_TENANT_ID: env.S3RCH_IDENTITY_REPLAY_TENANT_ID,
    S3RCH_STATEMENT_SOURCE_SCOPE: "forum",
    S3RCH_SERVICE_CREDENTIAL: "dedicated-replay",
    S3RCH_TERMINAL_SEA_PUBS: [pair.pub, other.pub, unrelated.pub].join(","),
    S3RCH_TERMINAL_ACL_SNAPSHOT: terminalAclSnapshot,
    TERMINAL_FLOOR_PRINCIPAL: floorCasOwner,
    TERMINAL_FLOOR_SIGNER: floorCasSigner.pub,
    TERMINAL_FLOOR_HEAD: ownerRotateChainTip([floorCasRotation]),
  });
  const childEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: port, ...env, ...acl,
    ...(raw === undefined ? {} : { S3RCH_NIGHTLY_RUN_CONFIG: raw }) };
  const child = spawn(process.execPath, [
    "--require", path.resolve("scripts/terminal-owner-fixture.cjs"),
    "server.js",
  ], {
    cwd: path.resolve(".next/standalone"), env: childSecretPaths(childEnv), stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", value => log += value); child.stderr.on("data", value => { log += value; process.stderr.write(value); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    try { await exited; } finally { clearTimeout(force); }
  };
  try {
    let ready = false;
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null) throw Error(log);
      if (log.includes("Ready in")) { ready = true; break; }
      await delay(100);
    }
    assert.ok(ready, log);
    return Object.assign(stop, { output: () => log });
  } catch (error) { await stop(); throw error; }
}
function browser(grant?: string) {
  const jar = new Map<string, string>(grant ? [["__Host-nightly-run-grant", grant]] : []);
  async function request(route: string, body?: unknown, extra: Record<string, string> = {}) {
    // Model the normalized TLS-terminating edge explicitly. Fetch may normalize
    // Host back to the loopback URL; the native HTTP transport preserves it.
    const response = await new Promise<Response>((resolve, reject) => {
      const outgoing = httpRequest(local + route, { method: body === undefined ? "GET" : "POST",
        headers: { host: "test.s3r.ch", "x-forwarded-host": "test.s3r.ch", "x-forwarded-proto": "https", origin,
          "content-type": "application/json", cookie: [...jar].map(([k,v]) => k + "=" + v).join("; "), ...extra } }, incoming => {
        const chunks: Buffer[] = [];
        incoming.on("data", chunk => chunks.push(chunk));
        incoming.on("error", reject);
        incoming.on("end", () => {
          const headers = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
          const bytes = Buffer.concat(chunks);
          resolve(new Response(bytes.length ? bytes : null, { status: incoming.statusCode!, headers }));
        });
      });
      outgoing.setTimeout(10000, () => outgoing.destroy(Error("CI request timed out")));
      outgoing.on("error", reject);
      outgoing.end(body === undefined ? undefined : JSON.stringify(body));
    });
    console.log("CI Next route", body === undefined ? "GET" : "POST", route.split("?")[0], response.status);
    for (const cookie of response.headers.getSetCookie()) { const [key, ...values] = cookie.split(";")[0].split("="); const value = values.join("="); if (value) jar.set(key, value); else jar.delete(key); }
    return response;
  }
  return { jar, request };
}
let stop = await boot();
try {
  const b = browser();
  assert.equal((await b.request("/api/internal/nightly-run", {})).status, 404);
  b.jar.set(seaSessionCookieNames()[0], oldFixture);
  const bareSession = await (await b.request("/api/identity/session")).json();
  assert.equal(bareSession.principal, pair.pub);
  assert.equal(bareSession.currentKey, pair.pub);
  const client = createSeaSessionClient({ origin, base: "/api/identity/sea", fetch: async (url, init) =>
    b.request(new URL(String(url), origin).pathname, init?.body ? JSON.parse(String(init.body)) : undefined) });
  assert.equal(await client.signIn(floorCasSigner), true);
  const rotatedSession = await (await b.request("/api/identity/session")).json();
  assert.equal(rotatedSession.principal, floorCasOwner);
  assert.equal(rotatedSession.currentKey, floorCasSigner.pub);
  assert.match(stop.output(), /CI ACL floor advanced/);
  assert.match(stop.output(), /CI ACL floor read back/);
} finally { await stop(); }
stop = await boot("invalid");
try {
  for (const route of ["/", "/api/identity/session", "/api/experiments", "/api/internal/nightly-run"])
    assert.equal((await browser().request(route)).status, 503);
} finally { await stop(); }
parseTerminalOwnerConfig(JSON.stringify(config));
stop = await boot(JSON.stringify(config));
try {
  const b = browser();
  for (const route of ["/api/identity/verify", "/api/identity/oauth/start", "/api/identity/sea/linked-exchange"])
    assert.equal((await b.request(route, {}, { "x-nightly-run-grant": "c".repeat(64), "x-terminal-admitted": "true" })).status, 503);
  assert.equal((await b.request("/api/experiments", { action: "consent", allowed: true })).status, 503);
  assert.equal((await b.request("/api/internal/nightly-run", {})).status, 409);
  b.jar.set(seaSessionCookieNames()[0], oldFixture);
  assert.equal((await b.request("/api/identity/session")).status, 401);
  b.jar.set(seaSessionCookieNames()[0], oldUnrelated);
  const unrelatedSession = await (await b.request("/api/identity/session")).json();
  assert.equal(unrelatedSession.principal, unrelated.pub);
  assert.equal(unrelatedSession.currentKey, unrelated.pub);
  // Concurrent suites exercise separate compiled route bundles and request-local ALS.
  const clients = [[pair, "c"], [other, "f"]] as const;
  await Promise.all(clients.map(async ([key, prefix]) => {
    const b = browser(prefix.repeat(64));
    const client = createSeaSessionClient({ origin, base: "/api/identity/sea", fetch: async (url, init) => b.request(new URL(String(url), origin).pathname, init?.body ? JSON.parse(String(init.body)) : undefined) });
    assert.equal(await client.signIn(key), true);
    const signedSession = await (await b.request("/api/identity/session")).json();
    assert.equal(signedSession.principal, key.pub);
    assert.equal(signedSession.currentKey, key.pub);
    await client.logout();
    assert.equal(await client.signIn(key), true);
    b.jar.delete("__Host-nightly-run-grant");
    assert.equal((await b.request("/api/identity/session")).status, 401);
  }));
  const consent = browser("c".repeat(64));
  assert.equal((await consent.request("/api/experiments", { action: "consent", allowed: true })).status, 200);
  consent.jar.delete("__Host-nightly-run-grant");
  assert.equal((await consent.request("/api/experiments", { action: "consent", allowed: false })).status, 503);
  const alias = browser("c".repeat(64));
  const aliasClient = createSeaSessionClient({ origin, base: "/api/identity/sea", fetch: async (url, init) => alias.request(new URL(String(url), origin).pathname, init?.body ? JSON.parse(String(init.body)) : undefined) });
  assert.equal(await aliasClient.signIn(pair), true);
  const aliasSession = await (await alias.request("/api/identity/session")).json();
  assert.equal(aliasSession.principal, pair.pub);
  assert.equal(aliasSession.currentKey, pair.pub);
  assert.equal((await browser("f".repeat(64)).request("/api/identity/device/authorize")).status, 302);
  assert.equal((await browser("c".repeat(64)).request("/api/identity/startup/availability")).status, 503); // no private startup mapping
  assert.equal((await browser("c".repeat(64)).request("/api/unknown")).status, 503);
  assert.equal((await fetch(local + "/api/health")).status, 200);
} finally { await stop(); }
// Real protected startup file, without substituting the configuration reader.
const directory = await mkdtemp(path.join(tmpdir(), "s3rch-terminal-startup-"));
try {
  function canonical(value: unknown): string {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (value && typeof value === "object") return "{" + Object.keys(value).sort(compareStrings).map(key => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key])).join(",") + "}";
    return JSON.stringify(value);
  }
  const doc = JSON.parse(await readFile("lib/identity/vectors/startup-deployment.json", "utf8"));
  doc.binding.sea_public_key = pair.pub;
  doc.owner.broker.issuer = issuer;
  doc.binding_sha256 = createHash("sha256").update(canonical(doc.binding) + "\n").digest("hex");
  config.scopes["flags-s3rch-browser"].tenant = doc.owner.tenant_id;
  env.STARTUP_IDENTITY_CONFIG_FILE = path.join(directory, "startup.json");
  await writeFile(env.STARTUP_IDENTITY_CONFIG_FILE, canonical(doc) + "\n", { mode: 0o600 });
  env.S3RCH_STARTUP_LOGIN_ENABLED = "1";
  env.S3RCH_STARTUP_LOGIN_PROVIDER = "spanopticon";
  env.S3RCH_STARTUP_AUTH_URL = "https://api.test.hyperme.sh/auth/startup/identity";
  parseTerminalOwnerConfig(JSON.stringify(config));
stop = await boot(JSON.stringify(config));
  try {
    const b = browser("c".repeat(64));
    assert.equal((await (await b.request("/api/identity/startup/availability")).json()).enabled, true);
    assert.equal((await b.request("/api/identity/startup/start")).status, 302);
    assert.equal((await b.request("/api/identity/startup/session")).status, 401);
    const denied = await b.request("/api/identity/oauth/callback?error=access_denied");
    assert.equal(denied.status, 302);
    assert.notEqual(denied.headers.get("location"), "/feed?startup=linked");
  } finally { await stop(); }
} finally { await rm(directory, { recursive: true, force: true }); }
console.log("Built Next terminal entry contracts passed");

}
void main().catch(error => { console.error(error); process.exitCode = 1; });
