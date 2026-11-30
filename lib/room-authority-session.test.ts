import assert from "node:assert/strict";
import test from "node:test";
import { roomAuthorityFromIdentity } from "./room-authority-session";
import { mineOwnerChanged } from "./mine-session";
import { createRoomChatAdmission } from "./room-chat-admission";
import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { SeaPair } from "./identity/sea";
import { signingKeyFromPubkey } from "./identity/session-keys";

test("unresolved session keeps principal undefined and clears signing key", () => {
  const unresolved = roomAuthorityFromIdentity(undefined);
  assert.equal(unresolved.principal, undefined);
  assert.equal(unresolved.signingKey, null);
  const signedOut = roomAuthorityFromIdentity(null);
  assert.equal(signedOut.principal, null);
  assert.equal(signedOut.signingKey, null);
});

test("same-identity refresh does not reset admission or drop Mine-only chat", async () => {
  const { createRequire } = await import("node:module");
  const sea = createRequire(import.meta.url)("gun/sea") as { pair(): Promise<{ pub: string }> };
  const f = await (async () => {
    const alice = await sea.pair();
    const graph = {
      writerKey: (key: string) => (key === alice.pub ? key : null),
      principalForKey: (key: string) => (key === alice.pub ? key : null),
      checkForumSee: () => ({ allowed: true }),
      checkPost: () => ({ allowed: true }),
    } as unknown as ForumAuthorityGraph;
    const admission = createRoomChatAdmission({
      graph,
      readerKey: () => signingKeyFromPubkey(alice.pub),
      clock: () => 100,
    });
    return { alice, admission };
  })();
  const row = await f.admission.compose("room", "mine only", () => f.alice as SeaPair);
  assert.ok(row);
  assert.equal(mineOwnerChanged(f.alice.pub, undefined), false);
});