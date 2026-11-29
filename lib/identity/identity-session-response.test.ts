import assert from "node:assert/strict";
import test from "node:test";
import { identitySessionFields } from "./identity-session-response";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";

test("identity session fields keep principal and current key separate", () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const session = identitySessionFields({
    owner: principal,
    currentKey,
    address: "0x123",
    chainId: 1,
    expiresAt: 1_700_000_000_000,
  });
  assert.equal(session.owner, principal);
  assert.equal(session.currentKey, currentKey);
});