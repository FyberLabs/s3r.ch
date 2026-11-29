import assert from "node:assert/strict";
import test from "node:test";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { squadPageSignerSubscription } from "./use-squad-page-signer";
import { createSquadForumHandler } from "./squad-forum-create";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";
import { signSquadForumMetaSignOff, SQUAD_FORUM_META_TYPE } from "./squad-forum-meta";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import { registerSquadForumMetaSource } from "./squad-forum-meta-store";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import type { SeaPair } from "./identity/sea";
import { forgetUnlockedMeshPair, rememberUnlockedMeshPair } from "./identity/unlocked-mesh";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;
const pair = (n: number): SeaPair => ({
  pub: pub(n), priv: Buffer.from(secret(n)).toString("base64url"), epub: pub(n), epriv: Buffer.from(secret(n)).toString("base64url"),
});

test("rotated session route fields drive page signer and create handler", async () => {
  installTestRuntimeFloorStore();
  const principal = pub(1);
  const currentKey = pub(2);
  const rotation = mintOwnerForumRotation({ principal, owner: 1, prev: 1, next: 2, at: time - 60, seq: 1 });
  const wire = identitySessionWire({
    principal: principalFromPubkey(principal)!,
    currentKey: signingKeyFromPubkey(currentKey)!,
    address: "",
    chainId: 1,
    expiresAt: Date.now() + 60_000,
  });
  const session = parseIdentitySessionPayload(wire);
  assert.ok(session);
  assert.equal(session.principal, principal);
  assert.equal(session.currentKey, currentKey);
  assert.notEqual(session.principal, session.currentKey);

  let heldPair: SeaPair | undefined;
  const unlocked = pair(2);
  forgetUnlockedMeshPair();
  rememberUnlockedMeshPair("squad-flow", unlocked);
  const stop = squadPageSignerSubscription(currentKey, held => { heldPair = held ?? undefined; });
  assert.ok(heldPair);
  assert.equal(heldPair.pub, currentKey);
  stop();
  forgetUnlockedMeshPair();

  const forumId = mintSquadForumId(principal, "d".repeat(32));
  const graphNodes = new Map<string, unknown>();
  registerSquadForumMetaSource(createHarnessSquadForumMetaGraphSource(graphNodes));
  const label = "Page flow";
  const rows = await squadForumBootstrapRows(unlocked, time, principal, forumId);
  const metaRecord = {
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label,
    issuedAt: time,
    stated: 1 as const,
  };
  const ownerSignOff = signSquadForumMetaSignOff(secret(2), metaRecord, currentKey);
  assert.ok(ownerSignOff);
  assert.ok(rows.every(row => typeof row.record === "object" && row.record && "owner" in row.record
    && String((row.record as { owner: string }).owner) === principal));

  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  let held = structuredClone(snapshot);
  const source = {
    async read() { return { snapshot: structuredClone(held), fence: "fence" }; },
    async append(_fence: string, additions: typeof rows) {
      held = { ...held, rows: [...held.rows, ...additions] };
      return true;
    },
  };
  const handler = createSquadForumHandler(async () => ({ key: currentKey }), source, () => time);
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, label, forumId, rows, meta: { record: metaRecord, ownerSignOff } }),
  }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.squad.owner, principal);
  assert.equal(heldPair.pub, currentKey);
});