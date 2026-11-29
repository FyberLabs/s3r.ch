import { parsePrincipalId } from "sociacl-ids";
import { advanceOwnerChainFloor } from "sociacl-ids/owner-chain";
import { ownerChainContext, type ForumOwnerChainFloor } from "./forum-owner-chain";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";

export type { ForumOwnerChainFloor };

export interface ForumOwnerChainFloorStore {
  get(owner: string): ForumOwnerChainFloor | null;
  /** When implemented, reads the current floor from the durable store (bypassing replica cache). */
  readFresh?(owner: string): Promise<ForumOwnerChainFloor | null>;
  /** When implemented, reads whether the owner must present a floor before admission. */
  readRequireFloor?(owner: string): Promise<boolean>;
  requireFloor(owner: string): boolean;
  /** Compare-and-set: succeeds only when the stored floor matches `expectedPrev` and `next` does not regress. */
  advance(
    owner: string,
    expectedPrev: ForumOwnerChainFloor | null,
    next: ForumOwnerChainFloor,
  ): boolean | Promise<boolean>;
  /** Optional: record that this owner was previously admitted without a readable floor (fail closed until CAS). */
  markFloorRequired?(owner: string): void;
  /** Optional: latest rotation history for Gun floor chain checks. */
  noteOwnerRotations?(owner: string, rotations: readonly unknown[], at: number): void;
}

export function createMemoryForumOwnerChainFloorStore(
  initial?: Readonly<{
    floors?: ReadonlyMap<string, ForumOwnerChainFloor>;
    floorRequired?: ReadonlySet<string>;
  }>,
): ForumOwnerChainFloorStore {
  const floors = new Map<string, ForumOwnerChainFloor>(initial?.floors);
  const floorRequired = new Set<string>(initial?.floorRequired);
  return {
    get: owner => floors.get(owner) ?? null,
    requireFloor: owner => floorRequired.has(owner) && !floors.has(owner),
    markFloorRequired(owner) {
      if (!floors.has(owner)) floorRequired.add(owner);
    },
    advance(owner, expectedPrev, next) {
      const stored = floors.get(owner) ?? null;
      if (!floorsEqual(stored, expectedPrev)) return false;
      if (!floorNeverRegresses(expectedPrev, next)) return false;
      if (!floorsEqual(stored, next)) floors.set(owner, Object.freeze({ ...next }));
      floorRequired.delete(owner);
      return true;
    },
  };
}

/** Prefer `readFresh` so admission never trusts a stale replica cache. */
export async function readForumOwnerChainFloor(
  store: ForumOwnerChainFloorStore,
  owner: string,
): Promise<ForumOwnerChainFloor | null> {
  if (store.readFresh) return store.readFresh(owner);
  return store.get(owner);
}

export async function readForumOwnerChainFloorRequired(
  store: ForumOwnerChainFloorStore,
  owner: string,
): Promise<boolean> {
  if (store.readRequireFloor) return store.readRequireFloor(owner);
  return store.requireFloor(owner);
}

async function floorForPersist(store: ForumOwnerChainFloorStore, owner: string) {
  return readForumOwnerChainFloor(store, owner);
}

/** Persist the advanced floor after SociACL resolution (authority refresh tail). */
export async function persistOwnerChainFloor(
  store: ForumOwnerChainFloorStore,
  owner: string,
  rotations: readonly unknown[],
  at: number,
): Promise<boolean> {
  const id = parsePrincipalId(owner);
  if (!id.ok) return false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const stored = await floorForPersist(store, owner);
    const advanced = advanceOwnerChainFloor(stored, id.value, rotations, ownerChainContext(at, stored));
    if (!advanced.ok) return false;
    if (!advanced.value) {
      if (stored) {
        if (await store.advance(owner, stored, stored)) return true;
        continue;
      }
      const fresh = await floorForPersist(store, owner);
      if (fresh !== null) continue;
      return true;
    }
    if (await store.advance(owner, stored, advanced.value)) return true;
  }
  store.markFloorRequired?.(owner);
  return false;
}

let defaultFloorStore: ForumOwnerChainFloorStore | null = null;

export function getForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  if (!defaultFloorStore) {
    throw new Error("Forum owner-chain floor store is not configured; call setForumOwnerChainFloorStore first");
  }
  return defaultFloorStore;
}

export function setForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore) {
  defaultFloorStore = store;
}