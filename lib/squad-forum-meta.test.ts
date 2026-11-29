import assert from "node:assert/strict";
import test from "node:test";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  squadForumMetaSoul,
  squadLabelWithinCap,
  SQUAD_FORUM_META_TYPE,
  verifySquadForumMetaSignOff,
} from "./squad-forum-meta";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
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
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(8), record, owner);
  assert.ok(signOff);
  const verified = verifySquadForumMetaSignOff(signOff, record, [], time, owner);
  assert.equal(verified?.label, label);
  assert.equal(squadForumMetaSoul(forumId), `s3rch/forum/${forumId}/meta`);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  await source.write!({ record, ownerSignOff: signOff });
  assert.equal((await source.read(forumId))?.record.label, label);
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
    stated: 1,
  }));
  assert.equal([...okLabel].length, 80);
  assert.ok(!squadLabelWithinCap("Σ".repeat(81)));
  assert.ok(squadLabelWithinCap("😀".repeat(80)));
  assert.equal([..."😀".repeat(80)].length, 80);
});