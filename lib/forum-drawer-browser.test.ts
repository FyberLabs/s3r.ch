import assert from "node:assert/strict";
import test from "node:test";
import { parsePrincipalId } from "sociacl-ids";
import { ownerAcceptanceReceiptBytes } from "sociacl-ids/owner-chain";
import { p384 } from "@noble/curves/nist.js";
import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { seaToPrincipalKey } from "./identity/forum-check";
import { mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import type { DrawerRecord } from "./forum-drawer";
import { signDrawerRecordBrowser, verifyDrawerDisplay, verifyDrawerRecordMesh, seaPairSigningSecret } from "./forum-drawer-browser";
import type { SeaPair } from "./identity/sea";
import { createDelegationRuntime } from "./delegation-runtime";
import { createAssignmentJournal } from "./delegation-journal";
import { drawerRecordBytes, DRAWER_OWNER_SIGNOFF_PREFIX, DRAWER_SIGNOFF_PURPOSE, signDrawerOwnerSignOff } from "./forum-drawer-sign";

const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pub = (n: number) => {
  const k = p384.getPublicKey(secret(n), false);
  return Buffer.from(k.slice(1, 49)).toString("base64url") + "." + Buffer.from(k.slice(49)).toString("base64url");
};
const pair = (n: number): SeaPair => ({ pub: pub(n), priv: Buffer.from(secret(n)).toString("base64url"), epub: "axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY.T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU", epriv: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE" });
const owner = pub(1), old = pub(2), at = 1700000060;
const forum = `forum_${seaToPrincipalKey(owner)}_${"1".repeat(32)}`;
const child = `update_${seaToPrincipalKey(owner)}_${"3".repeat(32)}`;

function sign(kind: AuthorityKind, fields: Record<string, unknown>, key = 1) {
  const row = { ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, row)!;
  row.sig = signForumAuthorityRow(kind, row, secret(key), pub(key));
  return { kind, soul: parsed.soul, record: row };
}

function memoryStore() {
  let value: { text: string; etag: string } | null = null, rev = 0;
  return { async read() { return value; }, async compareAndSwap(etag: string | null, text: string) {
    if ((value?.etag ?? null) !== etag) return false; value = { text, etag: String(++rev) }; return true;
  } };
}
function outbox() {
  const documents = new Map<string, string>();
  return { documents, async read(id: string) { return documents.get(id) ?? null; },
    async create(id: string, value: string) { if (!documents.has(id)) documents.set(id, value); } };
}

test("browser signer OSF1 is accepted by publishChild", async () => {
  const rotation = mintOwnerForumRotation({ principal: old, owner: 2, prev: 2, next: 3, at: at - 50, seq: 1 });
  const currentKey = pub(3);
  assert.notEqual(old, currentKey);
  const history = async (time: number): Promise<ForumAuthoritySnapshot["history"]> => ({
    completeThrough: time, links: [], accounts: [
      { principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] },
      { principal: old, rotations: [rotation], revocations: [], genesisEpubBindings: [] },
    ],
  });
  const journal = createAssignmentJournal(memoryStore(), () => at);
  await journal.initialize({ forum, owner, assignee: old, destinations: [child], rows: [
    sign("object", { owner, object: child, issuedAt: at }),
    sign("object", { owner, object: forum, issuedAt: at }),
  ] });
  const runtime = createDelegationRuntime({ journal, config: FORUM_AUTHORITY_CONFIG, clock: () => at, history,
    operationStores: () => ({ inventory: memoryStore(), cancellations: outbox(), grants: outbox() }) });
  await journal.admit(owner, 0, child, [
    sign("object", { owner, object: child, issuedAt: at }),
    sign("post", { owner, object: child, accessor: old, stated: 1, hamState: 1, from: at - 100, until: at + 1000, issuedAt: at - 100 }),
    sign("see", { owner, object: child, accessor: old, stated: 1, hamState: 1, from: at - 100, until: at + 1000, issuedAt: at - 100 }),
  ]);
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
  const snap: ForumAuthoritySnapshot = { completeThrough: at, rows: (await journal.load()).rows, history: await history(at) };
  assert.ok((await authority.refresh(snap, at)).ok);
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId: forum, agent: owner, id: child, writer: old,
    rev: 1, issuedAt: at - 5, stated: 1, body: "browser write", state: "", target: "",
  };
  const browserPair = pair(3);
  const signature = signDrawerRecordBrowser(record, browserPair, currentKey);
  assert.ok(signature);
  assert.ok(signature.startsWith("OSF1:"));
  assert.notEqual(record.writer, currentKey);
  await runtime.publishChild(old, (await journal.load()).revision, record, signature);
  assert.ok(verifyDrawerRecordMesh(record, signature, authority.graph, at, currentKey));
});

test("rotated browser writer uses new key; old key signature is rejected", async () => {
  const rotation = mintOwnerForumRotation({ principal: old, owner: 2, prev: 2, next: 3, at: at - 50, seq: 1 });
  const current = pub(3);
  const snap: ForumAuthoritySnapshot = {
    completeThrough: at,
    rows: [],
    history: { completeThrough: at, links: [], accounts: [
      { principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] },
      { principal: old, rotations: [rotation], revocations: [], genesisEpubBindings: [] },
    ] },
  };
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
  assert.ok((await authority.refresh(snap, at)).ok);
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId: forum, agent: owner, id: child, writer: old,
    rev: 1, issuedAt: at - 1, stated: 1, body: "rotated", state: "", target: "",
  };
  const good = signDrawerOwnerSignOff(secret(3), record, current);
  const stale = signDrawerOwnerSignOff(secret(2), record, old);
  assert.ok(good);
  assert.ok(stale);
  assert.ok(verifyDrawerRecordMesh(record, good, authority.graph, at, current));
  assert.equal(verifyDrawerRecordMesh(record, stale!, authority.graph, at, current), null);
  assert.equal(seaPairSigningSecret(pair(3))?.[47], 3);
});

test("historical drawer display requires a receipt and current authority on the child", async () => {
  const observer = parsePrincipalId(pub(7)), principal = parsePrincipalId(owner);
  assert.ok(observer.ok && principal.ok);
  const audience = "s3rch-drawer-test", atIssued = at - 60, acceptedAt = at - 59;
  const rotation = mintOwnerForumRotation({ at: at - 50 });
  const authority = createTestForumAuthority({ acceptance: { audience, observerKeys: [observer.value] } }, () => at);
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: at, rows: [sign("object", { owner, object: child, issuedAt: at }, 2)],
    history: { completeThrough: at, links: [], accounts: [
      { principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] },
    ] },
  };
  assert.ok((await authority.refresh(snapshot, at)).ok);
  const record: DrawerRecord = { domain: "s3rch-forum-child-v1", kind: "update", forumId: forum, agent: owner, id: child,
    writer: owner, rev: 1, issuedAt: atIssued, stated: 1, body: "prior update", state: "", target: "" };
  const sig = signDrawerOwnerSignOff(secret(1), record, owner);
  assert.ok(sig);
  const bytes = ownerAcceptanceReceiptBytes(audience, principal.value, DRAWER_SIGNOFF_PURPOSE,
    drawerRecordBytes(record), sig.slice(DRAWER_OWNER_SIGNOFF_PREFIX.length), acceptedAt);
  assert.ok(bytes.ok);
  const acceptance = { acceptedAt, observerKey: observer.value,
    sig: Buffer.from(p384.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" })).toString("base64url") };
  assert.equal(verifyDrawerDisplay(record, sig, authority.graph, at, undefined), false);
  assert.equal(verifyDrawerDisplay(record, sig, authority.graph, at, acceptance), true);
  assert.equal(verifyDrawerDisplay({ ...record, rev: 2 }, sig, authority.graph, at, acceptance), false);
  assert.ok((await authority.refresh({ ...snapshot, rows: [] }, at)).ok);
  assert.equal(verifyDrawerDisplay(record, sig, authority.graph, at, acceptance), false);
});
