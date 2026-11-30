import assert from "node:assert/strict";
import test from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { forumAuthorityRowPurpose, parseForumAuthority } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  SQUAD_FORUM_META_TYPE,
} from "./squad-forum-meta";
import { squadForumLabelFromMeta } from "./squad-forum-label";
import { updateSquadForumMeta } from "./squad-forum-meta-update";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { seaToPrincipalKey } from "./identity/forum-check";

const time = 1_700_000_700;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const key = (n: number) => {
  const bytes = p256.getPublicKey(secret(n), false);
  return Buffer.from(bytes.slice(1, 33)).toString("base64url") + "." + Buffer.from(bytes.slice(33)).toString("base64url");
};
const ownedObject = (
  forumId: string,
  owner: string,
  signerN: number,
  at: number,
): ForumAuthoritySnapshot["rows"][number] => {
  const record = { object: forumId, owner, issuedAt: at - 10, sig: "pending" };
  const parsed = parseForumAuthority("object", record);
  assert.ok(parsed);
  const sig = ownerSignRow(
    secret(signerN),
    owner,
    forumAuthorityRowPurpose("object", parsed.bytes),
    parsed.bytes,
    forumRotationTestPub(signerN),
  );
  assert.ok(sig);
  record.sig = sig;
  return { kind: "object", soul: parsed.soul, record };
};

function snapshot(owner: string, rotations: readonly unknown[]) {
  return {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: owner, rotations, revocations: [], genesisEpubBindings: [] }],
    },
  };
}

test("tampered squad meta fails closed to default label", async () => {
  const owner = forumRotationTestPub(5);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"d".repeat(32)}`;
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Original",
    issuedAt: time,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: "OSF1:deadbeef" });
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snapshot(owner, []), time);
  const label = await squadForumLabelFromMeta(forumId, authority.graph, snapshot(owner, []), time, source);
  assert.equal(label, "Squad");
});

test("missing graph meta falls back to default label", async () => {
  const owner = forumRotationTestPub(12);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;
  const source = createHarnessSquadForumMetaGraphSource(new Map());
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snapshot(owner, []), time);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snapshot(owner, []), time, source), "Squad");
});

test("meta naming a foreign owner falls back to default label", async () => {
  const ownerA = forumRotationTestPub(30);
  const ownerC = forumRotationTestPub(31);
  const forumId = mintSquadForumId(ownerA);
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: ownerC,
    label: "Impostor",
    issuedAt: time,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(31), record, ownerC);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  const snap = {
    completeThrough: time,
    rows: [ownedObject(forumId, ownerA, 30, time)],
    history: {
      completeThrough: time,
      links: [],
      accounts: [
        { principal: ownerA, rotations: [], revocations: [], genesisEpubBindings: [] },
        { principal: ownerC, rotations: [], revocations: [], genesisEpubBindings: [] },
      ],
    },
  };
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  assert.equal(authority.graph.ownerOf(forumId, time), ownerA);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Squad");
});

test("retired signing key meta falls back to default label", async () => {
  const principal = forumRotationTestPub(20);
  const currentKey = forumRotationTestPub(21);
  const rotation = mintOwnerForumRotation({ principal, owner: 20, prev: 20, next: 21, at: time - 60, seq: 1 });
  const forumId = `forum_${seaToPrincipalKey(principal)}_${"e".repeat(32)}`;
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "Rotated",
    issuedAt: time - 30,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(20), record, forumRotationTestPub(20));
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  const snap = {
    ...snapshot(principal, [rotation]),
    rows: [ownedObject(forumId, principal, 20, time)],
  };
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Squad");
});

test("meta signed with a retired key is rejected", async () => {
  const principal = forumRotationTestPub(22);
  const rotation = mintOwnerForumRotation({ principal, owner: 22, prev: 22, next: 23, at: time - 20, seq: 1 });
  const forumId = mintSquadForumId(principal);
  const issuedAt = time - 50;
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "Rotated",
    issuedAt,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(22), record, forumRotationTestPub(22));
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  const snap = {
    completeThrough: time,
    rows: [ownedObject(forumId, principal, 23, time)],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  const refreshed = await authority.refresh(snap, time);
  assert.ok(refreshed.ok, refreshed.ok ? "" : refreshed.reason);
  assert.equal(authority.graph.ownerOf(forumId, time), principal);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Squad");
});

test("meta with far-future issuedAt but retired sign-off is rejected", async () => {
  const principal = forumRotationTestPub(26);
  const rotation = mintOwnerForumRotation({ principal, owner: 26, prev: 26, next: 27, at: time - 10, seq: 1 });
  const forumId = mintSquadForumId(principal);
  const snap = {
    completeThrough: time,
    rows: [ownedObject(forumId, principal, 27, time)],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "FarFuture",
    issuedAt: time + 9_999,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(26), record, forumRotationTestPub(26));
  assert.ok(signOff);
  await source.write!({ record, ownerSignOff: signOff });
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Squad");
});

test("verified graph meta survives second reader after simulated restart", async () => {
  const owner = forumRotationTestPub(6);
  const forumId = mintSquadForumId(owner);
  const owned = ownedObject(forumId, owner, 6, time);
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Original",
    issuedAt: time,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(6), record, owner);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const writer = createHarnessSquadForumMetaGraphSource(nodes);
  await writer.write!({ record, ownerSignOff: signOff });
  const reader = createHarnessSquadForumMetaGraphSource(nodes);
  const snap = { ...snapshot(owner, []), rows: [owned] };
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  const label = await squadForumLabelFromMeta(forumId, authority.graph, snap, time, reader);
  assert.equal(label, "Original");
});

test("owner meta re-sign after rotation accepts seq 2 on the server route", async () => {
  const principal = forumRotationTestPub(40);
  const rotation = mintOwnerForumRotation({ principal, owner: 40, prev: 40, next: 41, at: time - 30, seq: 1 });
  const forumId = mintSquadForumId(principal);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  const snap: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [ownedObject(forumId, principal, 41, time)],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  const readSource = {
    async read() {
      return { snapshot: snap, fence: "meta-update-test" };
    },
    async append() {
      return true;
    },
  };
  const record1 = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "Alpha",
    issuedAt: time - 40,
    seq: 1,
    stated: 1,
  });
  assert.ok(record1);
  const sign1 = signSquadForumMetaSignOff(secret(40), record1, forumRotationTestPub(40));
  assert.ok(sign1);
  await source.write!({ record: record1, ownerSignOff: sign1 });
  const record2 = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "Beta",
    issuedAt: time,
    seq: 2,
    stated: 1,
  });
  assert.ok(record2);
  const sign2 = signSquadForumMetaSignOff(secret(41), record2, forumRotationTestPub(41));
  assert.ok(sign2);
  installTestRuntimeFloorStore(createMemoryForumOwnerChainFloorStore());
  const result = await updateSquadForumMeta({
    owner: principal,
    body: {
      version: 1,
      forumId,
      meta: { record: record2, ownerSignOff: sign2 },
    },
    source: readSource,
    metaSource: source,
    clock: () => time,
  });
  assert.equal(result.label, "Beta");
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Beta");
});