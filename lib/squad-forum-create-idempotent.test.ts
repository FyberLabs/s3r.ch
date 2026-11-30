import assert from "node:assert/strict";
import test from "node:test";
import { createSquadForum, verifySquadBootstrapRows } from "./squad-forum-create";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import { signSquadForumMetaSignOff, SQUAD_FORUM_META_TYPE } from "./squad-forum-meta";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";

const time = 1_700_000_800;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pair = (n: number) => {
  const priv = Buffer.from(secret(n)).toString("base64url");
  const pub = forumRotationTestPub(n);
  return { pub, priv, epub: pub, epriv: priv };
};

test("create retries after meta write when ACL append already committed", async () => {
  installTestRuntimeFloorStore();
  const owner = forumRotationTestPub(14);
  const forumId = mintSquadForumId(owner);
  const rows = await squadForumBootstrapRows(pair(14), time, owner, forumId);
  const label = "Retry Squad";
  const metaRecord = {
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time,
    seq: 1,
    stated: 1 as const,
  };
  const ownerSignOff = signSquadForumMetaSignOff(secret(14), metaRecord, owner);
  assert.ok(ownerSignOff);
  const meta = createHarnessSquadForumMetaGraphSource(new Map());
  const snapshot: {
    completeThrough: number;
    rows: Awaited<ReturnType<typeof squadForumBootstrapRows>>;
    history: { completeThrough: number; links: []; accounts: { principal: string; rotations: []; revocations: []; genesisEpubBindings: [] }[] };
  } = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }],
    },
  };
  let appended = false;
  const source = {
    async read() {
      const snap = structuredClone(snapshot);
      if (appended) {
        snap.rows = [...rows.map(row => ({ ...row }))];
      }
      return { snapshot: snap, fence: "fence" };
    },
    async append() {
      appended = true;
      return true;
    },
  };
  const body = { version: 1 as const, label, forumId, rows, meta: { record: metaRecord, ownerSignOff } };
  await createSquadForum({ owner, body, source, clock: () => time, metaSource: meta });
  const second = await createSquadForum({ owner, body, source, clock: () => time, metaSource: meta });
  assert.equal(second.label, label);
  assert.equal((await meta.read(forumId))?.record.label, label);
});