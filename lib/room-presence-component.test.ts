import assert from "node:assert/strict";
import test from "node:test";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { roomPresencePrincipal } from "./room-presence-session";
import { composePresence } from "./presence";

test("RoomPresence path publishes stable principal, not rotated signing key", () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  }));
  assert.ok(session);
  const owner = roomPresencePrincipal(session);
  assert.equal(owner, principal);
  assert.notEqual(owner, currentKey);
  const entry = composePresence({ roomId: "room-a", address: owner! });
  assert.ok(entry);
  assert.equal(entry.address, principal);
  assert.notEqual(entry.address, currentKey);
});