import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  squadForumMetaSoul,
  SQUAD_FORUM_META_TYPE,
} from "./squad-forum-meta";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";

const secret = (n: number) => {
  const b = new Uint8Array(32);
  b[31] = n;
  return b;
};

test("meta runtime uses relay peer client, not local radisk getServerGun", () => {
  const runtime = readFileSync(new URL("./squad-forum-meta-runtime.ts", import.meta.url), "utf8");
  assert.doesNotMatch(runtime, /getServerGun/);
  assert.match(runtime, /squadForumMetaPeerGun/);
  const peer = readFileSync(new URL("./squad-forum-meta-peer.ts", import.meta.url), "utf8");
  assert.match(peer, /peers:\s*\[url\]/);
  assert.match(peer, /radisk:\s*false/);
});

test("second runtime instance reads meta through independent graph sources", async () => {
  const owner = forumRotationTestPub(44);
  const forumId = mintSquadForumId(owner);
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label: "Relayed",
    issuedAt: 1_700_000_900,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const signOff = signSquadForumMetaSignOff(secret(44), record, owner);
  assert.ok(signOff);
  const nodes = new Map<string, unknown>();
  const writer = createHarnessSquadForumMetaGraphSource(nodes);
  await writer.write!({ record, ownerSignOff: signOff });
  const reader = createHarnessSquadForumMetaGraphSource(nodes);
  const row = await reader.read(forumId);
  assert.equal(row?.record.label, "Relayed");
  assert.equal(row?.ownerSignOff, signOff);
  assert.equal(squadForumMetaSoul(forumId), `s3rch/forum/${forumId}/meta`);
});