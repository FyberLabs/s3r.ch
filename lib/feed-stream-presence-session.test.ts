import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { sessionPrincipal } from "../components/useIdentitySession";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { composePresence } from "./presence";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FeedStream } from "../components/FeedStream";
import { BrandProvider } from "../components/brand";

test("FeedStream renders and presence publish keeps stable principal after A→B rotation", () => {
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
  const presencePrincipal = sessionPrincipal(session);
  assert.equal(presencePrincipal, principal);
  let html: string;
  try {
    html = renderToStaticMarkup(createElement(BrandProvider, null, createElement(FeedStream)));
  } catch (error) {
    assert.fail(`FeedStream render failed: ${error}`);
  }
  assert.match(html, /feed|Feed|stream|discover/i);
  const source = readFileSync(join(import.meta.dirname, "..", "components", "FeedStream.tsx"), "utf8");
  assert.match(source, /sessionPrincipal\(session\)/);
  assert.match(
    source,
    /presencePrincipal = sessionRef\.current \? sessionPrincipal\(sessionRef\.current\)/,
  );
  assert.doesNotMatch(source, /presencePrincipal[^\n]*sessionSigningKey/);
  const rotatedPrincipal = principalFromPubkey(currentKey);
  const stablePrincipal = principalFromPubkey(principal);
  assert.ok(rotatedPrincipal && stablePrincipal);
  const signingEntry = composePresence({ roomId: "room-a", address: rotatedPrincipal });
  const principalEntry = composePresence({ roomId: "room-a", address: stablePrincipal });
  assert.ok(signingEntry && principalEntry);
  assert.ok(signingEntry.address !== presencePrincipal);
  assert.equal(principalEntry.address, presencePrincipal);
});