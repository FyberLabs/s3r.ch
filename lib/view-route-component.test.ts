import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { sessionPrincipal } from "../components/useIdentitySession";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";

const VIEW_ROUTE = join(import.meta.dirname, "..", "components", "ViewRoute.tsx");

test("ViewRoute OwnedView remount key uses stable principal, not rotated signing key", () => {
  const principal = forumRotationTestPub(20);
  const currentKey = forumRotationTestPub(21);
  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  }));
  assert.ok(session);
  const owner = sessionPrincipal(session);
  const viewId = "desk-alpha";
  assert.equal(owner, principal);
  const remountKey = `${owner}\n${viewId}`;
  assert.notEqual(remountKey, `${currentKey}\n${viewId}`);
  const source = readFileSync(VIEW_ROUTE, "utf8");
  assert.match(source, /sessionPrincipal\(session\)/);
  assert.match(source, /\$\{owner\}\\n\$\{id\}/);
});