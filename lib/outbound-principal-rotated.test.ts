import assert from "node:assert/strict";
import test from "node:test";
import { canOutboundPost } from "./outbound";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { principalFromPubkey } from "./identity/session-keys";
import { roomAuthorityFromIdentity } from "./room-authority-session";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { signingKeyFromPubkey } from "./identity/session-keys";

test("rotated owner: outbound and room authority agree on principal vs signing key", () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const stable = principalFromPubkey(principal)!;
  const item = {
    source: "s3rch" as const,
    kind: "post" as const,
    author: principal,
    body: "hello",
  };
  assert.equal(canOutboundPost(item, stable), true);
  assert.equal(canOutboundPost(item, principalFromPubkey(currentKey)!), false);

  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: stable,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  }));
  assert.ok(session);
  const authority = roomAuthorityFromIdentity(session);
  assert.equal(authority.principal, stable);
  assert.equal(authority.signingKey, signingKeyFromPubkey(currentKey));
});