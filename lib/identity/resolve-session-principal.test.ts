import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { lookupSessionPrincipal } from "./resolve-session-principal";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
  stablePrincipalSnapshot,
  withPinnedWallClockSeconds,
} from "./session-principal-acl.test-helpers";
import { runTsxHarness } from "../test-spawn-harness.test-helpers";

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
    applySessionPrincipalAclEnv();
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
  runTsxHarness("identity/resolve-session-principal-pollution.harness.ts");
});

test("stable principal without rotation resolves through ACL", async (t) => {
  const principal = forumRotationTestPub(4);
  const time = 1_700_000_400;
  await withPinnedWallClockSeconds(t, time, async () => {
    applySessionPrincipalAclEnv();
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