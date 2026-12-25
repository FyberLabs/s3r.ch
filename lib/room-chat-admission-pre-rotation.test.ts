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
import { createRoomChatAdmission } from "./room-chat-admission";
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
  const admitted = await admission.receive({ ...payload, sig, bind, acceptance }, room, encodeKey(payload.id));
  assert.ok(admitted);
  assert.equal(admission.valid(admitted), true);
  assert.deepEqual(admission.readable([admitted], room), [admitted]);
});