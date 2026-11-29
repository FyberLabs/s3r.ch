import assert from "node:assert/strict";
import test from "node:test";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  SQUAD_FORUM_META_TYPE,
} from "./squad-forum-meta";
import { squadForumLabelFromMeta } from "./squad-forum-label";
import { seaToPrincipalKey } from "./identity/forum-check";

const time = 1_700_000_700;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };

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
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(20), record, forumRotationTestPub(20));
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  const snap = snapshot(principal, [rotation]);
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  assert.equal(await squadForumLabelFromMeta(forumId, authority.graph, snap, time, source), "Squad");
});

test("verified graph meta survives second reader after simulated restart", async () => {
  const owner = forumRotationTestPub(6);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"f".repeat(32)}`;
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Original",
    issuedAt: time,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(6), record, owner);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const writer = createHarnessSquadForumMetaGraphSource(nodes);
  await writer.write!({ record, ownerSignOff: signOff });
  const reader = createHarnessSquadForumMetaGraphSource(nodes);
  const snap = snapshot(owner, []);
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  await authority.refresh(snap, time);
  const label = await squadForumLabelFromMeta(forumId, authority.graph, snap, time, reader);
  assert.equal(label, "Original");
});