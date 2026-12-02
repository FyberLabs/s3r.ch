import assert from "node:assert/strict";
import test from "node:test";
import { createAclForumOwnerChainFloorStore } from "./forum-owner-chain-floor-acl";
import { createMemoryForumOwnerChainFloorStore, persistOwnerChainFloor, type OwnerChainFloorChange } from "./forum-owner-chain-floor";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";
import {
  assertForkPersistLosesRaceAfterHonestAdvance,
  expectedHonestR2Floor,
  mintOwnerChainRaceRotations,
} from "./forum-owner-chain-floor-race.harness";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";

const config = {
  origin: "https://acl.example",
  tenant: "55555555-5555-5555-5555-555555555555",
  scope: "forum",
  apiKey: "contract-key",
};
const prefix = config.origin + "/api/v1/acl/sociacl/statements/forum/";
const first = { minSeq: 1, headSeq: 1, headId: "a".repeat(64) };
const second = { minSeq: 1, headSeq: 2, headId: "b".repeat(64) };

function fixture() {
  const storage = createMemoryForumOwnerChainFloorStore();
  const store = createAclForumOwnerChainFloorStore(config, async (url, init) => {
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.credentials, "omit");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("X-Api-Key"), config.apiKey);
    assert.equal(headers.get("X-Tenant-ID"), config.tenant);
    assert.ok(String(url).startsWith(prefix));
    const operation = String(url).slice(prefix.length);
    const body = JSON.parse(String(init?.body));
    if (operation === "owner-chain-floor-read") return Response.json({ initialized: true, floor: storage.get(body.principal) });
    if (operation === "owner-chain-floors-read") {
      return Response.json({ initialized: true, floors: body.principals.map((principal: string) => storage.get(principal)) });
    }
    assert.ok(operation === "owner-chain-floor-advance" || operation === "owner-chain-floors-advance");
    const changes: OwnerChainFloorChange[] = operation === "owner-chain-floors-advance" ? body.changes : [body];
    for (const { principal, expectedPrev, next } of changes) {
      if (!floorsEqual(storage.get(principal), expectedPrev) ||
          (next ? !floorNeverRegresses(expectedPrev, next) : expectedPrev !== null)) {
        return new Response(null, { status: 409 });
      }
    }
    for (const { principal, expectedPrev, next } of changes) {
      if (next) assert.equal(storage.advance(principal, expectedPrev, next), true);
    }
    return Response.json({ ok: true });
  });
  return store;
}

test("scoped floor client advances monotonically and preserves the losing CAS", async () => {
  const store = fixture();
  assert.equal(await store.readFresh("owner"), null);
  assert.equal(await store.advance("owner", null, first), true);
  assert.equal(await store.advance("owner", null, second), false);
  assert.deepEqual(await store.readFresh("owner"), first);
  assert.equal(await store.advance("owner", first, second), true);
  assert.equal(await store.advance("owner", second, first), false);
  assert.deepEqual(await store.readFresh("owner"), second);

  assert.equal(await store.advanceBatch([
    { principal: "other", expectedPrev: null, next: first },
    { principal: "owner", expectedPrev: first, next: second },
  ]), false);
  assert.deepEqual(await store.readFreshBatch(["owner", "other"]), [second, null]);
});

test("CAS retry verifies the retained winner before retrying a conflicting fork", async () => {
  const store = fixture();
  const at = 1700000060;
  const key = 72;
  const owner = forumRotationTestPub(key);
  const { r1, r2, rotations } = mintOwnerChainRaceRotations(key, at);
  assert.ok(await persistOwnerChainFloor(store, owner, [r1], at));
  const retained = await store.readFresh(owner);
  assert.ok(retained);
  const expected = expectedHonestR2Floor(owner, retained, r1, r2, at);
  await assertForkPersistLosesRaceAfterHonestAdvance(store, owner, at, r1, r2, rotations, expected);
});

test("floor client fails closed on authorization, availability and malformed replies", async () => {
  for (const status of [401, 403, 404, 503]) {
    const store = createAclForumOwnerChainFloorStore(config, async () => new Response(null, { status }));
    await assert.rejects(store.readFresh("owner"), /unavailable/);
    await assert.rejects(store.advance("owner", null, first), /unavailable/);
  }
  for (const floor of [{ ...first, headSeq: 0 }, { ...first, headId: "invalid" }]) {
    const value = { initialized: true, floor };
    const store = createAclForumOwnerChainFloorStore(config, async () => Response.json(value));
    await assert.rejects(store.readFresh("owner"), /Invalid owner-chain floor response/);
  }
});


test("an empty result without a completed ACL scope import fails closed", async () => {
  for (const initialized of [undefined, false]) {
    const store = createAclForumOwnerChainFloorStore(config, async url => Response.json(
      String(url).endsWith("floors-read") ? { initialized, floors: [null] } : { initialized, floor: null },
    ));
    await assert.rejects(store.readFresh("owner"), /uninitialized/);
    await assert.rejects(store.readFreshBatch(["owner"]), /uninitialized/);
  }
});
