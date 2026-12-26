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
