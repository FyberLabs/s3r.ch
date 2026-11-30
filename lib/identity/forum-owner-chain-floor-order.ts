import type { ForumOwnerChainFloor } from "./forum-owner-chain";

export function floorsEqual(a: ForumOwnerChainFloor | null | undefined, b: ForumOwnerChainFloor | null | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.minSeq === b.minSeq && a.headSeq === b.headSeq && a.headId === b.headId;
}

/** True when `next` is at or above `prev` on the owner-chain floor (never regresses). */
export function floorNeverRegresses(
  prev: ForumOwnerChainFloor | null | undefined,
  next: ForumOwnerChainFloor,
): boolean {
  if (!prev) return true;
  if (next.minSeq < prev.minSeq) return false;
  if (next.headSeq < prev.headSeq) return false;
  if (next.headSeq === prev.headSeq && next.headId !== prev.headId) return false;
  return true;
}
