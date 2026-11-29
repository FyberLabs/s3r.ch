import assert from "node:assert/strict";
import test from "node:test";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { parseIdentitySessionPayload } from "./session-client";
import { seaIdentitySessionPayload } from "./identity-session-get";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
  withPinnedWallClockSeconds,
} from "./session-principal-acl.test-helpers";

test("rotated A→B session wire maps through client parser", async (t) => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const at = 1_700_000_000;
  const rotation = mintOwnerForumRotation({
    principal,
    owner: 1,
    prev: 1,
    next: 2,
    at: at - 60,
    seq: 1,
  });
  await withPinnedWallClockSeconds(t, at, async () => {
    applySessionPrincipalAclEnv(`session-get-${at}`);
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, rotation, at));
    try {
      const payload = await seaIdentitySessionPayload({
        seaKey: currentKey,
        expiresAt: Date.now() + 60_000,
        address: "",
        chainId: 1,
        at,
      });
      assert.equal(payload.status, 200);
      const session = parseIdentitySessionPayload(payload.body);
      assert.ok(session);
      assert.equal(session.principal, principal);
      assert.equal(session.currentKey, currentKey);
      assert.notEqual(session.principal, session.currentKey);
    } finally {
      restore();
    }
  });
});

test("unresolvable principal is fail-closed 401", async (t) => {
  const at = 100;
  await withPinnedWallClockSeconds(t, at, async () => {
    applySessionPrincipalAclEnv(`session-unauth-${at}`);
    const restore = installAclSnapshotFetch({
      completeThrough: at,
      rows: [],
      history: { completeThrough: at, links: [], accounts: [] },
    });
    try {
      const payload = await seaIdentitySessionPayload({
        seaKey: forumRotationTestPub(3),
        expiresAt: Date.now() + 60_000,
        address: "",
        chainId: 1,
        at,
      });
      assert.equal(payload.status, 401);
    } finally {
      restore();
    }
  });
});

test("ACL unavailable is 503 when forum runtime is absent", async () => {
  const saved = { ...process.env };
  try {
    delete process.env.S3RCH_AUTHORITY_BACKEND;
    const { resetSquadForumServerCacheForTests } = await import("../squad-forum-server.test-helpers");
    resetSquadForumServerCacheForTests();
    const payload = await seaIdentitySessionPayload({
      seaKey: forumRotationTestPub(4),
      expiresAt: Date.now() + 60_000,
      address: "",
      chainId: 1,
      at: 100,
    });
    assert.equal(payload.status, 503);
  } finally {
    process.env = saved;
  }
});