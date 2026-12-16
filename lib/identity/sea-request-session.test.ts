import { withSecretFiles } from "../../scripts/secret-file-fixtures";
import { createSeaPair } from "@/lib/identity/sea";
import { fixtureUnrotatedPrincipal } from "./sea-session.test-helpers";
import assert from "node:assert/strict";
import test from "node:test";

import { SignJWT } from "jose";
import { createIdentitySessions } from "./sea-session";
import { createIdentityTokenVerifier } from "./sea-session-verifier";
import { readSeaRequestSession, readSeaRequestSessionResult } from "./sea-request-session";
import type { lookupSessionPrincipal } from "./resolve-session-principal";
import { principalFromPubkey } from "./session-keys";
import { signSessionToken } from "./session";
import { signForumRecord } from "../forum-sign";
import { sessionGatedAllocate } from "../turn-allocate";
import type { SeaPair } from "./sea";
const secret = "s".repeat(40), now = 1800000000, origin = "https://s3r.ch";
const env = withSecretFiles({ NODE_ENV: "production", S3RCH_SESSION_SIGNING_KEY: secret });
const request = (token: string, url = origin, name = "__Host-s3rch-squad-session") =>
  new Request(url + "/api/turn/allocate", { headers: { cookie: `${name}=${token}` } });
async function setup() {
  const pair = await createSeaPair(), sessions = createIdentitySessions({ principalAuthority: fixtureUnrotatedPrincipal, origin, secret, clock: () => now, consume: async () => true });
  const challenge = await sessions.challenge(pair.pub), signature = await signForumRecord(challenge, pair);
  const token = await sessions.exchange(challenge, signature!); assert.ok(token);
  return { pair, challenge, token };
}
test("TURN reads the existing issuer's SEA session without minting another token", async () => {
  const h = await setup();
  assert.deepEqual(await readSeaRequestSession(request(h.token), env, () => now, fixtureUnrotatedPrincipal), { principal: h.pair.pub, currentKey: h.pair.pub, expiresAt: (now+300)*1000 });
  const reader = createIdentityTokenVerifier({ origin, secret, clock: () => now });
  assert.deepEqual(await reader.authenticate(h.token), { key: h.pair.pub });
  assert.ok(!("challenge" in reader) && !("exchange" in reader));
  assert.equal(await reader.authenticate(h.challenge), null);
  assert.equal(await readSeaRequestSession(request(h.token), env, () => now + 300), null);
});
test("the shared request reader retries a slow authority lookup in a full evaluation second", async t => {
  const { pair, token } = await setup();
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: now * 1_000 + 990 });
  const clock = () => Math.floor(Date.now() / 1_000);
  const lookupTimes: number[] = [];
  const firstLookup = Promise.withResolvers<void>();
  const incoming = new Request(origin + "/api/identity/session", { headers: request(token).headers });
  const result = readSeaRequestSessionResult(incoming, env, clock, async (key, at) => {
    lookupTimes.push(at);
    // Starting each 800 ms read near the end of a second exhausts the retry budget.
    t.mock.timers.tick(800);
    if (lookupTimes.length === 1) firstLookup.resolve();
    return clock() === at ? fixtureUnrotatedPrincipal(key) : { ok: false, reason: "unavailable" };
  });

  await Promise.race([firstLookup.promise, result]);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(lookupTimes, [now]);
  t.mock.timers.tick(210);

  assert.deepEqual(await result, { ok: true, session: {
    principal: pair.pub, currentKey: pair.pub, expiresAt: (now + 300) * 1_000,
  } });
  assert.deepEqual(lookupTimes, [now, now + 2]);
});
test("issued sessions track current key authority without replacing their stable principal", async () => {
  const [owner, otherOwner, candidate, secondDevice] = await Promise.all([
    createSeaPair(), createSeaPair(), createSeaPair(), createSeaPair(),
  ]);
  const principal = principalFromPubkey(owner.pub), otherPrincipal = principalFromPubkey(otherOwner.pub);
  assert.ok(principal && otherPrincipal);
  // A test authority boundary, not a device-record implementation. Device records
  // and snapshot verification belong to the upstream authority.
  const approved = new Map([[secondDevice.pub, principal]]);
  let at = now;
  let available = true;
  const lookup: typeof lookupSessionPrincipal = async key => {
    if (!available) return { ok: false, reason: "unavailable" };
    const current = approved.get(key);
    return current ? { ok: true, principal: current } : { ok: false, reason: "unauthorized" };
  };
  const used = new Set<string>();
  const sessions = createIdentitySessions({ origin, secret, clock: () => at, principalAuthority: lookup,
    consume: async id => {
      if (used.has(id)) return false;
      used.add(id);
      return true;
    } });
  async function exchange(pair: SeaPair) {
    const challenge = await sessions.challenge(pair.pub);
    const signature = await signForumRecord(challenge, pair);
    assert.ok(signature);
    return sessions.exchangeResult(challenge, signature);
  }
  const read = (token: string) => readSeaRequestSessionResult(request(token), env, () => at, lookup);

  assert.deepEqual(await exchange(candidate), { status: "unauthorized" });
  approved.set(candidate.pub, principal);
  const [first, second] = await Promise.all([exchange(candidate), exchange(secondDevice)]);
  assert.equal(first.status, "issued");
  assert.equal(second.status, "issued");
  assert.deepEqual(await read(first.token), { ok: true, session: {
    principal, currentKey: candidate.pub, expiresAt: (now + 300) * 1000,
  } });

  // Revocation is effective on the very next authority read, even while the
  // cookie itself is valid. Other granted signing keys remain usable.
  at++;
  approved.delete(candidate.pub);
  assert.deepEqual(await read(first.token), { ok: false, reason: "unauthorized" });
  assert.deepEqual(await exchange(candidate), { status: "unauthorized" });
  assert.deepEqual(await read(second.token), { ok: true, session: {
    principal, currentKey: secondDevice.pub, expiresAt: (now + 300) * 1000,
  } });

  // A cookie minted for one principal may not follow the same signer to another.
  approved.set(candidate.pub, otherPrincipal);
  assert.deepEqual(await read(first.token), { ok: false, reason: "unauthorized" });
  available = false;
  assert.deepEqual(await read(second.token), { ok: false, reason: "unavailable" });
});
test("wallet, linked metadata, duplicate cookie, wrong origin and invalid secrets cannot grant TURN", async () => {
  const h = await setup(), wallet = await signSessionToken({ address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", chainId: 1 }, secret);
  for (const token of [wallet, h.challenge, h.token + "x", "x".repeat(4097)]) assert.equal(await readSeaRequestSession(request(token), env, () => now), null);
  for (const name of ["s3rch-session", "__Host-s3rch-startup-credential", "s3rch-squad-session"])
    assert.equal(await readSeaRequestSession(request(h.token, origin, name), env, () => now), null);
  for (const url of ["https://foreign.invalid", "https://test.s3r.ch", "http://s3r.ch"])
    assert.equal(await readSeaRequestSession(request(h.token, url), env, () => now), null);
  assert.equal(await readSeaRequestSession(request(h.token), { NODE_ENV: "production" }, () => now), null);
  assert.equal(await readSeaRequestSession(request(h.token), withSecretFiles({ ...env, S3RCH_SESSION_SIGNING_KEY: "x".repeat(40) }), () => now), null);
  assert.equal(await readSeaRequestSession(new Request(origin, { headers: { cookie: `__Host-s3rch-squad-session=${h.token}; __Host-s3rch-squad-session=${h.token}` } }), env, () => now), null);
  assert.equal(await readSeaRequestSession(new Request(origin), env, () => now), null);
});
test("malformed signed claims fail at the shared verifier", async () => {
  const h = await setup(), reader = createIdentityTokenVerifier({ origin, secret, clock: () => now });
  for (const override of [{ sub: "0x" + "a".repeat(40) }, { exp: now + 301 }, { iat: now + 1 }, { jti: "short" }]) {
    const token = await new SignJWT({ sub: h.pair.pub, iss: origin, aud: origin, iat: now, exp: now + 300, jti: "a".repeat(64), ...override })
      .setProtectedHeader({ alg: "HS256", typ: "s3rch-identity-session-v1" }).sign(new TextEncoder().encode(secret));
    assert.equal(await reader.authenticate(token), null);
  }
  for (const input of [{ origin: "http://s3r.ch", secret }, { origin, secret: "short" }]) assert.throws(() => createIdentityTokenVerifier(input));
  assert.equal(await createIdentityTokenVerifier({ origin, secret, clock: () => NaN }).authenticate(h.token), null);
  await assert.rejects(reader.claims(h.token, "other", 300));
});
test("allocation refuses wallet/OIDC labels before any provider or static fallback", async () => {
  for (const principal of [null, "0x" + "a".repeat(40), "oidc-subject"]) {
    const result = await sessionGatedAllocate({ sessionPrincipal: principal, env: { S3RCH_TURN_URLS: "stun:stun.example.org" },
      fetchImpl: async () => { assert.fail("no provider call"); } });
    assert.equal(result.status, 401);
  }
});
