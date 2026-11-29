import assert from "node:assert/strict";
import test from "node:test";
import { createMemorySquadForumMetaStore, resetSquadForumMetaStoreForTests } from "./squad-forum-meta-store";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  squadForumMetaSoul,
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

test.afterEach(() => resetSquadForumMetaStoreForTests());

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
  const store = createMemorySquadForumMetaStore();
  await store.put(record);
  assert.equal((await store.get(forumId))?.label, label);
});

test("80-character unicode label is accepted", () => {
  const owner = forumRotationTestPub(9);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"b".repeat(32)}`;
  const label = "Σ".repeat(80);
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time,
    stated: 1,
  });
  assert.ok(record);
  assert.equal(record?.label.length, 80);
});