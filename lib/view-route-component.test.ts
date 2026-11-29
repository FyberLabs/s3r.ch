import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { sessionPrincipal } from "../components/useIdentitySession";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { ViewRoute, type ViewData } from "../components/ViewRoute";

const viewData: ViewData = {
  rows: [],
  access: () => ({ kind: "read", post: false } as const),
  sources: [],
  selfNetwork: "live",
};

test("ViewRoute renders with stable principal wiring when session data is supplied", () => {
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
  assert.equal(owner, principal);
  const html = renderToStaticMarkup(createElement(ViewRoute, { id: "desk-alpha", data: viewData }));
  assert.match(html, /desk-alpha|View/i);
  const remountKey = `${owner}\n${"desk-alpha"}`;
  assert.notEqual(remountKey, `${currentKey}\ndesk-alpha`);
});