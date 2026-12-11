import assert from "node:assert/strict";
import test from "node:test";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { selectSquadForum, squadForForum, squadForumIds } from "./squad-forum-client-squad";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import { forumAuthorityRowPurpose } from "./identity/forum-authority-purpose";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { seaToPrincipalKey } from "./identity/forum-check";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pub = forumRotationTestPub;
const forum = (ownerKey: number, tail = "a") => `forum_${seaToPrincipalKey(pub(ownerKey))}_${tail.repeat(32)}`;

function sign(kind: AuthorityKind, row: Record<string, unknown>, key: number) {
  const r = { issuedAt: time - 10, ...row, sig: "pending" };
  const p = parseForumAuthority(kind, r);
  assert.ok(p);
  const principal = kind === "object" ? String(row.owner) : p.signer;
  r.sig = ownerSignRow(secret(key), principal, forumAuthorityRowPurpose(kind, p.bytes), p.bytes, pub(key))!;
  return { kind, soul: p.soul, record: r };
}

function snapshot(rows: ForumAuthoritySnapshot["rows"], accounts: ForumAuthoritySnapshot["history"]["accounts"]): ForumAuthoritySnapshot {
  return { completeThrough: time, rows, history: { completeThrough: time, links: [], accounts } };
}

async function selectFromSnapshot(principal: string, snapshot: ForumAuthoritySnapshot) {
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  assert.ok((await authority.refresh(snapshot, time)).ok);
  return selectSquadForum(authority.graph, squadForumIds(snapshot.rows), principal, time);
}

test("enrolled principal without a readable forum has no selection", async () => {
  const owner = pub(1);
  const snap = snapshot([], [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }]);
  assert.equal(await selectFromSnapshot(owner, snap), null);
});

test("member with see/post gets default Squad label", async () => {
  const owner = pub(1);
  const member = pub(2);
  const forumId = forum(1);
  const rows = [
    sign("object", { object: forumId, owner }, 1),
    sign("see", { object: forumId, owner, accessor: member, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1),
    sign("post", { object: forumId, owner, accessor: member, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1),
  ];
  const snap = snapshot(rows, [
    { principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] },
    { principal: member, rotations: [], revocations: [], genesisEpubBindings: [] },
  ]);
  assert.deepEqual(await selectFromSnapshot(member, snap), { forumId, owner, label: "Squad" });
});

test("squad bootstrap leaves object-set slot free", async () => {
  const owner = pub(3);
  const forumId = forum(3, "c");
  const rows = [
    sign("object", { object: forumId, owner }, 3),
    sign("see", { owner, object: forumId, accessor: owner, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 3),
    sign("post", { owner, object: forumId, accessor: owner, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 3),
  ];
  assert.equal(rows.some(row => row.kind === "object-set"), false);
  const snap = snapshot(rows, [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }]);
  assert.deepEqual(await selectFromSnapshot(owner, snap), { forumId, owner, label: "Squad" });
});

test("client-config payload allows null squad for create path", async () => {
  const { squadForumClientConfig } = await import("./squad-forum-client-config");
  const config = squadForumClientConfig("https://s3r.ch", null);
  assert.equal(config.squad, null);
  assert.equal(config.origin, "https://s3r.ch");
  assert.equal(config.config, FORUM_AUTHORITY_CONFIG);
});
test("a task deep link selects only the requested readable forum", async () => {
  const owner = pub(1), reader = pub(2);
  const shared = forum(1, "a"), privateForum = forum(1, "b");
  const rows = [
    sign("object", { object: shared, owner }, 1),
    sign("object", { object: privateForum, owner }, 1),
    sign("see", { object: shared, owner, accessor: reader, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1),
  ];
  const accounts = [owner, reader].map(principal => ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] }));
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, createMemoryForumOwnerChainFloorStore());
  assert.ok((await authority.refresh(snapshot(rows, accounts), time)).ok);
  assert.equal(squadForForum(authority.graph, shared, reader, time)?.forumId, shared);
  assert.equal(squadForForum(authority.graph, privateForum, reader, time), null);
  assert.equal(squadForForum(authority.graph, privateForum, owner, time)?.forumId, privateForum);
});
