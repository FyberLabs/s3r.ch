import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";

export type GunFloorMirror = Readonly<{
  read: (owner: string) => ForumOwnerChainFloor | null | undefined;
  write?: (owner: string, floor: ForumOwnerChainFloor) => void;
}>;

/**
 * Local high-water store with an optional Gun mirror for replication.
 * Gun is untrusted: a rolled-back or forged floor never lowers the local CAS view.
 */
export function createGunBackedForumOwnerChainFloorStore(
  local: ForumOwnerChainFloorStore,
  gun: GunFloorMirror,
): ForumOwnerChainFloorStore {
  return {
    get(owner) {
      const localFloor = local.get(owner);
      const remote = gun.read(owner) ?? null;
      if (remote && localFloor && !floorNeverRegresses(localFloor, remote)) return localFloor;
      return localFloor;
    },
    requireFloor: owner => local.requireFloor(owner),
    markFloorRequired: owner => local.markFloorRequired?.(owner),
    advance(owner, expectedPrev, next) {
      if (!floorNeverRegresses(expectedPrev, next)) return false;
      const ok = local.advance(owner, expectedPrev, next);
      if (ok && gun.write) gun.write(owner, next);
      return ok;
    },
  };
}

/** In-memory Gun mirror for tests (simulates a tampered peer copy). */
export function createMemoryGunFloorMirror(): GunFloorMirror & { floors: Map<string, ForumOwnerChainFloor> } {
  const floors = new Map<string, ForumOwnerChainFloor>();
  return {
    floors,
    read: owner => floors.get(owner) ?? null,
    write: (owner, floor) => { floors.set(owner, Object.freeze({ ...floor })); },
  };
}