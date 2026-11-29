import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

/**
 * Next standalone may load duplicate copies of small server modules across the
 * instrumentation hook and individual route bundles. The getter is registered
 * on `globalThis` so bootstrap in one copy is visible to all copies in-process.
 */
const RUNTIME_FLOOR_GETTER = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

type FloorGetter = () => ForumOwnerChainFloorStore;

let runtimeFloorStore: FloorGetter | null = null;

function globalFloorGetter(): FloorGetter | null {
  const candidate = (globalThis as typeof globalThis & Record<symbol, unknown>)[RUNTIME_FLOOR_GETTER];
  return typeof candidate === "function" ? (candidate as FloorGetter) : null;
}

function setGlobalFloorGetter(getter: FloorGetter | null): void {
  const bag = globalThis as typeof globalThis & Record<symbol, unknown>;
  if (getter) bag[RUNTIME_FLOOR_GETTER] = getter;
  else delete bag[RUNTIME_FLOOR_GETTER];
}

export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  runtimeFloorStore = getter;
  setGlobalFloorGetter(getter);
}

export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  runtimeFloorStore = null;
  setGlobalFloorGetter(null);
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) return explicit;
  const getter = globalFloorGetter() ?? runtimeFloorStore;
  if (!getter) {
    throw new Error(
      "Forum owner-chain floor store is not configured; bootstrap production runtime or pass an explicit store",
    );
  }
  return getter();
}