import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { sessionPrincipal } from "../components/useIdentitySession";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";

test("ViewRoute owner scope uses stable principal after A→B rotation", () => {
  const principal = forumRotationTestPub(10);
  const currentKey = forumRotationTestPub(11);
  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  }));
  assert.ok(session);
  const owner = sessionPrincipal(session);
  assert.equal(owner, principal);
  assert.notEqual(owner, currentKey);
  assert.equal(`${owner}\nview-1`, `${principal}\nview-1`);
});

test("ViewRoute component scopes IndexedDB to sessionPrincipal", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "components", "ViewRoute.tsx"), "utf8");
  assert.match(source, /const owner = session \? sessionPrincipal\(session\) : null;/);
  assert.doesNotMatch(source, /const owner = session \? sessionSigningKey\(session\)/);
});