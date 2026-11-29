import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

let runtimeFloorStore: (() => ForumOwnerChainFloorStore) | null = null;

export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  runtimeFloorStore = getter;
}

export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  runtimeFloorStore = null;
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) return explicit;
  if (!runtimeFloorStore) {
    throw new Error(
      "Forum owner-chain floor store is not configured; bootstrap production runtime or pass an explicit store",
    );
  }
  return runtimeFloorStore();
}