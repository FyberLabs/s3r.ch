import assert from "node:assert/strict";
import test from "node:test";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  SQUAD_FORUM_META_PURPOSE,
  squadForumMetaBytes,
  squadForumMetaSoul,
  squadLabelWithinCap,
  SQUAD_FORUM_META_TYPE,
  verifySquadForumMetaSignOff,
} from "./squad-forum-meta";
import { parsePrincipalId } from "sociacl-ids";
import { ownerChainContext, verifyOwnerSignOff } from "./identity/forum-owner-chain";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { seaToPrincipalKey } from "./identity/forum-check";

const secret = (n: number) => {
  const b = new Uint8Array(32);
  b[31] = n;
  return b;
};
const time = 1_700_000_500;

test("squad forum meta soul and unicode label round-trip", async () => {
  const owner = forumRotationTestPub(8);
  const forumId = mintSquadForumId(owner);
  const label = "Équipe de recherche — groupe principal du projet α";
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(8), record, owner);
  assert.ok(signOff);
  const verified = verifySquadForumMetaSignOff(signOff, record, [], time);
  assert.equal(verified?.label, label);
  assert.equal(squadForumMetaSoul(forumId), `s3rch/forum/${forumId}/meta`);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  assert.equal((await source.read(forumId))?.record.label, label);
});

test("meta sign-off verifies against owner chain at issuedAt after rotation", () => {
  const principal = forumRotationTestPub(24);
  const rotation = mintOwnerForumRotation({ principal, owner: 24, prev: 24, next: 25, at: time - 20, seq: 1 });
  const forumId = mintSquadForumId(principal);
  const issuedAt = time - 50;
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner: principal,
    label: "Still valid",
    issuedAt,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(24), record, forumRotationTestPub(24));
  assert.ok(signOff);
  const ownerId = parsePrincipalId(principal);
  assert.ok(ownerId.ok);
  const signature = signOff.slice("OSF1:".length);
  assert.equal(verifySquadForumMetaSignOff(signOff, record, [rotation], issuedAt)?.label, "Still valid");
  const reissued = parseSquadForumMetaRecord({ ...record, issuedAt: time, label: "Re-signed", seq: 2 });
  assert.ok(reissued);
  const resigned = signSquadForumMetaSignOff(secret(25), reissued, forumRotationTestPub(25));
  assert.ok(resigned);
  assert.equal(verifySquadForumMetaSignOff(resigned, reissued, [rotation], time)?.label, "Re-signed");
});

test("seq-1 replay cannot hide a durable seq-2 name in a fresh reader", async () => {
  const owner = forumRotationTestPub(14);
  const forumId = mintSquadForumId(owner);
  const nodes = new Map<string, unknown>();
  const writer = createHarnessSquadForumMetaGraphSource(nodes);
  const reader = createHarnessSquadForumMetaGraphSource(nodes);
  const record1 = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Legit",
    issuedAt: time,
    seq: 1,
    stated: 1,
  });
  const record2 = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Two",
    issuedAt: time + 1,
    seq: 2,
    stated: 1,
  });
  assert.ok(record1 && record2);
  const sign1 = signSquadForumMetaSignOff(secret(14), record1, owner);
  const sign2 = signSquadForumMetaSignOff(secret(14), record2, owner);
  assert.ok(sign1 && sign2);
  await writer.write!({ record: record1, ownerSignOff: sign1 });
  await writer.write!({ record: record2, ownerSignOff: sign2 });
  assert.equal((await reader.read(forumId))?.record.label, "Two");
  await writer.write!({ record: record1, ownerSignOff: sign1 });
  assert.equal((await reader.read(forumId))?.record.label, "Two");
});

test("80 code-point label is accepted; UTF-16 surrogate pairs count as two", () => {
  const owner = forumRotationTestPub(9);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"b".repeat(32)}`;
  const okLabel = "Σ".repeat(80);
  assert.ok(parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: okLabel,
    issuedAt: time,
    seq: 1,
    stated: 1,
  }));
  assert.equal([...okLabel].length, 80);
  assert.ok(!squadLabelWithinCap("Σ".repeat(81)));
  assert.ok(squadLabelWithinCap("😀".repeat(80)));
  assert.equal([..."😀".repeat(80)].length, 80);
});