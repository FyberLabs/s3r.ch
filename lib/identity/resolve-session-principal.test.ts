import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { principalFromPubkey } from "./session-keys";
import {
  clearSessionPrincipalCacheForTests,
  installTestSessionPrincipalResolver,
  lookupSessionPrincipal,
  seedSessionPrincipalCacheForTests,
} from "./resolve-session-principal";

test.afterEach(() => {
  installTestSessionPrincipalResolver(null);
  clearSessionPrincipalCacheForTests();
});

test("per-key cache serves lookup without ACL resolver hook", async () => {
  const currentKey = forumRotationTestPub(9);
  const principal = principalFromPubkey(forumRotationTestPub(1))!;
  installTestSessionPrincipalResolver(null);
  seedSessionPrincipalCacheForTests(currentKey, principal, 9_999);
  const cached = await lookupSessionPrincipal(currentKey, 50);
  assert.equal(cached.ok, true);
  if (cached.ok) assert.equal(cached.principal, principal);
});

test("rotation: stale principal pubkey does not satisfy lookup for current signing key", async () => {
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
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const snapshot = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  assert.equal((await authority.refresh(snapshot, time)).ok, true);
  installTestSessionPrincipalResolver(async (key, at) => {
    const resolved = authority.graph.principalForKey(key, at);
    const branded = resolved ? principalFromPubkey(resolved) : null;
    return branded ? { ok: true, principal: branded } : { ok: false, reason: "unauthorized" };
  });
  const ok = await lookupSessionPrincipal(currentKey, time);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.principal, principal);
  const wrong = await lookupSessionPrincipal(principal, time);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.reason, "unauthorized");
});

test("unavailable resolver outcome", async () => {
  installTestSessionPrincipalResolver(async () => ({ ok: false, reason: "unavailable" }));
  const result = await lookupSessionPrincipal(forumRotationTestPub(3), 100);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "unavailable");
});