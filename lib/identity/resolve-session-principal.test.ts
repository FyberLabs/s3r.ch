import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { principalFromPubkey } from "./session-keys";
import { lookupSessionPrincipal } from "./resolve-session-principal";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
  stablePrincipalSnapshot,
  withPinnedWallClockSeconds,
} from "./session-principal-acl.test-helpers";

test("rotation: stale principal pubkey does not satisfy lookup for current signing key", async (t) => {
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
    applySessionPrincipalAclEnv(`rotate-${time}`);
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, rotation, time));
    try {
      const ok = await lookupSessionPrincipal(currentKey, time);
      assert.equal(ok.ok, true);
      if (ok.ok) assert.equal(ok.principal, principal);
      const wrong = await lookupSessionPrincipal(principal, time);
      assert.equal(wrong.ok, false);
      if (!wrong.ok) assert.equal(wrong.reason, "unauthorized");
    } finally {
      restore();
    }
  });
});

test("ACL unavailable when squad forum runtime is not configured", async () => {
  const saved = { ...process.env };
  try {
    delete process.env.S3RCH_AUTHORITY_BACKEND;
    const { resetSquadForumServerCacheForTests } = await import("../squad-forum-server.test-helpers");
    resetSquadForumServerCacheForTests();
    const result = await lookupSessionPrincipal(forumRotationTestPub(3), 100);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "unavailable");
  } finally {
    process.env = saved;
  }
});

test("Object.prototype pollution cannot resolve a retired signing key", async (t) => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const time = 1_700_000_300;
  const rotation = mintOwnerForumRotation({ principal, owner: 1, prev: 1, next: 2, at: time - 60, seq: 1 });
  await withPinnedWallClockSeconds(t, time, async () => {
    applySessionPrincipalAclEnv(`pollution-${time}`);
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, rotation, time));
    Object.defineProperty(Object.prototype, "__s3rchSessionPrincipalResolverForTests", {
      configurable: true,
      value: async () => ({ ok: true, principal: principalFromPubkey(forumRotationTestPub(99))! }),
    });
    try {
      const result = await lookupSessionPrincipal(currentKey, time);
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.principal, principal);
      const retired = await lookupSessionPrincipal(principal, time);
      assert.equal(retired.ok, false);
    } finally {
      delete (Object.prototype as { __s3rchSessionPrincipalResolverForTests?: unknown })
        .__s3rchSessionPrincipalResolverForTests;
      restore();
    }
  });
});

test("stable principal without rotation resolves through ACL", async (t) => {
  const principal = forumRotationTestPub(4);
  const time = 1_700_000_400;
  await withPinnedWallClockSeconds(t, time, async () => {
    applySessionPrincipalAclEnv(`stable-${time}`);
    const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
    const snapshot = stablePrincipalSnapshot(principal, time);
    assert.equal((await authority.refresh(snapshot, time)).ok, true);
    const restore = installAclSnapshotFetch(snapshot);
    try {
      const result = await lookupSessionPrincipal(principal, time);
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.principal, principal);
    } finally {
      restore();
    }
  });
});