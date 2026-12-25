import assert from "node:assert/strict";
import test from "node:test";
import { act, renderHook, waitFor } from "@testing-library/react";
import { installJsdomReactEnv } from "@/lib/jsdom-react-test-env";
import { forumRotationTestPub } from "@/lib/identity/forum-rotation-test-helpers";
import { principalFromPubkey, signingKeyFromPubkey } from "@/lib/identity/session-keys";
import type { IdentitySession } from "@/lib/identity/session-client";
import { squadForumClientConfig } from "@/lib/squad-forum-client-config";
import { useSquadPageConfig } from "@/lib/use-squad-page-config";

test("switching identities aborts stale config reads and fences squad selection", async (t) => {
  installJsdomReactEnv(t);
  const sessionFor = (key: string): IdentitySession => ({
    principal: principalFromPubkey(key)!,
    currentKey: signingKeyFromPubkey(key)!,
    expiresAt: Date.now() + 60_000,
    chainId: 1,
    address: "",
  });
  const a = sessionFor(forumRotationTestPub(4));
  const b = sessionFor(forumRotationTestPub(5));
  const squadA = { forumId: "forum_a", owner: a.principal, label: "A" };
  const squadB = { forumId: "forum_b", owner: b.principal, label: "B" };
  const origin = "https://test.s3r.ch";
  const requests: { signal: AbortSignal; resolve: (reply: Response) => void }[] = [];

  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.equal(url, "/forums/client-config");
    assert.ok(init.signal);
    const reply = Promise.withResolvers<Response>();
    requests.push({ signal: init.signal, resolve: reply.resolve });
    return reply.promise;
  });

  const ui = renderHook(({ session }: { session: IdentitySession | null }) => useSquadPageConfig(session, fetch), {
    initialProps: { session: a },
  });
  const currentConfig = () => ui.result.current.config;
  try {
    ui.rerender({ session: b });
    assert.equal(requests.length, 2);
    assert.equal(requests[0].signal.aborted, true);
    await act(async () => {
      requests[1].resolve(Response.json({ config: squadForumClientConfig(origin, squadB) }));
    });
    await waitFor(() => assert.deepEqual(ui.result.current.config?.squad, squadB));

    await act(async () => {
      requests[0].resolve(Response.json({ config: squadForumClientConfig(origin, squadA) }));
    });
    assert.deepEqual(ui.result.current.config?.squad, squadB);

    const selectFromB = ui.result.current.selectSquad;
    ui.rerender({ session: a });
    assert.equal(currentConfig(), null);
    await act(async () => {
      requests[2].resolve(Response.json({ config: squadForumClientConfig(origin, squadA) }));
    });
    await waitFor(() => assert.deepEqual(ui.result.current.config?.squad, squadA));
    act(() => selectFromB(squadB));
    assert.deepEqual(ui.result.current.config?.squad, squadA);
  } finally {
    ui.unmount();
  }
});
