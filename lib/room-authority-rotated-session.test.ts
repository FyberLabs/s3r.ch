import assert from "node:assert/strict";
import test from "node:test";
import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { roomAuthorityFromIdentity } from "./room-authority-session";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";

test("rotated session maps principal and signing key for room authority", async () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const time = 1_700_000_100;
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

  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  }));
  assert.ok(session);
  const { principal: stable, signingKey } = roomAuthorityFromIdentity(session);
  assert.equal(stable, principal);
  assert.equal(signingKey, currentKey);
  assert.notEqual(stable, signingKey);

  assert.equal(authority.graph.principalForKey(signingKey, time), principal);
  assert.equal(authority.graph.principalForKey(stable, time), null);
});