import { parsePrincipalId } from "sociacl-ids";
import { advanceOwnerChainFloor } from "sociacl-ids/owner-chain";
import { ownerChainContext, type ForumOwnerChainFloor } from "./forum-owner-chain";

export type { ForumOwnerChainFloor };

export interface ForumOwnerChainFloorStore {
  get(principal: string): ForumOwnerChainFloor | undefined;
  hasKnown(principal: string): boolean;
  admit(principal: string, rotations: readonly unknown[], at: number): boolean;
  requireFloor(principal: string): boolean;
}

export function createMemoryForumOwnerChainFloorStore(
  initial?: Readonly<{
    floors?: ReadonlyMap<string, ForumOwnerChainFloor>;
    known?: ReadonlySet<string>;
  }>,
): ForumOwnerChainFloorStore {
  const floors = new Map<string, ForumOwnerChainFloor>(initial?.floors);
  const known = new Set<string>(initial?.known ?? [...floors.keys()]);
  return {
    get: principal => floors.get(principal),
    hasKnown: principal => known.has(principal),
    requireFloor: principal => known.has(principal) && !floors.has(principal),
    admit(principal, rotations, at) {
      const id = parsePrincipalId(principal);
      if (!id.ok) return false;
      const stored = floors.get(principal) ?? null;
      const ctx = ownerChainContext(at, stored);
      const advanced = advanceOwnerChainFloor(stored, id.value, rotations, ctx);
      if (!advanced.ok) return false;
      known.add(principal);
      if (advanced.value) floors.set(principal, advanced.value);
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