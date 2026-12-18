import { withSecretFiles } from "../../scripts/secret-file-fixtures";
import { createSeaPair } from "@/lib/identity/sea";
import test from "node:test";
import assert from "node:assert/strict";

import { siteSeaSession } from "./site-sea-session-server";
import { resolveCurrentSeaSession } from "./current-sea-session";
import { createSeaSessionClient } from "./sea-session-client";
import { readSeaRequestSession } from "./sea-request-session";
import { principalFromPubkey } from "./session-keys";
import { createIdentitySessions } from "./sea-session";
import { fixtureUnrotatedPrincipal } from "./sea-session.test-helpers";
import { signForumRecord } from "../forum-sign";
import type { SeaPair } from "./sea";
const env = withSecretFiles({ S3RCH_SESSION_SIGNING_KEY: "s".repeat(32), S3RCH_IDENTITY_REPLAY_BACKEND: "spanopticon",
  S3RCH_IDENTITY_REPLAY_ORIGIN: "https://storage.example", S3RCH_IDENTITY_REPLAY_TENANT_ID: "afee9b29-1706-5590-bbbf-e58df8945ac0",
  S3RCH_SERVICE_CREDENTIAL: "dedicated-key" });
const origin = "https://s3r.ch";

test("site session exposes the stable principal and its current signing key", async () => {
  const pair = await createSeaPair(), cookies = new Map<string, string>(), used = new Set<string>();
  const principal = principalFromPubkey((await createSeaPair()).pub)!;
  let calls = 0, now = 1700000000;
  const cookie = () => [...cookies].map(([k,v]) => k+"="+v).join("; ");
  const storage: typeof fetch = async (url, init) => {
    calls++; assert.ok(String(url).startsWith("https://storage.example/api/v1/storage/replays/"));
    assert.equal(init?.method, "POST");
    const key = String(url); const reused = used.has(key); used.add(key);
    return new Response(null, { status: reused ? 409 : 204 });
  };
  const request: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers); headers.set("origin", origin); headers.set("cookie", cookie());
    const action = String(url).split("/").at(-1)!;
    const response = await siteSeaSession(new Request(origin+url, { ...init, headers }), action, env, storage, () => now, undefined, async key => {
      assert.equal(key, pair.pub);
      return { ok: true, principal };
    });
    for (const row of response.headers.getSetCookie()) {
      const [key,value] = row.split(";")[0].split("="); if (value) cookies.set(key,value); else cookies.delete(key);
    }
    return response;
  };
  const client = createSeaSessionClient({ base: "/api/identity/sea", origin, fetch: request, clock: () => now });
  assert.equal(await client.signIn(pair), true); assert.equal(calls, 1);
  const status = await request("/api/identity/sea/session");
  assert.deepEqual(await status.json(), { enabled: true, principal, currentKey: pair.pub, expiresAt: (now+300)*1000 });
  assert.equal(status.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await readSeaRequestSession(new Request(origin, { headers: { cookie: cookie() } }), env, () => now, async () => ({ ok: true, principal })), { principal, currentKey: pair.pub, expiresAt: (now+300)*1000 });
  now += 300;
  assert.deepEqual(await (await request("/api/identity/sea/session")).json(), { enabled: true, principal: null, currentKey: null, expiresAt: null });
  assert.equal(await client.signIn(pair), true);
  assert.equal(await client.logout(), true); assert.equal(cookies.size, 0);
});

test("fresh SEA session readback retries with a full evaluation second", async t => {
  const pair = await createSeaPair();
  const now = 1_700_000_000;
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: now * 1_000 + 990 });
  const clock = () => Math.floor(Date.now() / 1_000);
  const sessions = createIdentitySessions({
    origin, secret: env.S3RCH_SESSION_SIGNING_KEY, clock,
    consume: async () => true, principalAuthority: fixtureUnrotatedPrincipal,
  });
  const challenge = await sessions.challenge(pair.pub);
  const proof = await signForumRecord(challenge, pair);
  assert.ok(proof);
  const token = await sessions.exchange(challenge, proof);
  assert.ok(token);

  const request = new Request(origin + "/api/identity/sea/session", {
    headers: { cookie: "__Host-s3rch-squad-session=" + token },
  });
  const noReplay: typeof fetch = async () => assert.fail("Session reads must not claim another proof");
  const lookupTimes: number[] = [];
  const firstLookup = Promise.withResolvers<void>();
  const response = siteSeaSession(request, "session", env, noReplay, clock, undefined, async (key, at) => {
    assert.equal(key, pair.pub);
    lookupTimes.push(at);
    // An 800 ms lookup needs a fresh second if the previous one rolled over.
    t.mock.timers.tick(800);
    if (lookupTimes.length === 1) firstLookup.resolve();
    return clock() === at ? fixtureUnrotatedPrincipal(key) : { ok: false, reason: "unavailable" };
  });
  await Promise.race([firstLookup.promise, response]);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(lookupTimes, [now]);
  t.mock.timers.tick(209);
  assert.deepEqual(lookupTimes, [now]);
  t.mock.timers.tick(1);
  const readback = await response;
  assert.equal(readback.status, 200);
  assert.deepEqual(lookupTimes, [now, now + 2]);
  assert.deepEqual(await readback.json(), {
    enabled: true, principal: pair.pub, currentKey: pair.pub, expiresAt: (now + 300) * 1_000,
  });
});

test("a SEA proof that expires while awaiting the next evaluation second stays unauthorized", async () => {
  const { pub: key } = await createSeaPair();
  let now = 1_700_000_000;
  const proof = { key, principal: key, expiresAt: (now + 2) * 1_000 };
  const lookupTimes: number[] = [];
  const result = await resolveCurrentSeaSession(proof, () => now, async (key, at) => {
    lookupTimes.push(at);
    now++;
    return fixtureUnrotatedPrincipal(key);
  }, async () => { now++; });
  assert.deepEqual(lookupTimes, [1_700_000_000]);
  assert.deepEqual(result, { ok: false, reason: "unauthorized" });
});

test("site identity is disabled without remote replay and rejects partial configuration without IO", async () => {
  const noIO: typeof fetch = async () => { assert.fail("no provider call"); };
  const get = new Request(origin+"/api/identity/sea/session");
  assert.deepEqual(await (await siteSeaSession(get,"session",{},noIO)).json(), { enabled:false, principal:null, currentKey:null, expiresAt:null });
  assert.deepEqual(await (await siteSeaSession(get,"session",withSecretFiles({S3RCH_SERVICE_CREDENTIAL:"dedicated-key"}),noIO)).json(),
    { enabled:false, principal:null, currentKey:null, expiresAt:null });
  const post = new Request(origin+"/api/identity/sea/challenge", { method:"POST", headers:{origin,"content-type":"application/json"}, body:"{}" });
  assert.equal((await siteSeaSession(post,"challenge",{},noIO)).status,503);
  assert.equal((await siteSeaSession(get,"session",{S3RCH_IDENTITY_REPLAY_BACKEND:"spanopticon"},noIO)).status,503);
  assert.equal((await siteSeaSession(get,"session",withSecretFiles({...env,S3RCH_SESSION_SIGNING_KEY:undefined}),noIO)).status,503);
  assert.equal((await siteSeaSession(get,"unknown",env,noIO)).status,404);
  assert.equal((await siteSeaSession(get,"challenge",env,noIO)).status,404);
});

test("foreign origins, insecure requests, linked metadata and legacy wallet cookies cannot authenticate", async () => {
  const noIO: typeof fetch = async () => { assert.fail("no provider call"); };
  for (const url of ["http://s3r.ch", "https://foreign.invalid", "https://s3r.ch:8443"])
    assert.equal((await siteSeaSession(new Request(url),"session",env,noIO)).status,403);
  for (const cookie of ["s3rch-session=legacy", "__Host-s3rch-startup-credential=linked", "__Host-s3rch-squad-session=bad"])
    assert.deepEqual(await (await siteSeaSession(new Request(origin,{headers:{cookie}}),"session",env,noIO)).json(),
      {enabled:true,principal:null,currentKey:null,expiresAt:null});
  const foreign = new Request(origin+"/api/identity/sea/challenge", {method:"POST",headers:{origin:"https://foreign.invalid","content-type":"application/json"},body:"{}"});
  assert.equal((await siteSeaSession(foreign,"challenge",env,noIO)).status,403);
});

