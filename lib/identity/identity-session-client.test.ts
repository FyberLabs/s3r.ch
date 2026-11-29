import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { identitySessionWire } from "./identity-session-response";
import { parseIdentitySessionPayload } from "./session-client";
import { forumRotationTestPub } from "./forum-rotation-test-helpers";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";

test("session wire and client mapping require principal and currentKey", () => {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const wire = identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  });
  assert.ok(!("owner" in wire));
  assert.equal(wire.principal, principal);
  assert.equal(wire.currentKey, currentKey);

  const session = parseIdentitySessionPayload(wire);
  assert.ok(session);
  assert.equal(session.principal, principal);
  assert.equal(session.currentKey, currentKey);

  assert.equal(parseIdentitySessionPayload({ owner: principal, currentKey }), null);
  assert.equal(
    parseIdentitySessionPayload({ principal, currentKey: "not-a-key", address: "0x0", chainId: 1, expiresAt: 1 }),
    null,
  );
});

test("useIdentitySession maps API JSON only through parseIdentitySessionPayload", () => {
  const hook = readFileSync("components/useIdentitySession.ts", "utf8");
  assert.match(hook, /parseIdentitySessionPayload/);
  assert.doesNotMatch(hook, /\bowner\b/);
  const route = readFileSync("app/api/identity/session/route.ts", "utf8");
  assert.doesNotMatch(route, /principal\s*\?\?\s*sea\.key/);
  assert.match(route, /resolveSessionPrincipalFromAuthority/);
});