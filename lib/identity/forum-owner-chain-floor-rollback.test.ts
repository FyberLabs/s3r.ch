import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore, persistOwnerChainFloor } from "./forum-owner-chain-floor";
import { createGunBackedForumOwnerChainFloorStore, createMemoryGunFloorMirror } from "./forum-owner-chain-floor-gun";
import { createLocalFileForumOwnerChainFloorStore } from "./forum-owner-chain-floor-local";
import { createPostgresForumOwnerChainFloorStore, connectForumOwnerChainFloorPool } from "./forum-owner-chain-floor-pg";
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
  record.sig = ownerSignRow(secret(key), principal, forumAuthorityRowPurpose(kind), parsed.bytes, pub(key))!;
  return { kind, soul: parsed.soul, record };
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

function gunStore() {
  const dir = mkdtempSync(join(tmpdir(), "s3r-floor-"));
  const local = createLocalFileForumOwnerChainFloorStore(join(dir, "floors.json"));
  const gun = createMemoryGunFloorMirror();
  const store = createGunBackedForumOwnerChainFloorStore(local, gun, { clock: () => time });
  return { dir, store, gun };
}

test("gun mirror: rolled-back copy never lowers local high-water", async () => {
  const { dir, store, gun } = gunStore();
  try {
    const rotation = mintOwnerForumRotation({ at: time - 30 });
    store.noteOwnerRotations!(owner, [rotation], time);
    const tip = ownerRotateId(rotation);
    const next = { minSeq: 1, headSeq: 1, headId: tip };
    assert.ok(await persistOwnerChainFloor(store, owner, [rotation], time));
    assert.deepEqual(store.get(owner), next);
    gun.floors.set(owner, { minSeq: 0, headSeq: 0, headId: "0".repeat(64) });
    assert.deepEqual(store.get(owner), next);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gun mirror: valid remote floor hydrates when local is empty", async () => {
  const { dir, store, gun } = gunStore();
  try {
    const rotation = mintOwnerForumRotation({ at: time - 30, seq: 1 });
    store.noteOwnerRotations!(owner, [rotation], time);
    const tip = ownerRotateId(rotation);
    const remote = { minSeq: 1, headSeq: 1, headId: tip };
    gun.floors.set(owner, remote);
    assert.deepEqual(store.get(owner), remote);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gun mirror: forged remote headId is ignored", async () => {
  const { dir, store, gun } = gunStore();
  try {
    const rotation = mintOwnerForumRotation({ at: time - 30 });
    store.noteOwnerRotations!(owner, [rotation], time);
    const tip = ownerRotateId(rotation);
    const next = { minSeq: 1, headSeq: 1, headId: tip };
    assert.ok(await persistOwnerChainFloor(store, owner, [rotation], time));
    gun.floors.set(owner, { minSeq: 1, headSeq: 2, headId: "f".repeat(64) });
    assert.deepEqual(store.get(owner), next);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const pgUrl = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL?.trim();

test("postgres store: truncated rotation fails closed", { skip: !pgUrl && !process.env.CI, todo: "Set S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL locally to exercise Postgres" }, async () => {
  if (!pgUrl) return;
  const pool = await connectForumOwnerChainFloorPool(pgUrl);
  const store = createPostgresForumOwnerChainFloorStore(pool);
  await store.ready;
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const object = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;
  const snap = {
    completeThrough: time,
    rows: [signRow("object", { object, owner }, 2)],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  };
  const a = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, store);
  assert.ok((await a.refresh(snap, time)).ok);
  const b = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, store);
  assert.equal((await b.refresh({
    ...snap,
    history: { ...snap.history, accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  }, time)).ok, false);
  await pool.end();
});

test("postgres store: concurrent CAS advances keep monotonic floor", { skip: !pgUrl && !process.env.CI, todo: "Set S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL locally to exercise Postgres" }, async () => {
  if (!pgUrl) return;
  const pool = await connectForumOwnerChainFloorPool(pgUrl);
  const store = createPostgresForumOwnerChainFloorStore(pool);
  await store.ready;
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const tip = ownerRotateId(rotation);
  const next = { minSeq: 1, headSeq: 1, headId: tip };
  const [a, b] = await Promise.all([store.advance(owner, null, next), store.advance(owner, null, next)]);
  assert.equal(a !== b, true);
  assert.equal(a || b, true);
  assert.deepEqual(store.get(owner), next);
  const stale = await store.advance(owner, null, next);
  assert.equal(stale, false);
  await pool.end();
});