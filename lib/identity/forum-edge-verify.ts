import type { ForumAuthoritySnapshot } from "./forum-authority";
import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import {
  ownerChainContext,
  verifyOwnerObjectRecord,
  verifyOwnerPostGrant,
  verifyOwnerRowSignOffFor,
  verifyOwnerSeeGrant,
} from "./forum-owner-chain";
import type { AuthorityKind } from "./forum-authority-records";
import { parseForumAuthority } from "./forum-authority-records";
import { FORUM_OWNER_ROW_PURPOSE } from "./forum-authority-domains";

export type ForumRowEdgeContext = Readonly<{
  at: number;
  rotations: readonly unknown[];
  floor?: ForumOwnerChainFloor | null;
  writerKey: string;
}>;

/** Verify a row at an admission edge: owner chain, stored floor, and signing key === writerKey. */
export function verifyForumAuthorityRowAtEdge(
  kind: AuthorityKind,
  record: Record<string, unknown>,
  ctx: ForumRowEdgeContext,
): boolean {
  const parsed = parseForumAuthority(kind, record);
  if (!parsed || typeof record.sig !== "string") return false;
  if (!ctx.writerKey) return false;
  const chainCtx = ownerChainContext(ctx.at, ctx.floor ?? null);
  const rotations = ctx.rotations;
  const verified = kind === "object" ? verifyOwnerObjectRecord(record, rotations, chainCtx)
    : kind === "see" ? verifyOwnerSeeGrant(record, rotations, chainCtx)
    : kind === "post" ? verifyOwnerPostGrant(record, rotations, chainCtx)
    : kind === "membership" || kind === "object-set" || kind === "cancel"
      ? verifyOwnerRowSignOffFor(parsed.signer, rotations, chainCtx, FORUM_OWNER_ROW_PURPOSE[kind], parsed.bytes, record.sig)
      : null;
  if (!verified?.ok) return false;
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
  return Object.freeze({
    at,
    rotations: rotationsForPrincipal(snapshot, principal),
    floor: floor ?? null,
    writerKey,
  });
}