import { parsePrincipalId } from "sociacl-ids";
import { advanceOwnerChainFloor } from "sociacl-ids/owner-chain";
import { ownerChainContext, type ForumOwnerChainFloor } from "./forum-owner-chain";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";

export type { ForumOwnerChainFloor };

export interface ForumOwnerChainFloorStore {
  get(owner: string): ForumOwnerChainFloor | null;
  /** When implemented, reads the current floor from the durable store (bypassing replica cache). */
  readFresh?(owner: string): Promise<ForumOwnerChainFloor | null>;
  /** Compare-and-set: succeeds only when the stored floor matches `expectedPrev` and `next` does not regress. */
  advance(
    owner: string,
    expectedPrev: ForumOwnerChainFloor | null,
    next: ForumOwnerChainFloor,
  ): boolean | Promise<boolean>;
}

export const FORUM_OWNER_CHAIN_FLOOR_STORE_BRAND = Symbol.for("s3rch.forum.ownerChainFloorStore.brand.v1");

export function brandForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  Object.defineProperty(store, FORUM_OWNER_CHAIN_FLOOR_STORE_BRAND, {
    value: true,
    writable: false,
    configurable: false,
    enumerable: false,
  });
  return store;
}

export function isBrandedForumOwnerChainFloorStore(value: unknown): value is ForumOwnerChainFloorStore {
  return typeof value === "object" && value !== null &&
    Object.prototype.hasOwnProperty.call(value, FORUM_OWNER_CHAIN_FLOOR_STORE_BRAND);
}

export function createMemoryForumOwnerChainFloorStore(
  initial?: Readonly<{
    floors?: ReadonlyMap<string, ForumOwnerChainFloor>;
  }>,
): ForumOwnerChainFloorStore {
  const floors = new Map<string, ForumOwnerChainFloor>(initial?.floors);
  return brandForumOwnerChainFloorStore({
    get: owner => floors.get(owner) ?? null,
    advance(owner, expectedPrev, next) {
      const stored = floors.get(owner) ?? null;
      if (!floorsEqual(stored, expectedPrev)) return false;
      if (!floorNeverRegresses(expectedPrev, next)) return false;
      if (!floorsEqual(stored, next)) floors.set(owner, Object.freeze({ ...next }));
      return true;
    },
  });
}

/** Prefer `readFresh` so admission never trusts a stale replica cache. */
export async function readForumOwnerChainFloor(
  store: ForumOwnerChainFloorStore,
  owner: string,
): Promise<ForumOwnerChainFloor | null> {
  if (store.readFresh) return store.readFresh(owner);
  return store.get(owner);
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