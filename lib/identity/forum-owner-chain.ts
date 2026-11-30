/** Thin SociACL owner-chain surface for forum authority. No parallel crypto here. */
import { parsePrincipalId, signWithKeyring, type OwnerChainContext, type OwnerChainFloor } from "sociacl-ids";
import {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  ownerSignOffBytes,
  parseOwnerRotate,
  resolveOwnerChain,
  normalizeLowS,
  advanceOwnerChainFloor,
  verifyOwnerObjectRecord,
  verifyOwnerSeeGrant,
  verifyOwnerPostGrant,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectSetRow,
  verifyOwnerGroupCancel,
  verifyOwnerSignOff,
  verifyOwnerCurrentKeyRowSignOff,
} from "sociacl-ids/owner-chain";
import type { AuthenticatedForumHistory } from "./forum-history-adapter";

export type ForumOwnerChainFloor = OwnerChainFloor;

export {
  parsePrincipalId,
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  ownerSignOffBytes,
  parseOwnerRotate,
  resolveOwnerChain,
  signWithKeyring,
  normalizeLowS,
  advanceOwnerChainFloor,
  verifyOwnerObjectRecord,
  verifyOwnerSeeGrant,
  verifyOwnerPostGrant,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectSetRow,
  verifyOwnerGroupCancel,
  verifyOwnerSignOff,
  verifyOwnerCurrentKeyRowSignOff,
};

export function ownerChainContext(at: number, floor?: ForumOwnerChainFloor | null): OwnerChainContext {
  const policy = { clockSkewSeconds: 0 };
  if (!floor) return Object.freeze({ now: at, policy });
  return Object.freeze({ now: at, policy, minSeq: floor.minSeq, headSeq: floor.headSeq, headId: floor.headId });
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
  const advanced = advanceOwnerChainFloor(floor ?? null, id.value, rotations, ctx);
  if (!advanced.ok) return Object.freeze({ ok: false as const, reason: advanced.reason, diagnostics: result.diagnostics });
  const history: AuthenticatedForumHistory = Object.freeze({
    owner: principal,
    evaluatedAt: at,
    rotations: Object.freeze(result.value.rotations.map(r => Object.freeze({
      seq: r.seq, prevKey: r.prevKey, nextKey: r.nextKey, issuedAt: r.issuedAt,
    }))),
  });
  return Object.freeze({
    ok: true as const,
    currentKey: result.value.currentKey,
    history,
    diagnostics: result.diagnostics,
  });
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