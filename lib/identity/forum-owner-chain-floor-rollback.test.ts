import test from "node:test";
import assert from "node:assert/strict";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore, persistOwnerChainFloor } from "./forum-owner-chain-floor";
import {
  assertForkPersistLosesRaceAfterHonestAdvance,
  expectedHonestR2Floor,
  mintOwnerChainRaceRotations,
  randomOwnerKeyN,
} from "./forum-owner-chain-floor-race.harness";
import { ownerSignRow } from "./forum-owner-chain";
import { forumAuthorityRowPurpose, parseForumAuthority } from "./forum-authority-records";
import { mintOwnerForumRotation, forumRotationTestPub } from "./forum-rotation-test-helpers";
import { parsePrincipalId } from "sociacl-ids";
import { verifyForumAuthorityRowAtEdge } from "./forum-edge-verify";
import { forumRowEdgeContext } from "./forum-edge-verify";
import { ownerRotateId } from "./forum-owner-chain";
import type { ForumAuthoritySnapshot } from "./forum-authority";
import { seaToPrincipalKey } from "./forum-check";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;
const owner = pub(1);
const ownerId = parsePrincipalId(owner);
assert.ok(ownerId.ok);

function signRow(kind: "object" | "see", fields: Record<string, unknown>, key: number) {
  const record = { issuedAt: time - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, record);
  assert.ok(parsed);
  const principal = kind === "object" ? String((fields as { owner: string }).owner) : parsed.signer;
  record.sig = ownerSignRow(secret(key), principal, forumAuthorityRowPurpose(kind, parsed.bytes), parsed.bytes, pub(key))!;
  return { kind, soul: parsed.soul, record };
}

function memoryStoreWithFresh() {
  const store = createMemoryForumOwnerChainFloorStore();
  return Object.assign(store, {
    readFresh: async (principal: string) => store.get(principal),
  });
}

async function refreshWithSharedStore(floorStore: ReturnType<typeof createMemoryForumOwnerChainFloorStore>, snap: ForumAuthoritySnapshot) {
  const a = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, floorStore);
  assert.ok((await a.refresh(snap, time)).ok);
  return a;
}

test("memory store: truncated rotation below floor fails after authority recreate", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const object = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;
  const snap = {
    completeThrough: time,
    rows: [signRow("object", { object, owner }, 2)],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  };
  const floorStore = createMemoryForumOwnerChainFloorStore();
  await refreshWithSharedStore(floorStore, snap);
  const truncated = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, floorStore);
  assert.equal((await truncated.refresh({
    ...snap,
    history: { ...snap.history, accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  }, time)).ok, false);
});

test("memory store: genesis-signed row rejected at edge after r1 floor", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const tip = ownerRotateId(rotation);
  const floor = { minSeq: 1, headSeq: 1, headId: tip };
  const floorStore = createMemoryForumOwnerChainFloorStore({ floors: new Map([[owner, floor]]) });
  const object = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;
  const genesisGrant = signRow("see", { owner, object, accessor: owner, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1);
  const edge = forumRowEdgeContext(
    { completeThrough: time, rows: [], history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] } },
    owner,
    time,
    pub(1),
    floorStore.get(owner),
  );
  assert.equal(verifyForumAuthorityRowAtEdge("see", genesisGrant.record, edge), false);
});

test("memory persist: CAS uses validated first read (fork rejected under honest race)", async () => {
  const keyN = randomOwnerKeyN(50, 199);
  const raceOwner = pub(keyN);
  const store = memoryStoreWithFresh();
  const { r1, r2, rotations } = mintOwnerChainRaceRotations(keyN, time);
  assert.ok(await persistOwnerChainFloor(store, raceOwner, [r1], time));
  const floorR1 = await store.readFresh(raceOwner);
  assert.ok(floorR1);
  const floorR2 = expectedHonestR2Floor(raceOwner, floorR1, r1, r2, time);
  await assertForkPersistLosesRaceAfterHonestAdvance(store, raceOwner, time, r1, r2, rotations, floorR2);
});
