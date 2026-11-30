import assert from "node:assert/strict";
import test from "node:test";
import { identitySessionWire } from "./identity/identity-session-response";
import { parseIdentitySessionPayload } from "./identity/session-client";
import { principalFromPubkey, signingKeyFromPubkey } from "./identity/session-keys";
import { squadPageSignerSubscription } from "./use-squad-page-signer";
import { createSquadForumHandler } from "./squad-forum-create";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import type { SeaPair } from "./identity/sea";
import { signForumRecord } from "./forum-sign";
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
  const label = "Page flow";
  const rows = await squadForumBootstrapRows(unlocked, time, principal, forumId);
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
  const nameSig = await signForumRecord({ forumId, label }, unlocked);
  const wrongName = await signForumRecord({ forumId, label: "Wrong name" }, unlocked);
  assert.ok(nameSig && wrongName);
  let acknowledged = false;
  const publish = test.mock.fn(async (target: string, proof: { sig: string }) => {
    assert.equal(target, forumId);
    assert.deepEqual(proof, { sig: nameSig });
    assert.equal(held.rows.length, rows.length);
    return acknowledged;
  });
  const handler = createSquadForumHandler(async () => ({ key: currentKey }), source, () => time, publish);
  const create = (sig: string) => handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, label, forumId, rows, nameSig: sig }),
  }));
  assert.equal((await create(wrongName)).status, 403);
  assert.equal(held.rows.length, 0);
  assert.equal(publish.mock.callCount(), 0);

  const failed = await create(nameSig);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: "name-unavailable" });
  acknowledged = true;
  const response = await create(nameSig);
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.squad.owner, principal);
  assert.equal(body.squad.label, label);
  assert.equal(publish.mock.callCount(), 2);
  assert.equal(held.rows.length, rows.length);
});