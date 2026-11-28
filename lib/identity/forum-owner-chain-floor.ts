import { OWNER_CHAIN_GENESIS_PREV_ID, ownerRotateId, parseOwnerRotate } from "./forum-owner-chain";
import type { ForumOwnerChainFloor } from "./forum-owner-chain";

export function chainContainsHeadAtSeq(
  rotations: readonly unknown[],
  seq: number,
  headId: string,
): boolean {
  if (!Number.isInteger(seq) || seq < 0) return false;
  if (seq === 0) return headId === OWNER_CHAIN_GENESIS_PREV_ID;
  if (rotations.length < seq) return false;
  const row = parseOwnerRotate(rotations[seq - 1]);
  if (!row.ok) return false;
  return ownerRotateId(row.value) === headId;
}

export interface ForumOwnerChainFloorStore {
  get(principal: string): ForumOwnerChainFloor | undefined;
  hasKnown(principal: string): boolean;
  admit(principal: string, floor: ForumOwnerChainFloor, rotations: readonly unknown[]): boolean;
  requireFloor(principal: string): boolean;
}

export function createMemoryForumOwnerChainFloorStore(
  initial?: Readonly<{
    floors?: ReadonlyMap<string, ForumOwnerChainFloor>;
    known?: ReadonlySet<string>;
  }>,
): ForumOwnerChainFloorStore {
  const floors = new Map<string, ForumOwnerChainFloor>(initial?.floors);
  const known = new Set<string>(initial?.known);
  return {
    get: principal => floors.get(principal),
    hasKnown: principal => known.has(principal),
    requireFloor: principal => known.has(principal) && !floors.has(principal),
    admit(principal, floor, rotations) {
      if (!chainContainsHeadAtSeq(rotations, floor.minSeq, floor.headId)) return false;
      known.add(principal);
      const prev = floors.get(principal);
      if (!prev) {
        floors.set(principal, floor);
        return true;
      }
      if (!chainContainsHeadAtSeq(rotations, prev.minSeq, prev.headId)) return false;
      if (floor.minSeq < prev.minSeq) return false;
      if (floor.minSeq === prev.minSeq && floor.headId !== prev.headId) return false;
      if (floor.minSeq > prev.minSeq || (floor.minSeq === prev.minSeq && floor.headId === prev.headId && floor !== prev)) {
        floors.set(principal, floor);
      }
      return true;
    },
  };
}

let defaultFloorStore: ForumOwnerChainFloorStore | null = null;

export function getForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  if (!defaultFloorStore) defaultFloorStore = createMemoryForumOwnerChainFloorStore();
  return defaultFloorStore;
}

export function setForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore) {
  defaultFloorStore = store;
}