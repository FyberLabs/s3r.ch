/** Thin SociACL owner-chain surface for forum authority. No parallel crypto here. */
import { parsePrincipalId, type OwnerChainContext } from "sociacl-ids";
import {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  ownerSignOffBytes,
  parseOwnerRotate,
  resolveOwnerChain,
  signWithKeyring,
  normalizeLowS,
  verifyOwnerObjectRecord,
  verifyOwnerSeeGrant,
  verifyOwnerPostGrant,
  verifyOwnerSignOff,
  verifyOwnerRowSignOff,
} from "./sociacl-owner-chain-imports";
import type { AuthenticatedForumHistory } from "./forum-history-adapter";

export {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  ownerSignOffBytes,
  parseOwnerRotate,
  resolveOwnerChain,
  signWithKeyring,
  normalizeLowS,
  verifyOwnerObjectRecord,
  verifyOwnerSeeGrant,
  verifyOwnerPostGrant,
  verifyOwnerSignOff,
  verifyOwnerRowSignOff,
};

export type ForumOwnerChainFloor = Readonly<{ minSeq: number; headId: string }>;

export function ownerChainContext(at: number, floor?: ForumOwnerChainFloor | null): OwnerChainContext {
  const policy = { clockSkewSeconds: 0 };
  if (!floor) return Object.freeze({ now: at, policy });
  return Object.freeze({ now: at, policy, minSeq: floor.minSeq, headId: floor.headId });
}

export function resolveForumOwnerAccount(
  principal: string,
  rotations: readonly unknown[],
  at: number,
  floor?: ForumOwnerChainFloor | null,
) {
  const id = parsePrincipalId(principal);
  if (!id.ok) return Object.freeze({ ok: false as const, reason: id.reason });
  const ctx = ownerChainContext(at, floor);
  const result = resolveOwnerChain(id.value, rotations, ctx);
  if (!result.ok) return Object.freeze({ ok: false as const, reason: result.reason, diagnostics: result.diagnostics });
  const history: AuthenticatedForumHistory = Object.freeze({
    owner: principal,
    evaluatedAt: at,
    rotations: Object.freeze(result.value.rotations.map((r: { seq: number; prevKey: string; nextKey: string; issuedAt: number }) => Object.freeze({
      seq: r.seq, prevKey: r.prevKey, nextKey: r.nextKey, issuedAt: r.issuedAt,
    }))),
  });
  const tip = result.value.rotations.length
    ? ownerRotateId(result.value.rotations[result.value.rotations.length - 1]!)
    : OWNER_CHAIN_GENESIS_PREV_ID;
  const chainFloor: ForumOwnerChainFloor = Object.freeze({
    minSeq: result.value.rotations.length,
    headId: tip,
  });
  return Object.freeze({
    ok: true as const,
    currentKey: result.value.currentKey,
    history,
    floor: chainFloor,
    diagnostics: result.diagnostics,
  });
}

export function verifyOwnerRowSignOffFor(
  principal: string,
  rotations: readonly unknown[],
  ctx: OwnerChainContext,
  purposeKind: string,
  payload: Uint8Array,
  sig: string,
) {
  const id = parsePrincipalId(principal);
  if (!id.ok) return Object.freeze({ ok: false as const, reason: id.reason });
  return verifyOwnerRowSignOff(id.value, rotations, ctx, purposeKind, payload, sig);
}

export function ownerSignRow(
  secret: Uint8Array,
  principal: string,
  purpose: string,
  payload: Uint8Array,
  currentKey: string,
): string | null {
  const p = parsePrincipalId(principal);
  if (!p.ok) return null;
  const built = ownerSignOffBytes(p.value, purpose, payload);
  if (!built.ok) return null;
  const key = parsePrincipalId(currentKey);
  if (!key.ok) return null;
  const signed = signWithKeyring(secret, built.value, key.value);
  if (!signed.ok) return null;
  const low = normalizeLowS(signed.value);
  return low.ok ? low.value : null;
}