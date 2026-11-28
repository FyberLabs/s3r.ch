import type { ForumAuthoritySnapshot } from "./forum-authority";
import { ownerChainContext, parsePrincipalId, verifyOwnerCurrentKeyRowSignOff } from "./forum-owner-chain";
import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import {
  verifyOwnerObjectRecord,
  verifyOwnerPostGrant,
  verifyOwnerSeeGrant,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectSetRow,
  verifyOwnerGroupCancel,
} from "sociacl-ids/owner-chain";
import type { AuthorityKind } from "./forum-authority-records";
import { forumAuthorityRowPurpose, parseForumAuthority } from "./forum-authority-records";

export type ForumRowEdgeContext = Readonly<{
  at: number;
  rotations: readonly unknown[];
  floor?: ForumOwnerChainFloor | null;
  writerKey: string;
  /** When set, verification must use this chain instead of an empty rotation list. */
  requireRotations?: boolean;
}>;

/** Verify a row at an admission edge: resolved owner chain, floor, and writer key match. */
export function verifyForumAuthorityRowAtEdge(
  kind: AuthorityKind,
  record: Record<string, unknown>,
  ctx: ForumRowEdgeContext,
): boolean {
  const parsed = parseForumAuthority(kind, record);
  if (!parsed || typeof record.sig !== "string") return false;
  if (!ctx.writerKey) return false;
  const writer = parsePrincipalId(ctx.writerKey);
  if (!writer.ok) return false;
  if (ctx.requireRotations !== false && ctx.rotations.length === 0) {
    const floor = ctx.floor;
    if (floor && (floor.minSeq > 0 || floor.headSeq > 0)) return false;
  }
  const chainCtx = ownerChainContext(ctx.at, ctx.floor ?? null);
  const rotations = ctx.rotations;
  const claimed = writer.value;
  const verified = kind === "object" ? verifyOwnerObjectRecord(record, rotations, chainCtx, claimed)
    : kind === "see" ? verifyOwnerSeeGrant(record, rotations, chainCtx, claimed)
    : kind === "post" ? verifyOwnerPostGrant(record, rotations, chainCtx, claimed)
    : kind === "membership" ? verifyOwnerMembershipAssent(record, rotations, chainCtx, claimed)
    : kind === "object-set" ? verifyOwnerObjectSetRow(record, rotations, chainCtx, claimed)
    : kind === "cancel" ? verifyOwnerGroupCancel(record, rotations, chainCtx, claimed)
    : null;
  if (!verified?.ok) {
    const purpose = forumAuthorityRowPurpose(kind);
    const principal = parsePrincipalId(kind === "object" ? String(record.owner) : parsed.signer);
    if (!principal.ok) return false;
    const fallback = verifyOwnerCurrentKeyRowSignOff(
      principal.value, rotations, chainCtx, purpose, parsed.bytes, record.sig, claimed,
    );
    if (!fallback.ok) return false;
    return fallback.value.key === ctx.writerKey;
  }
  return verified.value.key === ctx.writerKey;
}

export function rotationsForPrincipal(snapshot: ForumAuthoritySnapshot, principal: string): readonly unknown[] {
  const accounts = snapshot.history?.accounts;
  if (!Array.isArray(accounts)) return [];
  const match = accounts.find(a => a && typeof a === "object" && (a as { principal?: string }).principal === principal);
  if (!match || typeof match !== "object") return [];
  const rotations = (match as { rotations?: unknown }).rotations;
  return Array.isArray(rotations) ? rotations : [];
}

export function forumRowEdgeContext(
  snapshot: ForumAuthoritySnapshot,
  principal: string,
  at: number,
  writerKey: string,
  floor?: ForumOwnerChainFloor | null,
): ForumRowEdgeContext {
  const rotations = rotationsForPrincipal(snapshot, principal);
  return Object.freeze({
    at,
    rotations,
    floor: floor ?? null,
    writerKey,
    requireRotations: rotations.length > 0,
  });
}