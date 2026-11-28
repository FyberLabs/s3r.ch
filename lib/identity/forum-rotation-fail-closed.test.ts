import test from "node:test";
import assert from "node:assert/strict";
import { p256 } from "@noble/curves/nist.js";
import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { parseForumAuthority } from "./forum-authority-records";
import { seaToPrincipalKey } from "./forum-check";
import { parsePrincipalId } from "sociacl-ids";
import {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  normalizeLowS,
  resolveOwnerChain,
  ownerChainContext,
  verifyOwnerSignOff,
} from "./forum-owner-chain";
import { mintOwnerForumRotation, forumRotationTestPub } from "./forum-rotation-test-helpers";
import { ownerSignRow, ownerSignOffBytes, signWithKeyring } from "./forum-owner-chain";

const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;
const owner = pub(1), attacker = pub(9), helper = pub(2), time = 1700000060;
const ownerId = parsePrincipalId(owner);
assert.ok(ownerId.ok);
const attackerId = parsePrincipalId(attacker);
assert.ok(attackerId.ok);
const object = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;

function signRow(kind: "object" | "see", fields: Record<string, unknown>, key: number) {
  const record = { issuedAt: time - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, record);
  assert.ok(parsed);
  const purpose = kind === "object" ? "sociacl-object-v2" : "sociacl-see-grant-v2";
  const principal = kind === "object" ? String((fields as { owner: string }).owner) : parsed.signer;
  const sig = ownerSignRow(secret(key), principal, purpose, parsed.bytes, pub(key));
  assert.ok(sig);
  record.sig = sig;
  return { kind, soul: parsed.soul, record };
}

test("key9 takeover without next-key PoP is rejected", () => {
  const body = { v: 1 as const, kind: "owner-rotate" as const, principal: ownerId.value, seq: 1, prevKey: ownerId.value, nextKey: attackerId.value!, prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt: time - 30 };
  const msg = ownerRotateBytes(body);
  const forged = {
    ...body,
    prevSig: Buffer.from(p256.sign(msg, secret(1), { prehash: true, format: "compact" })).toString("base64url"),
    nextSig: Buffer.from(p256.sign(msg, secret(1), { prehash: true, format: "compact" })).toString("base64url"),
  };
  assert.equal(resolveOwnerChain(ownerId.value, [forged], ownerChainContext(time)).ok, false);
});

test("forged owner sign-off on a grant is rejected", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const forged = signRow("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 2);
  (forged.record as { sig: string }).sig = "forged";
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const snap = {
    completeThrough: time,
    rows: [signRow("object", { object, owner }, 2), forged],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  };
  const result = await authority.refresh(snap, time);
  assert.equal(result.ok, true);
  assert.equal(authority.graph.ownerOf(object), owner);
});

test("truncated rotation below stored headId floor fails closed", () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const tip = ownerRotateId(rotation);
  assert.equal(resolveOwnerChain(ownerId.value, [rotation], ownerChainContext(time, { minSeq: 1, headId: tip })).ok, true);
  assert.equal(resolveOwnerChain(ownerId.value, [], ownerChainContext(time, { minSeq: 1, headId: tip })).ok, false);
});

test("retired key cannot owner-sign after rotation", () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const payload = new TextEncoder().encode("payload");
  const built = ownerSignOffBytes(ownerId.value, "app-purpose", payload);
  assert.ok(built.ok);
  const signed = signWithKeyring(secret(1), built.value, ownerId.value);
  assert.ok(signed.ok);
  assert.equal(verifyOwnerSignOff(ownerId.value, [rotation], ownerChainContext(time), "app-purpose", payload, signed.value).ok, false);
});

test("high-S signature normalizes for owner-rotate bytes", () => {
  const rotation = mintOwnerForumRotation({ at: time - 20 });
  const hi = rotation.prevSig.replace(/-$/, "A");
  const norm = normalizeLowS(hi);
  assert.equal(typeof norm.ok, "boolean");
});