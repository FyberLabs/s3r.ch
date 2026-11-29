import assert from "node:assert/strict";
import test from "node:test";
import { SQUAD_CREATE_BODY_BYTE_CAP } from "./squad-create-request-body";
import { createSquadForumHandler } from "./squad-forum-create";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";
import { mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;
const pair = (n: number) => ({
  pub: pub(n),
  priv: Buffer.from(secret(n)).toString("base64url"),
  epub: pub(n),
  epriv: Buffer.from(secret(n)).toString("base64url"),
});
const owner = forumRotationTestPub(3);

test("create handler returns 413 when body exceeds byte cap", async () => {
  installTestRuntimeFloorStore();
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  };
  const source = {
    async read() { return { snapshot: structuredClone(snapshot), fence: "fence" }; },
    async append() { return true; },
  };
  const handler = createSquadForumHandler(async () => ({ key: owner }), source, () => time);
  const over = SQUAD_CREATE_BODY_BYTE_CAP + 1;
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": String(over) },
    body: JSON.stringify({ version: 1, label: "x", forumId: mintSquadForumId(owner), rows: [] }),
  }));
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "too-large" });
});

test("create handler returns 400 for invalid JSON body under cap", async () => {
  installTestRuntimeFloorStore();
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  };
  const source = {
    async read() { return { snapshot: structuredClone(snapshot), fence: "fence" }; },
    async append() { return true; },
  };
  const handler = createSquadForumHandler(async () => ({ key: owner }), source, () => time);
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "request" });
});

test("rotated owner A→B create panel flow returns 201 with rows naming A", async () => {
  installTestRuntimeFloorStore();
  const principal = pub(1);
  const currentKey = pub(2);
  const rotation = mintOwnerForumRotation({ principal, owner: 1, prev: 1, next: 2, at: time - 60, seq: 1 });
  const forumId = mintSquadForumId(principal, "c".repeat(32));
  const rows = await squadForumBootstrapRows(pair(2), time, principal, forumId);
  assert.ok(rows.every(row => {
    const record = row.record as { owner?: string; accessor?: string };
    return record.owner === principal && (record.accessor === undefined || record.accessor === principal);
  }));
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  let held = structuredClone(snapshot);
  const source = {
    async read() { return { snapshot: structuredClone(held), fence: "fence" }; },
    async append(_fence: string, additions: typeof rows) {
      held = { ...held, rows: [...held.rows, ...additions] };
      return true;
    },
  };
  const handler = createSquadForumHandler(async () => ({ key: currentKey }), source, () => time);
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, label: "Rotated", forumId, rows }),
  }));
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.squad.owner, principal);
  assert.equal(body.squad.forumId, forumId);
  const objectRow = rows.find(row => row.kind === "object");
  assert.ok(objectRow && typeof objectRow.record === "object" && objectRow.record && "owner" in objectRow.record);
  assert.equal(String((objectRow.record as { owner: string }).owner), principal);
});