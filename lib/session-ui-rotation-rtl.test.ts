/**
 * RTL regression: stable principal across signing-key rotation (R1).
 * Reverting FeedStream/ViewRoute sessionPrincipal wiring should fail these tests.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, useState } from "react";
import "fake-indexeddb/auto";
import { installJsdomReactEnv } from "./jsdom-react-test-env";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload, type IdentitySession } from "./identity/session-client";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { sessionPrincipal, sessionSigningKey } from "./identity/session-client";
import { readFileSync } from "node:fs";
import { BrandProvider } from "../components/brand";
import type { ViewData } from "../components/ViewRoute";
import { composePresence } from "./presence";

const viewData: ViewData = {
  rows: [],
  access: () => ({ kind: "read", post: false } as const),
  sources: [],
  selfNetwork: "live",
};

function wireSession(principalPub: string, signingPub: string): IdentitySession {
  const session = parseIdentitySessionPayload(identitySessionWire({
    principal: principalFromPubkey(principalPub)!,
    currentKey: signingKeyFromPubkey(signingPub)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 600_000,
  }));
  assert.ok(session);
  return session;
}

test("ViewRoute keeps OwnedView mounted when only the signing key rotates", async (t) => {
  installJsdomReactEnv(t, "https://test.s3r.ch/views/desk-alpha");
  let reads = 0;
  let lastOwner: string | null = null;
  const principal = forumRotationTestPub(20);
  const keyA = forumRotationTestPub(21);
  const keyB = forumRotationTestPub(22);
  let session = wireSession(principal, keyA);
  const viewsStore = await import("./views-store");
  const realCreate = viewsStore.createIndexedDbViewsStore;
  await t.mock.module("./views-store.ts", {
    namedExports: {
      ...viewsStore,
      createIndexedDbViewsStore: (...args: Parameters<typeof realCreate>) => {
        const store = realCreate(...args);
        return {
          ...store,
          read(owner: string, device: string) {
            reads += 1;
            lastOwner = owner;
            return store.read(owner, device);
          },
        };
      },
    },
  });
  await t.mock.module("../components/useIdentitySession.ts", {
    namedExports: {
      sessionPrincipal,
      sessionSigningKey,
      useIdentitySession: () => session,
      useIdentitySessionState: () => session,
      identitySessionChanged: () => {},
    },
  });
  const { ViewRoute } = await import("../components/ViewRoute");
  function Harness() {
    const [, bump] = useState(0);
    return createElement(
      "div",
      null,
      createElement("button", { type: "button", onClick: () => bump((value) => value + 1) }, "bump"),
      createElement(ViewRoute, { id: "desk-alpha", data: viewData }),
    );
  }
  const client = new QueryClient();
  const ui = render(createElement(QueryClientProvider, { client }, createElement(Harness)));
  await waitFor(() => {
    assert.ok(reads >= 1);
  }, { timeout: 3000 });
  const before = reads;
  session = wireSession(principal, keyB);
  assert.notEqual(session.currentKey, wireSession(principal, keyA).currentKey);
  assert.equal(sessionPrincipal(session), principal);
  fireEvent.click(ui.getByRole("button", { name: "bump" }));
  await waitFor(() => assert.equal(reads, before));
  assert.equal(lastOwner, principal);
  assert.notEqual(lastOwner, keyB);
  cleanup();
});

test("FeedStream keeps body mounted across signing-key rotation and filters presence by principal", async (t) => {
  installJsdomReactEnv(t);
  const principal = forumRotationTestPub(1);
  const keyA = forumRotationTestPub(2);
  const keyB = forumRotationTestPub(3);
  let session: IdentitySession | null = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const target = String(input);
    if (target.endsWith("/feed-cache/snapshot.json")) {
      return Response.json({ items: [], error: null });
    }
    if (target.endsWith("/api/identity/session")) {
      if (!session) return new Response(null, { status: 401 });
      return Response.json(identitySessionWire({
        principal: session.principal,
        currentKey: session.currentKey,
        address: session.address,
        chainId: session.chainId,
        expiresAt: session.expiresAt,
      }));
    }
    return originalFetch(input, init);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  await t.mock.module("../components/useIdentitySession.ts", {
    namedExports: {
      sessionPrincipal,
      sessionSigningKey,
      useIdentitySession: () => session,
      useIdentitySessionState: (enabled: boolean) => (enabled ? session : undefined),
      identitySessionChanged: () => {
        void 0;
      },
    },
  });
  const { FeedStream } = await import("../components/FeedStream");
  const feedSource = readFileSync(new URL("../components/FeedStream.tsx", import.meta.url), "utf8");
  assert.match(feedSource, /presencePrincipal = sessionRef\.current \? sessionPrincipal\(sessionRef\.current\)/);
  assert.doesNotMatch(feedSource, /presencePrincipal[^\n]*sessionSigningKey/);
  session = wireSession(principal, keyA);
  function FeedHarness() {
    const [, bump] = useState(0);
    return createElement(
      "div",
      null,
      createElement("button", { type: "button", onClick: () => bump((value) => value + 1) }, "bump"),
      createElement(BrandProvider, null, createElement(FeedStream)),
    );
  }
  const client = new QueryClient();
  const ui = render(createElement(QueryClientProvider, { client }, createElement(FeedHarness)));
  await waitFor(() => ui.getByRole("button", { name: "Account and posting" }));
  fireEvent.click(ui.getByRole("button", { name: "Account and posting" }));
  await waitFor(() => ui.getByRole("button", { name: "Mine" }));
  fireEvent.click(ui.getByRole("button", { name: "Mine" }));
  const publicTab = ui.getByRole("button", { name: "Public" });
  const mineTab = () => ui.getByRole("button", { name: "Mine" });
  assert.notEqual(mineTab().className, publicTab.className);
  session = wireSession(principal, keyB);
  fireEvent.click(ui.getByRole("button", { name: "bump" }));
  await waitFor(() => {
    assert.equal(sessionPrincipal(session!), principal);
    assert.notEqual(sessionSigningKey(session!), principal);
  });
  assert.notEqual(mineTab().className, publicTab.className);
  cleanup();
});