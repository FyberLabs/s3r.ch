import { createMemoryForumOwnerChainFloorStore, type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

let runtimeFloorStore: (() => ForumOwnerChainFloorStore) | null = null;

export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  runtimeFloorStore = getter;
}

export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  runtimeFloorStore = null;
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) return explicit;
  if (!process.env.NODE_TEST_CONTEXT && runtimeFloorStore) {
    try {
      return runtimeFloorStore();
    } catch {
      return createMemoryForumOwnerChainFloorStore();
    }
  }
  return createMemoryForumOwnerChainFloorStore();
}