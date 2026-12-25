import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { parsePrincipalId } from "sociacl-ids";
import { ownerAcceptanceReceiptBytes } from "sociacl-ids/owner-chain";
import type { SeaPair } from "./identity/sea";
import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import { mintOwnerForumRotation, forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import {
  FORUM_RECORD_SIGNOFF_PURPOSE,
  forumRecordSignoffBytes,
  signForumRecordOwnerSignoff,
} from "./identity/forum-record-signoff";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { seaToPrincipalKey } from "./identity/forum-check";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { createRoomChatAdmission, gunChatRow, snapshotRoomChatEnvelope } from "./room-chat-admission";
import { signForumRecord } from "./forum-sign";
import { encodeKey } from "./identity/check";
import { signingKeyFromPubkey } from "./identity/session-keys";

const time = 600;
const audience = "s3rch-room-chat-rotation";
const ownerPub = forumRotationTestPub(1);
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const ownerPair: SeaPair = {
  pub: ownerPub,
  priv: Buffer.from(secret(1)).toString("base64url"),
  epub: "epub",
  epriv: "epriv",
};
const observer = () => {
  const parsed = parsePrincipalId(forumRotationTestPub(7));
  assert.ok(parsed.ok);
  return parsed.value;
};

function signRow(kind: AuthorityKind, fields: Record<string, unknown>, key = 2) {
  const row = { issuedAt: time - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, row);
  if (!parsed) throw new Error("bad row");
  const pubKey = forumRotationTestPub(key);
  return {
    kind,
    soul: parsed.soul,
    record: { ...row, sig: signForumAuthorityRow(kind, row, secret(key), pubKey) },
  };
}

test("room chat receive admits pre-rotation messages with bind and acceptance", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 50 });
  const authority = createTestForumAuthority({ acceptance: { audience, observerKeys: [observer()] } }, () => time);
  const room = `room_${seaToPrincipalKey(ownerPub)}_${"d".repeat(32)}`;
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [
      signRow("object", { owner: ownerPub, object: room }, 2),
      signRow("see", { owner: ownerPub, object: room, accessor: ownerPub, stated: 1, hamState: 1, from: time - 100, until: time + 1000 }, 2),
      signRow("post", { owner: ownerPub, object: room, accessor: ownerPub, stated: 1, hamState: 1, from: time - 100, until: time + 1000 }, 2),
    ],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: ownerPub, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  assert.ok((await authority.refresh(snapshot, time)).ok);

  const issuedAt = time - 60;
  const acceptedAt = time - 59;
  const domain = "s3rch-room-chat/v1";
  const prefix = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ownerPub))).slice(0, 16),
    byte => byte.toString(16).padStart(2, "0"),
  ).join("");
  const payload = {
    id: `s3rch:chat:${prefix}${"e".repeat(64 - prefix.length)}`,
    room,
    author: ownerPub,
    body: "historical",
    ts: issuedAt,
    v: 1 as const,
  };
  const signed = { domain, ...payload };
  const bind = signForumRecordOwnerSignoff(secret(1), signed, ownerPub, ownerPub);
  assert.ok(bind);
  const principal = parsePrincipalId(ownerPub);
  assert.ok(principal.ok);
  const bindPayload = forumRecordSignoffBytes(signed);
  assert.ok(bindPayload);
  const bytes = ownerAcceptanceReceiptBytes(audience, principal.value, FORUM_RECORD_SIGNOFF_PURPOSE, bindPayload!, bind.slice(5), acceptedAt);
  assert.ok(bytes.ok);
  const acceptance = {
    acceptedAt,
    observerKey: observer(),
    sig: Buffer.from(p384.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" })).toString("base64url"),
  };
  const sig = await signForumRecord(signed, ownerPair);
  assert.ok(sig);

  const admission = createRoomChatAdmission({
    graph: authority.graph,
    readerKey: () => signingKeyFromPubkey(forumRotationTestPub(2)),
    clock: () => time,
  });
  const envelope = { ...payload, sig, bind, acceptance };
  const wire = gunChatRow(envelope);
  assert.equal(typeof wire.acceptance, "string");
  assert.equal(snapshotRoomChatEnvelope({ ...wire, acceptance: "x".repeat(513) }), null);
  const queued = snapshotRoomChatEnvelope({ ...wire, _: {} });
  assert.deepEqual(queued?.acceptance, acceptance);
  assert.ok(queued);
  assert.notEqual(queued.acceptance, acceptance);
  assert.ok(Object.isFrozen(queued.acceptance));
  assert.equal(snapshotRoomChatEnvelope({ ...envelope, bind: "x".repeat(134) }), null);
  for (const extra of [{ sig: "x".repeat(129) }, { observerKey: "x".repeat(130) }, { extra: {} }]) {
    assert.equal(snapshotRoomChatEnvelope({ ...envelope, acceptance: { ...acceptance, ...extra } }), null);
  }
  const admitted = await admission.receive({ ...payload, sig, bind, acceptance }, room, encodeKey(payload.id));
  assert.ok(admitted);
  assert.equal(admission.valid(admitted), true);
  assert.deepEqual(admission.readable([admitted], room), [admitted]);
});

test("bind-only chat is readable again after rotation once acceptance is supplied", async () => {
  const composeAt = 490;
  const localOwner = forumRotationTestPub(1);
  const room = `room_${seaToPrincipalKey(localOwner)}_${"f".repeat(32)}`;
  const signAt = (kind: AuthorityKind, fields: Record<string, unknown>, key: number, at: number) => {
    const row = { issuedAt: at - 10, ...fields, sig: "pending" };
    const parsed = parseForumAuthority(kind, row);
    if (!parsed) throw new Error("bad row");
    const pubKey = forumRotationTestPub(key);
    return { kind, soul: parsed.soul, record: { ...row, sig: signForumAuthorityRow(kind, row, secret(key), pubKey) } };
  };
  let now = composeAt;
  const authority = createTestForumAuthority({ acceptance: { audience, observerKeys: [observer()] } }, () => now);
  const baseRows = [
    signAt("object", { owner: localOwner, object: room }, 1, composeAt),
    signAt("see", { owner: localOwner, object: room, accessor: localOwner, stated: 1, hamState: 1, from: composeAt - 100, until: composeAt + 1000 }, 1, composeAt),
    signAt("post", { owner: localOwner, object: room, accessor: localOwner, stated: 1, hamState: 1, from: composeAt - 100, until: composeAt + 1000 }, 1, composeAt),
  ];
  assert.ok((await authority.refresh({
    completeThrough: composeAt,
    rows: baseRows,
    history: { completeThrough: composeAt, links: [], accounts: [{ principal: localOwner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  }, composeAt)).ok);
  const issuedAt = composeAt - 5;
  const domain = "s3rch-room-chat/v1";
  const prefix = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(localOwner))).slice(0, 16),
    byte => byte.toString(16).padStart(2, "0"),
  ).join("");
  const payload = {
    id: `s3rch:chat:${prefix}${"f".repeat(64 - prefix.length)}`,
    room,
    author: localOwner,
    body: "before rotate",
    ts: issuedAt,
    v: 1 as const,
  };
  const signed = { domain, ...payload };
  const bind = signForumRecordOwnerSignoff(secret(1), signed, localOwner, localOwner);
  assert.ok(bind);
  const sig = await signForumRecord(signed, ownerPair);
  assert.ok(sig);
  const admission = createRoomChatAdmission({
    graph: authority.graph,
    readerKey: () => signingKeyFromPubkey(localOwner),
    clock: () => now,
  });
  const stored = await admission.receive({ ...payload, sig, bind }, room, encodeKey(payload.id));
  assert.ok(stored);
  now = 600;
  const rotation = mintOwnerForumRotation({ at: 550 });
  assert.ok((await authority.refresh({
    completeThrough: now,
    rows: [
      signAt("object", { owner: localOwner, object: room }, 2, now),
      signAt("see", { owner: localOwner, object: room, accessor: localOwner, stated: 1, hamState: 1, from: composeAt - 100, until: now + 1000 }, 2, now),
      signAt("post", { owner: localOwner, object: room, accessor: localOwner, stated: 1, hamState: 1, from: composeAt - 100, until: now + 1000 }, 2, now),
    ],
    history: { completeThrough: now, links: [], accounts: [{ principal: localOwner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  }, now)).ok);
  const admissionAfter = createRoomChatAdmission({
    graph: authority.graph,
    readerKey: () => signingKeyFromPubkey(forumRotationTestPub(2)),
    clock: () => now,
  });
  assert.equal(admissionAfter.valid(stored), false);
  const principal = parsePrincipalId(localOwner);
  assert.ok(principal.ok);
  const bindPayload = forumRecordSignoffBytes(signed);
  assert.ok(bindPayload);
  const acceptedAt = 548;
  const bytes = ownerAcceptanceReceiptBytes(audience, principal.value, FORUM_RECORD_SIGNOFF_PURPOSE, bindPayload, bind.slice(5), acceptedAt);
  assert.ok(bytes.ok);
  const acceptance = {
    acceptedAt,
    observerKey: observer(),
    sig: Buffer.from(p384.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" })).toString("base64url"),
  };
  const readmitted = await admissionAfter.receive({ ...payload, sig, bind, acceptance }, room, encodeKey(payload.id));
  assert.ok(readmitted);
  assert.equal(admissionAfter.valid(readmitted), true);
});