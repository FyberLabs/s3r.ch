import assert from "node:assert/strict";
import test from "node:test";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";
import { principalFromPubkey } from "./session-keys";
import {
  clearSessionPrincipalCacheForTests,
  installTestSessionPrincipalResolver,
  resolveSessionPrincipalFromAuthority,
  seedSessionPrincipalCacheForTests,
} from "./resolve-session-principal";

test.afterEach(() => {
  installTestSessionPrincipalResolver(null);
  clearSessionPrincipalCacheForTests();
});

test("cached principal lookup avoids authority work when snapshot still covers eval time", async () => {
  const currentKey = forumRotationTestPub(9);
  const principal = principalFromPubkey(forumRotationTestPub(1))!;
  installTestSessionPrincipalResolver(null);
  seedSessionPrincipalCacheForTests(currentKey, principal, 9_999);
  const at = 1_000;
  assert.equal(await resolveSessionPrincipalFromAuthority(currentKey, at), principal);
  assert.equal(await resolveSessionPrincipalFromAuthority(currentKey, at), principal);
});

test("unresolved principal fails closed", async () => {
  const key = forumRotationTestPub(3);
  installTestSessionPrincipalResolver(async () => null);
  assert.equal(await resolveSessionPrincipalFromAuthority(key, 100), null);
});