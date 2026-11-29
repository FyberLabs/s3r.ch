import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { adoptRegistryCell, readRegistryCell, sealRegistryCell } from "../runtime-registry";

/**
 * Next standalone may load duplicate copies of small server modules across the
 * instrumentation hook and individual route bundles. The getter is registered
 * on `globalThis` with a non-writable accessor so the first bootstrap wins.
 */
const RUNTIME_FLOOR_GETTER = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

type FloorGetter = () => ForumOwnerChainFloorStore;

type RegistryCell = { getter: FloorGetter | null };
const registryCell: RegistryCell = { getter: null };

let runtimeFloorStore: FloorGetter | null = null;

function floorCellWellFormed(cell: RegistryCell): boolean {
  return typeof cell === "object" && (cell.getter === null || typeof cell.getter === "function");
}

function metaCell(): RegistryCell {
  return adoptRegistryCell(
    RUNTIME_FLOOR_GETTER,
    registryCell,
    floorCellWellFormed,
    "Forum owner-chain floor registry was planted before startup",
  );
}

function readGlobalGetter(): FloorGetter | null {
  return readRegistryCell<RegistryCell>(RUNTIME_FLOOR_GETTER)?.getter ?? null;
}

function assertProductionStore(getter: () => ForumOwnerChainFloorStore): FloorGetter {
  return () => {
    const store = getter();
    if (!store || typeof store !== "object") {
      throw new Error("Forum owner-chain floor getter returned an invalid store");
    }
    return store;
  };
}

/** Production Postgres branding is enforced in `forum-authority-runtime` (server-only). */
export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  const wrapped = assertProductionStore(getter);
  const cell = metaCell();
  if (cell.getter) {
    return;
  }
  if (runtimeFloorStore) {
    throw new Error("Forum owner-chain floor store already registered");
  }
  cell.getter = wrapped;
  runtimeFloorStore = wrapped;
  sealRegistryCell(cell);
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) return explicit;
  const getter = readGlobalGetter() ?? runtimeFloorStore;
  if (!getter) {
    throw new Error(
      "Forum owner-chain floor store is not configured; bootstrap production runtime or pass an explicit store",
    );
  }
  const store = getter();
  if (!store) {
    throw new Error("Forum owner-chain floor getter returned undefined");
  }
  return store;
}