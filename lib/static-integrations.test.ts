import assert from "node:assert/strict";
import test from "node:test";
import { testIntegrations } from "./static-integrations";

test("TEST integration excludes authority fields and never posts outside TEST", async () => {
  const calls: unknown[] = [];
  const api = testIntegrations(async (base, operation, init) => {
    calls.push([base, operation, JSON.parse(String(init?.body))]);
    return Response.json({ posted: true });
  });
  const location = { origin: "https://s3r.ch" };
  Object.defineProperty(globalThis, "location", { configurable: true, value: location });
  try {
    await assert.rejects(api.subscribe("room"), /TEST only/);
    assert.equal(calls.length, 0);
    location.origin = "https://test.s3r.ch";
    await api.inbox("room", "sub", 7);
    assert.deepEqual(calls.pop(), ["https://api.test.hyperme.sh/api/v1/events/room-webhooks",
      "inbox", { room: "room", subscription: "sub", after: 7 }]);
    for (const destination of ["atproto", "nostr", "farcaster"] as const) {
      const grant = { destination, account: "account", grant: "grant", tenant: "ignored", principal: "ignored" };
      await api.account(destination);
      assert.deepEqual(calls.pop(), ["https://api.test.hyperme.sh/api/v1/events/social", "account", { destination }]);
      await api.consent(grant, 123);
      assert.deepEqual(calls.pop(), ["https://api.test.hyperme.sh/api/v1/events/social", "consent",
        { destination, account: "account", grant: "grant", expires: 123 }]);
      await api.revoke(grant);
      assert.deepEqual(calls.pop(), ["https://api.test.hyperme.sh/api/v1/events/social", "revoke",
        { destination, account: "account", grant: "grant" }]);
      await api.post(grant, "hello");
      assert.deepEqual(calls.pop(), ["https://api.test.hyperme.sh/api/v1/events/social",
        "post", { destination, account: "account", grant: "grant", text: "hello" }]);
    }
  } finally {
    Reflect.deleteProperty(globalThis, "location");
  }
});

test("only signed-in TEST browsers can check the fixed public attestation", async () => {
  const sample = { kind: "public_attestation", subject: "s3rch-test-sample" };
  const found = { ...sample, ok: true, status: "observed", upstream: "mock",
    observedAt: "2026-12-27T02:20:00Z", digest: "sha256:" + "a".repeat(64) };
  let reply: unknown = found;
  let calls = 0;
  const api = testIntegrations(async (base, operation, init) => {
    calls++;
    assert.equal(base, "https://api.test.hyperme.sh/api/v1/oracles/v0");
    assert.equal(operation, "attest");
    assert.equal(init?.method, "POST");
    assert.deepEqual(init?.headers, { "Content-Type": "application/json" });
    assert.deepEqual(JSON.parse(String(init?.body)), sample);
    return Response.json(reply);
  });
  const location = { origin: "https://s3r.ch" };
  Object.defineProperty(globalThis, "location", { configurable: true, value: location });
  try {
    await assert.rejects(api.sampleAttestation(), /TEST only/);
    assert.equal(calls, 0);
    location.origin = "https://test.s3r.ch";
    await assert.rejects(testIntegrations().sampleAttestation(), /Sign in required/);
    assert.equal(await api.sampleAttestation(), "observed");
    reply = { ...found, ok: false, status: "not_found", digest: null };
    assert.equal(await api.sampleAttestation(), "not_found");
    for (const change of [{ kind: "public_relay" }, { subject: "other" }, { upstream: "http" },
      { observedAt: "invalid" }, { digest: null }, { digest: "short" }, { ok: false }, { status: "not_found" }]) {
      reply = { ...found, ...change };
      await assert.rejects(api.sampleAttestation(), /observation/);
    }
    const refused = testIntegrations(async () => new Response(null, { status: 403 }));
    await assert.rejects(refused.sampleAttestation(), /Service unavailable/);
  } finally {
    Reflect.deleteProperty(globalThis, "location");
  }
});
