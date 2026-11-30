import assert from "node:assert/strict";
import test from "node:test";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import { forumAuthorityRowPurpose } from "./identity/forum-authority-purpose";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { seaToPrincipalKey } from "./identity/forum-check";
import { createHarnessSquadForumMetaGraphSource } from "./squad-forum-meta-graph";
import {
  parseSquadForumMetaRecord,
  signSquadForumMetaSignOff,
  SQUAD_FORUM_META_TYPE,
} from "./squad-forum-meta";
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

function signedMetaSource(forumId: string, owner: string, label: string, key: number, nodes: Map<string, unknown>) {
  const record = parseSquadForumMetaRecord({
    type: SQUAD_FORUM_META_TYPE,
    forumId,
    owner,
    label,
    issuedAt: time - 20,
    seq: 1,
    stated: 1,
  });
  assert.ok(record);
  const ownerSignOff = signSquadForumMetaSignOff(secret(key), record, pub(key));
  assert.ok(ownerSignOff);
  const source = createHarnessSquadForumMetaGraphSource(nodes);
  void source.write!({ record, ownerSignOff });
  return source;
}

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
  const nodes = new Map<string, unknown>();
  const metaSource = signedMetaSource(forumId, owner, label, 1, nodes);
  const { resolveSquadForumForSession } = await import("./squad-forum-client-squad");
  const resolution = await resolveSquadForumForSession(member, snap, time, createMemoryForumOwnerChainFloorStore(), metaSource);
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
  const nodes = new Map<string, unknown>();
  const metaSource = signedMetaSource(forumId, owner, label, 3, nodes);
  const { resolveSquadForumForSession } = await import("./squad-forum-client-squad");
  const second = createHarnessSquadForumMetaGraphSource(nodes);
  const first = await resolveSquadForumForSession(owner, snap, time, createMemoryForumOwnerChainFloorStore(), metaSource);
  const again = await resolveSquadForumForSession(owner, snap, time, createMemoryForumOwnerChainFloorStore(), second);
  assert.equal(first.status, "ready");
  assert.equal(again.status, "ready");
  if (first.status !== "ready" || again.status !== "ready") return;
  assert.equal(first.squad.label, label);
  assert.equal(again.squad.label, label);
});

test("client-config payload allows null squad for create path", async () => {
  const { squadForumClientConfig } = await import("./squad-forum-client-config");
  const config = squadForumClientConfig("https://s3r.ch", null);
  assert.equal(config.squad, null);
  assert.equal(config.origin, "https://s3r.ch");
  assert.equal(config.config, FORUM_AUTHORITY_CONFIG);
});