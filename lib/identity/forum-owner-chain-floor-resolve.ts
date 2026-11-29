import {
  isBrandedForumOwnerChainFloorStore,
  type ForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor";

/**
 * Next standalone may load duplicate copies of small server modules across the
 * instrumentation hook and individual route bundles. The getter is registered
 * on `globalThis` with a non-writable accessor so the first bootstrap wins.
 */
const RUNTIME_FLOOR_GETTER = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

type FloorGetter = () => ForumOwnerChainFloorStore;

type RegistryCell = { getter: FloorGetter | null };
const registryCell: RegistryCell = { getter: null };

type GlobalFloorRegistry = typeof globalThis & {
  [RUNTIME_FLOOR_GETTER]?: RegistryCell;
};

let runtimeFloorStore: FloorGetter | null = null;

function registry(): RegistryCell | null {
  const bag = globalThis as GlobalFloorRegistry;
  if (!Object.prototype.hasOwnProperty.call(bag, RUNTIME_FLOOR_GETTER)) return null;
  const cell = bag[RUNTIME_FLOOR_GETTER];
  return cell && typeof cell === "object" ? cell : null;
}

function ensureRegistryCell(): RegistryCell {
  const existing = registry();
  if (existing) return existing;
  const bag = globalThis as GlobalFloorRegistry;
  Object.defineProperty(bag, RUNTIME_FLOOR_GETTER, {
    value: registryCell,
    writable: false,
    configurable: false,
    enumerable: false,
  });
  return registryCell;
}

function readGlobalGetter(): FloorGetter | null {
  return registry()?.getter ?? null;
}

function assertBrandedStore(getter: () => ForumOwnerChainFloorStore): FloorGetter {
  return () => {
    const store = getter();
    if (!isBrandedForumOwnerChainFloorStore(store)) {
      throw new Error("Forum owner-chain floor store is not a branded production store");
    }
    return store;
  };
}

export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  const branded = assertBrandedStore(getter);
  const cell = ensureRegistryCell();
  if (cell.getter || runtimeFloorStore) {
    throw new Error("Forum owner-chain floor store already registered");
  }
  cell.getter = branded;
  runtimeFloorStore = branded;
}

/** Test teardown resets the registry cell; production registration remains first-writer-wins. */
export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  runtimeFloorStore = null;
  const cell = registry();
  if (cell) cell.getter = null;
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) {
    if (!isBrandedForumOwnerChainFloorStore(explicit)) {
      throw new Error("Explicit forum owner-chain floor store is not branded");
    }
    return explicit;
  }
  const getter = readGlobalGetter() ?? runtimeFloorStore;
  if (!getter) {
    throw new Error(
      "Forum owner-chain floor store is not configured; bootstrap production runtime or pass an explicit store",
    );
  }
  return getter();
}