import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { parsePrincipalId } from "sociacl-ids";
import { ownerAcceptanceReceiptBytes } from "sociacl-ids/owner-chain";
import { createTestForumAuthority } from "./forum-authority.test-helpers";
import { mintOwnerForumRotation, forumRotationTestPub } from "./forum-rotation-test-helpers";
import {
  FORUM_RECORD_SIGNOFF_PURPOSE,
  forumRecordSignoffBytes,
  signForumRecordOwnerSignoff,
} from "./forum-record-signoff";
import { resolvePrincipalContentSigningKey, principalContentRequiresAcceptance } from "./forum-principal-content";
import type { ForumAuthoritySnapshot } from "./forum-authority";
import type { AuthorityKind } from "./forum-authority-records";
import { parseForumAuthority } from "./forum-authority-records";
import { signForumAuthorityRow } from "./forum-authority-sign";
import { seaToPrincipalKey } from "./forum-check";

const time = 500;
const owner = forumRotationTestPub(1);
const next = forumRotationTestPub(2);
const observerParsed = parsePrincipalId(forumRotationTestPub(7));
const observer = observerParsed.ok ? observerParsed.value : (() => { throw new Error("observer"); })();
const audience = "s3rch-content-test";
const secret = (n: number) => { const b = new Uint8Array(48); b[47] = n; return b; };
const pub = (n: number) => {
  const k = p384.getPublicKey(secret(n), false);
  return Buffer.from(k.slice(1, 49)).toString("base64url") + "." + Buffer.from(k.slice(49)).toString("base64url");
};
function sign(kind: AuthorityKind, fields: Record<string, unknown>, key = 1) {
  const row = { ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, row);
  if (!parsed) throw new Error("bad row");
  return { kind, soul: parsed.soul, record: { ...fields, sig: signForumAuthorityRow(kind, row, secret(key), pub(key)) } };
}

function observedAcceptance(
  principal: ReturnType<typeof parsePrincipalId> & { ok: true },
  purpose: string,
  payload: Uint8Array,
  signature: string,
  acceptedAt: number,
) {
  const bytes = ownerAcceptanceReceiptBytes(audience, principal.value, purpose, payload, signature, acceptedAt);
  assert.ok(bytes.ok);
  return {
    acceptedAt,
    observerKey: observer,
    sig: Buffer.from(p384.sign(bytes.value, secret(7), { prehash: true, lowS: true, format: "compact" })).toString("base64url"),
  };
}

test("pre-rotation forum content verifies with owner bind and acceptance receipt", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 50 });
  const authority = createTestForumAuthority({ acceptance: { audience, observerKeys: [observer] } }, () => time);
  const object = `stmt_${seaToPrincipalKey(owner)}_${"a".repeat(32)}`;
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [sign("object", { owner, object, issuedAt: time }, 2)],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  assert.ok((await authority.refresh(snapshot, time)).ok);
  const issuedAt = time - 60;
  const acceptedAt = time - 59;
  const record = { domain: "s3rch-room-chat/v1", id: "s3rch:chat:" + "b".repeat(64), room: "room_x", author: owner, body: "hello", ts: issuedAt, v: 1 as const };
  const bind = signForumRecordOwnerSignoff(secret(1), record, owner, owner);
  assert.ok(bind);
  const ownerSig = bind.slice("OSF1:".length);
  const principal = parsePrincipalId(owner);
  assert.ok(principal.ok);
  const payload = forumRecordSignoffBytes(record);
  assert.ok(payload);
  const acceptance = observedAcceptance(principal, FORUM_RECORD_SIGNOFF_PURPOSE, payload, ownerSig, acceptedAt);
  assert.equal(authority.graph.writerKey(owner, issuedAt, time), null);
  assert.equal(principalContentRequiresAcceptance(authority.graph, owner, issuedAt, time), true);
  const key = resolvePrincipalContentSigningKey(authority.graph, owner, issuedAt, time, record, { bind, acceptance });
  assert.ok(key);
  assert.notEqual(key, next);
});

test("backdated acceptance after rotation does not authenticate retired-key content", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const authority = createTestForumAuthority({ acceptance: { audience, observerKeys: [observer] } }, () => time);
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: {
      completeThrough: time,
      links: [],
      accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
  assert.ok((await authority.refresh(snapshot, time)).ok);
  const issuedAt = time - 60;
  const record = { domain: "s3rch-room-chat/v1", id: "s3rch:chat:" + "c".repeat(64), room: "room_y", author: owner, body: "late", ts: issuedAt, v: 1 as const };
  const bind = signForumRecordOwnerSignoff(secret(1), record, owner, owner);
  assert.ok(bind);
  const principal = parsePrincipalId(owner);
  assert.ok(principal.ok);
  const payload = forumRecordSignoffBytes(record)!;
  const acceptance = observedAcceptance(principal, FORUM_RECORD_SIGNOFF_PURPOSE, payload, bind.slice(5), time - 20);
  assert.equal(resolvePrincipalContentSigningKey(authority.graph, owner, issuedAt, time, record, { bind, acceptance }), null);
});