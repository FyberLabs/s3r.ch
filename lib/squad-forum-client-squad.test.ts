import assert from "node:assert/strict";
import test from "node:test";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import { forumAuthorityRowPurpose } from "./identity/forum-authority-purpose";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { seaToPrincipalKey } from "./identity/forum-check";
import {
  createMemorySquadForumMetaStore,
  registerSquadForumMetaStore,
  resetSquadForumMetaStoreForTests,
} from "./squad-forum-meta-store";
import { SQUAD_FORUM_META_TYPE } from "./squad-forum-meta";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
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

test.beforeEach(() => {
  resetSquadForumMetaStoreForTests();
  registerSquadForumMetaStore(createMemorySquadForumMetaStore());
});

test("resolveSquadForumForSession: enrolled user without forum gets create", async () => {
  const owner = pub(1);
  const { resolveSquadForumForSession } = await import("./squad-forum-client-squad");
  const snap = snapshot([], [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }]);
  const resolution = await resolveSquadForumForSession(owner, snap, time, createMemoryForumOwnerChainFloorStore());
  assert.deepEqual(resolution, { status: "create", squad: null });
});

test("resolveSquadForumForSession: member with see/post gets owner squad label from meta", async () => {
  const owner = pub(1);
  const member = pub(2);
  const forumId = forum(1);
  const label = "Équipe de recherche — groupe principal du projet";
  const rows = [
    sign("object", { object: forumId, owner }, 1),
    sign("see", { object: forumId, owner, accessor: member, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1),
    sign("post", { object: forumId, owner, accessor: member, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 1),
  ];
  const snap = snapshot(rows, [
    { principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] },
    { principal: member, rotations: [], revocations: [], genesisEpubBindings: [] },
  ]);
  await registerSquadForumMetaStore(createMemorySquadForumMetaStore());
  const { getSquadForumMetaStore } = await import("./squad-forum-meta-store");
  await getSquadForumMetaStore().put({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time - 20,
    stated: 1,
  });
  const { resolveSquadForumForSession } = await import("./squad-forum-client-squad");
  const resolution = await resolveSquadForumForSession(member, snap, time, createMemoryForumOwnerChainFloorStore());
  assert.equal(resolution.status, "ready");
  if (resolution.status !== "ready") return;
  assert.equal(resolution.squad.forumId, forumId);
  assert.equal(resolution.squad.owner, owner);
  assert.equal(resolution.squad.label, label);
});

test("squad bootstrap leaves object-set slot free while meta carries the label", async () => {
  const owner = pub(3);
  const forumId = forum(3, "c");
  const label = "Night Owls";
  const rows = [
    sign("object", { object: forumId, owner }, 3),
    sign("see", { owner, object: forumId, accessor: owner, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 3),
    sign("post", { owner, object: forumId, accessor: owner, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 3),
  ];
  assert.equal(rows.some(row => row.kind === "object-set"), false);
  const snap = snapshot(rows, [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }]);
  const { getSquadForumMetaStore } = await import("./squad-forum-meta-store");
  await getSquadForumMetaStore().put({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time - 5,
    stated: 1,
  });
  const { resolveSquadForumForSession } = await import("./squad-forum-client-squad");
  const first = await resolveSquadForumForSession(owner, snap, time, createMemoryForumOwnerChainFloorStore());
  const second = await resolveSquadForumForSession(owner, snap, time, createMemoryForumOwnerChainFloorStore());
  assert.equal(first.status, "ready");
  assert.equal(second.status, "ready");
  if (first.status !== "ready" || second.status !== "ready") return;
  assert.equal(first.squad.label, label);
  assert.equal(second.squad.label, label);
});

test("client-config payload allows null squad for create path", async () => {
  const { squadForumClientConfig } = await import("./squad-forum-client-config");
  const config = squadForumClientConfig("https://s3r.ch", null);
  assert.equal(config.squad, null);
  assert.equal(config.origin, "https://s3r.ch");
  assert.equal(config.config, FORUM_AUTHORITY_CONFIG);
});