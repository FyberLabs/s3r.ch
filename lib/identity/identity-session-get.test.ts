import assert from "node:assert/strict";
import test from "node:test";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";
import { parseIdentitySessionPayload } from "./session-client";
import { seaIdentitySessionPayload } from "./identity-session-get";
import {
  clearSessionPrincipalCacheForTests,
  installTestSessionPrincipalResolver,
  seedSessionPrincipalCacheForTests,
} from "./resolve-session-principal";

test.afterEach(() => {
  installTestSessionPrincipalResolver(null);
  clearSessionPrincipalCacheForTests();
});

test("rotated A→B session wire maps through client parser", async () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  installTestSessionPrincipalResolver(async () => ({ ok: true, principal: principalFromPubkey(principal)! }));
  const payload = await seaIdentitySessionPayload({
    seaKey: currentKey,
    expiresAt: Date.now() + 60_000,
    address: "",
    chainId: 1,
    at: 1_700_000_000,
  });
  assert.equal(payload.status, 200);
  const session = parseIdentitySessionPayload(payload.body);
  assert.ok(session);
  assert.equal(session.principal, principal);
  assert.equal(session.currentKey, currentKey);
  assert.notEqual(session.principal, session.currentKey);
});

test("unresolvable principal is fail-closed 401", async () => {
  installTestSessionPrincipalResolver(async () => ({ ok: false, reason: "unauthorized" }));
  const payload = await seaIdentitySessionPayload({
    seaKey: forumRotationTestPub(3),
    expiresAt: Date.now() + 60_000,
    address: "",
    chainId: 1,
    at: 100,
  });
  assert.equal(payload.status, 401);
});

test("ACL unavailable is 503", async () => {
  installTestSessionPrincipalResolver(null);
  clearSessionPrincipalCacheForTests();
  const payload = await seaIdentitySessionPayload({
    seaKey: forumRotationTestPub(4),
    expiresAt: Date.now() + 60_000,
    address: "",
    chainId: 1,
    at: 100,
  });
  assert.equal(payload.status, 503);
});

test("scoped cache reuses principal then invalidates past completeThrough", async () => {
  const currentKey = forumRotationTestPub(8);
  const principal = principalFromPubkey(forumRotationTestPub(1))!;
  installTestSessionPrincipalResolver(null);
  seedSessionPrincipalCacheForTests(currentKey, principal, 500);
  const hit = await seaIdentitySessionPayload({
    seaKey: currentKey,
    expiresAt: Date.now() + 60_000,
    address: "",
    chainId: 1,
    at: 400,
  });
  assert.equal(hit.status, 200);
  assert.equal(hit.body.principal, principal);
  const miss = await seaIdentitySessionPayload({
    seaKey: currentKey,
    expiresAt: Date.now() + 60_000,
    address: "",
    chainId: 1,
    at: 600,
  });
  assert.equal(miss.status, 503);
});