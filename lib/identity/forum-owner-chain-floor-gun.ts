import { parsePrincipalId, resolveOwnerChain } from "sociacl-ids";
import { OWNER_CHAIN_GENESIS_PREV_ID, ownerChainContext, ownerRotateId, type ForumOwnerChainFloor } from "./forum-owner-chain";
import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { floorNeverRegresses, mergeFloorsMonotonic } from "./forum-owner-chain-floor-order";

export type GunFloorMirror = Readonly<{
  read: (owner: string) => ForumOwnerChainFloor | null | undefined;
  write?: (owner: string, floor: ForumOwnerChainFloor) => void;
}>;

function floorHeadOnChain(
  owner: string,
  floor: ForumOwnerChainFloor,
  rotations: readonly unknown[] | null,
  at: number,
): boolean {
  const id = parsePrincipalId(owner);
  if (!id.ok) return false;
  if (floor.headId === OWNER_CHAIN_GENESIS_PREV_ID && floor.headSeq === 0 && floor.minSeq === 0) return true;
  const chain = resolveOwnerChain(id.value, rotations ?? [], ownerChainContext(at, null));
  if (!chain.ok) return false;
  for (const row of chain.value.rotations) {
    if (ownerRotateId(row) === floor.headId) return true;
  }
  return false;
}

export type GunBackedFloorStoreOptions = Readonly<{
  clock?: () => number;
}>;

/**
 * Local high-water with optional Gun mirror. Gun never lowers local CAS state; a
 * higher Gun floor is exposed only when `headId` is on the resolved owner chain.
 */
export function createGunBackedForumOwnerChainFloorStore(
  local: ForumOwnerChainFloorStore,
  gun: GunFloorMirror,
  options: GunBackedFloorStoreOptions = {},
): ForumOwnerChainFloorStore & {
  noteOwnerRotations(owner: string, rotations: readonly unknown[], at: number): void;
} {
  const clock = options.clock ?? (() => Math.floor(Date.now() / 1000));
  const context = new Map<string, { rotations: readonly unknown[]; at: number }>();
  const trustedRemote = (
    owner: string,
    candidate: ForumOwnerChainFloor,
    localFloor: ForumOwnerChainFloor | null,
  ): boolean => {
    if (localFloor && !floorNeverRegresses(localFloor, candidate)) return false;
    const ctx = context.get(owner);
    return floorHeadOnChain(owner, candidate, ctx?.rotations ?? null, ctx?.at ?? clock());
  };
  return {
    get(owner) {
      const localFloor = local.get(owner);
      const remote = gun.read(owner) ?? null;
      if (!remote) return localFloor;
      if (!trustedRemote(owner, remote, localFloor)) return localFloor;
      return mergeFloorsMonotonic(localFloor, remote);
    },
    requireFloor: owner => local.requireFloor(owner),
    markFloorRequired: owner => local.markFloorRequired?.(owner),
    noteOwnerRotations(owner, rotations, at) {
      context.set(owner, { rotations, at });
    },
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

export function createGunFloorMirrorFromMap(map: Map<string, ForumOwnerChainFloor>): GunFloorMirror {
  return {
    read: owner => map.get(owner) ?? null,
    write: (owner, floor) => { map.set(owner, Object.freeze({ ...floor })); },
  };
}