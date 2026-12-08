import { createTestForumAuthority } from "./forum-authority.test-helpers";
import test from "node:test";
import assert from "node:assert/strict";
import { p256 } from "@noble/curves/nist.js";
import {  FORUM_AUTHORITY_CONFIG } from "./forum-authority";
import { forumAuthorityRowPurpose, parseForumAuthority } from "./forum-authority-records";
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
function fixturePrincipal(key: string) {
  const id = parsePrincipalId(key);
  assert.ok(id.ok);
  return id.value;
}
const object = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;

function signRow(kind: "object" | "see", fields: Record<string, unknown>, key: number) {
  const record = { issuedAt: time - 10, ...fields, sig: "pending" };
  const parsed = parseForumAuthority(kind, record);
  assert.ok(parsed);
  const principal = kind === "object" ? String((fields as { owner: string }).owner) : parsed.signer;
  const sig = ownerSignRow(secret(key), principal, forumAuthorityRowPurpose(kind, parsed.bytes), parsed.bytes, pub(key));
  assert.ok(sig);
  record.sig = sig;
  return { kind, soul: parsed.soul, record };
}

test("key9 takeover without next-key PoP is rejected", () => {
  const ownerId = fixturePrincipal(owner);
  const attackerId = fixturePrincipal(attacker);
  const body = { v: 1 as const, kind: "owner-rotate" as const, principal: ownerId, seq: 1, prevKey: ownerId, nextKey: attackerId, prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt: time - 30 };
  const msg = ownerRotateBytes(body);
  const forged = {
    ...body,
    prevSig: Buffer.from(p256.sign(msg, secret(1), { prehash: true, format: "compact" })).toString("base64url"),
    nextSig: Buffer.from(p256.sign(msg, secret(1), { prehash: true, format: "compact" })).toString("base64url"),
  };
  assert.equal(resolveOwnerChain(ownerId, [forged], ownerChainContext(time)).ok, false);
});

test("forged owner sign-off on a grant is rejected", async () => {
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const forged = signRow("see", { owner, object, accessor: helper, stated: 1, hamState: 1, from: time - 1, until: time + 100 }, 2);
  (forged.record as { sig: string }).sig = "forged";
  const authority = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time);
  const snap = {
    completeThrough: time,
    rows: [signRow("object", { object, owner }, 2), forged],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  };
  const result = await authority.refresh(snap, time);
  assert.equal(result.ok, true);
  assert.equal(authority.graph.ownerOf(object, time), owner);
  const { checkForumSee } = await import("./check");
  assert.equal(checkForumSee(authority.graph, object, helper, time).allowed, false);
});

test("truncated rotation below stored headId floor fails closed", async () => {
  const ownerId = fixturePrincipal(owner);
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const tip = ownerRotateId(rotation);
  const floor = { minSeq: 1, headSeq: 1, headId: tip };
  assert.equal(resolveOwnerChain(ownerId, [rotation], ownerChainContext(time, floor)).ok, true);
  assert.equal(resolveOwnerChain(ownerId, [], ownerChainContext(time, floor)).ok, false);
  const { createMemoryForumOwnerChainFloorStore } = await import("./forum-owner-chain-floor");
  const floorStore = createMemoryForumOwnerChainFloorStore();
  const liveObject = signRow("object", { object, owner }, 2);
  const snap = {
    completeThrough: time,
    rows: [liveObject],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [rotation], revocations: [], genesisEpubBindings: [] }] },
  };
  const full = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, floorStore);
  assert.ok((await full.refresh(snap, time)).ok);
  const truncated = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => time, floorStore);
  assert.equal((await truncated.refresh({ ...snap, history: { ...snap.history, accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] } }, time)).ok, false);
});

test("retired key cannot owner-sign after rotation", () => {
  const ownerId = fixturePrincipal(owner);
  const rotation = mintOwnerForumRotation({ at: time - 30 });
  const payload = new TextEncoder().encode("payload");
  const built = ownerSignOffBytes(ownerId, "app-purpose", payload);
  assert.ok(built.ok);
  const signed = signWithKeyring(secret(1), built.value, ownerId);
  assert.ok(signed.ok);
  assert.equal(verifyOwnerSignOff(ownerId, [rotation], ownerChainContext(time), "app-purpose", payload, signed.value).ok, false);
});

test("high-S grant signatures fail closed and low-S verify accepts", async () => {
  const ownerId = fixturePrincipal(owner);
  const rotation = mintOwnerForumRotation({ at: time - 20 });
  const parsed = parseForumAuthority("see", { owner, object, accessor: helper, stated: 1, hamState: 1,
    from: time - 1, until: time + 100, issuedAt: time - 10, sig: "pending" })!;
  const msg = ownerSignOffBytes(ownerId, forumAuthorityRowPurpose("see", parsed.bytes), parsed.bytes);
  assert.ok(msg.ok);
  const high = Buffer.from(p256.sign(msg.value, secret(2), { prehash: true, lowS: false, format: "compact" })).toString("base64url");
  const low = normalizeLowS(high);
  assert.ok(low.ok);
  const currentKey = parsePrincipalId(pub(2));
  assert.ok(currentKey.ok);
  const { verifyOwnerSeeGrant } = await import("./forum-owner-chain");
  const ctx = ownerChainContext(time);
  const seeRow = { owner, object, accessor: helper, stated: 1, hamState: 1, from: time - 1, until: time + 100, issuedAt: time - 10, sig: high };
  const seeLow = { ...seeRow, sig: low.value! };
  assert.equal(verifyOwnerSeeGrant(seeRow, [rotation], ctx, currentKey.value).ok, false);
  assert.equal(verifyOwnerSeeGrant(seeLow, [rotation], ctx, currentKey.value).ok, true);
});