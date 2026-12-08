import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { lookupCurrentSessionPrincipal, lookupSessionPrincipal } from "./resolve-session-principal";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
  stablePrincipalSnapshot,
  withPinnedWallClockSeconds,
} from "./session-principal-acl.test-helpers";
import { runTsxHarness } from "../test-spawn-harness.test-helpers";

test("TEST principal lookups use one atomic ACL request each and reject retired keys", async (t) => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const time = 1_700_000_200;
  const rotation = mintOwnerForumRotation({
    principal,
    owner: 1,
    prev: 1,
    next: 2,
    at: time - 60,
    seq: 1,
  });
  await withPinnedWallClockSeconds(t, time, async () => {
    applySessionPrincipalAclEnv();
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, rotation, time));
    const transport = t.mock.method(globalThis, "fetch");
    try {
      const [current, retired] = await Promise.all([
        lookupSessionPrincipal(currentKey, time),
        lookupSessionPrincipal(principal, time),
      ]);
      assert.deepEqual(current, { ok: true, principal });
      assert.deepEqual(retired, { ok: false, reason: "unauthorized" });
      assert.deepEqual(await lookupSessionPrincipal(currentKey, time), current);
      assert.equal(transport.mock.callCount(), 3);
      assert.ok(transport.mock.calls.every(call => String(call.arguments[0]).endsWith("/owner-chain-resolve")));

      t.mock.timers.tick(1000);
      assert.deepEqual(await lookupSessionPrincipal(currentKey, time), { ok: false, reason: "unavailable" });
      assert.deepEqual(await lookupSessionPrincipal(currentKey, time + 1), current);
      assert.equal(transport.mock.callCount(), 4);
    } finally {
      transport.mock.restore();
      restore();
    }
  });
});

test("ACL unavailable when squad forum runtime is not configured", async () => {
  const prevBackend = process.env.S3RCH_AUTHORITY_BACKEND;
  try {
    delete process.env.S3RCH_AUTHORITY_BACKEND;
    const result = await lookupSessionPrincipal(forumRotationTestPub(3), 100);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "unavailable");
  } finally {
    if (prevBackend === undefined) delete process.env.S3RCH_AUTHORITY_BACKEND;
    else process.env.S3RCH_AUTHORITY_BACKEND = prevBackend;
  }
});

test("Object.prototype pollution cannot resolve a retired signing key", () => {
  assert.doesNotThrow(() =>
    runTsxHarness("identity/resolve-session-principal-pollution.harness.ts"),
  );
});

test("session lookup rolls over to a fresh evaluation second once", async (t) => {
  const principal = forumRotationTestPub(4);
  const time = 1_700_000_400;
  await withPinnedWallClockSeconds(t, time, async () => {
    applySessionPrincipalAclEnv();
    const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
    const snapshot = stablePrincipalSnapshot(principal, time);
    assert.equal((await authority.refresh(snapshot, time)).ok, true);
    const restore = installAclSnapshotFetch(snapshot);
    const fetchSnapshot = globalThis.fetch;
    let reads = 0;
    const transport = t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
      if (++reads === 1) t.mock.timers.tick(1000);
      return fetchSnapshot(...args);
    });
    try {
      assert.deepEqual(await lookupCurrentSessionPrincipal(principal, time), { ok: true, principal });
      assert.equal(transport.mock.callCount(), 2);
    } finally {
      transport.mock.restore();
      restore();
    }
  });
});
