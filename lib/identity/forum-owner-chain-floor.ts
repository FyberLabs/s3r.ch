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
    /** Owners recorded in Postgres as known without a floor row — admission must fail closed. */
    floorRequired?: ReadonlySet<string>;
  }>,
): ForumOwnerChainFloorStore {
  const floors = new Map<string, ForumOwnerChainFloor>(initial?.floors);
  const floorRequired = new Set<string>(initial?.floorRequired);
  return {
    get: principal => floors.get(principal),
    hasKnown: principal => floors.has(principal) || floorRequired.has(principal),
    requireFloor: principal => floorRequired.has(principal) && !floors.has(principal),
    admit(principal, rotations, at) {
      const id = parsePrincipalId(principal);
      if (!id.ok) return false;
      const stored = floors.get(principal) ?? null;
      const ctx = ownerChainContext(at, stored);
      const advanced = advanceOwnerChainFloor(stored, id.value, rotations, ctx);
      if (!advanced.ok) return false;
      if (advanced.value) floors.set(principal, advanced.value);
      floorRequired.delete(principal);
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