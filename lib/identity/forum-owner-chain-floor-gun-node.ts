import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import { seaToPrincipalKey } from "./forum-check";
import type { GunFloorMirror } from "./forum-owner-chain-floor-gun";

const ROOT = "s3rch/owner-chain-floor";

type GunRef = {
  get: (key: string) => GunRef;
  put: (data: unknown) => GunRef;
  map: () => { on: (cb: (data: unknown, key: string) => void) => unknown };
};

type GlobalGun = typeof globalThis & {
  __s3rchGunFloorCache?: Map<string, ForumOwnerChainFloor>;
  __s3rchGunFloorSubscribed?: boolean;
  __s3rchGun?: GunRef;
};

function floorCache(): Map<string, ForumOwnerChainFloor> {
  const g = globalThis as GlobalGun;
  if (!g.__s3rchGunFloorCache) g.__s3rchGunFloorCache = new Map();
  return g.__s3rchGunFloorCache;
}

function floorKey(owner: string): string | null {
  const path = seaToPrincipalKey(owner);
  return path ? `${ROOT}/${path}` : null;
}

function parseFloor(value: unknown): ForumOwnerChainFloor | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.v !== 1) return null;
  const minSeq = row.minSeq;
  const headSeq = row.headSeq;
  const headId = row.headId;
  if (typeof minSeq !== "number" || typeof headSeq !== "number" || typeof headId !== "string" || !/^[0-9a-f]{64}$/.test(headId)) return null;
  if (!Number.isSafeInteger(minSeq) || !Number.isSafeInteger(headSeq) || minSeq < 0 || headSeq < 0) return null;
  return Object.freeze({ minSeq, headSeq, headId });
}

/** Attach when Gun is initialized; never call getServerGun from floor bootstrap. */
export function subscribeOwnerChainFloorGunMirror(gun: GunRef): void {
  const g = globalThis as GlobalGun;
  if (g.__s3rchGunFloorSubscribed) return;
  g.__s3rchGunFloorSubscribed = true;
  const cache = floorCache();
  gun.get(ROOT).map().on((data: unknown, key: string) => {
    if (!key || key === "_") return;
    const floor = parseFloor(data);
    if (floor) cache.set(key.replace(/\//g, ""), floor);
  });
}

/** Subscribe to Gun floor hints; local JSON remains the CAS authority. */
export function createNodeGunFloorMirror(): GunFloorMirror {
  const cache = floorCache();
  return {
    read(owner) {
      const pathKey = seaToPrincipalKey(owner);
      if (!pathKey) return null;
      return cache.get(pathKey) ?? null;
    },
    write(owner, floor) {
      const key = floorKey(owner);
      const pathKey = seaToPrincipalKey(owner);
      if (!key || !pathKey) return;
      cache.set(pathKey, Object.freeze({ ...floor }));
      const gun = (globalThis as GlobalGun).__s3rchGun;
      if (!gun) return;
      gun.get(key).put({ v: 1, minSeq: floor.minSeq, headSeq: floor.headSeq, headId: floor.headId });
    },
  };
}