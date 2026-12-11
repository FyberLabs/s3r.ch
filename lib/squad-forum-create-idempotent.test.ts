import assert from "node:assert/strict";
import test from "node:test";
import { createSquadForum, SquadCreateError } from "./squad-forum-create";
import { FORUM_SNAPSHOT_RESPONSE_BYTE_CAP, forumSnapshotResponseBytes } from "./forum-statement-owner-quota";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";

const time = 1_700_000_800;
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pair = (n: number) => {
  const priv = Buffer.from(secret(n)).toString("base64url");
  const pub = forumRotationTestPub(n);
  return { pub, priv, epub: pub, epriv: priv };
};

test("create enforces snapshot capacity and accepts idempotent retries", async () => {
  installTestRuntimeFloorStore();
  const owner = forumRotationTestPub(14);
  const forumId = mintSquadForumId(owner);
  const rows = await squadForumBootstrapRows(pair(14), time, owner, forumId);
  const label = "Retry Squad";
  const snapshot: {
    completeThrough: number;
    rows: Awaited<ReturnType<typeof squadForumBootstrapRows>>;
    history: { completeThrough: number; links: unknown[]; accounts: { principal: string; rotations: []; revocations: []; genesisEpubBindings: [] }[] };
  } = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }],
    },
  };
  const source = {
    async read() {
      return { snapshot: structuredClone(snapshot), fence: "fence" };
    },
    async append(_fence: string, additions: typeof rows) {
      snapshot.rows = [...snapshot.rows, ...additions.map(row => ({ ...row }))];
      return true;
    },
  };
  const body = { version: 1 as const, label, forumId, rows };
  const create = () => createSquadForum({ owner, body, source, clock: () => time });
  snapshot.history.links = [""];
  const overhead = forumSnapshotResponseBytes(forumId, owner, time, snapshot);
  snapshot.history.links = ["a".repeat(FORUM_SNAPSHOT_RESPONSE_BYTE_CAP - overhead)];
  await assert.rejects(create, (error: unknown) => error instanceof SquadCreateError && error.code === "unavailable");
  assert.equal(snapshot.rows.length, 0);
  snapshot.history.links = [];
  await create();
  const second = await create();
  assert.equal(second.label, label);
  assert.equal(second.forumId, forumId);
});