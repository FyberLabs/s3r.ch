import { createMemoryForumOwnerChainFloorStore, type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

let runtimeFloorStore: (() => ForumOwnerChainFloorStore) | null = null;

export function registerRuntimeForumOwnerChainFloorStore(getter: () => ForumOwnerChainFloorStore) {
  runtimeFloorStore = getter;
}

export function clearRuntimeForumOwnerChainFloorStoreForTests() {
  runtimeFloorStore = null;
}

function nodeTestWorker(): boolean {
  return typeof process !== "undefined" && !!process.env.NODE_TEST_CONTEXT;
}

function browserBundle(): boolean {
  return typeof globalThis.window !== "undefined";
}

export function resolveForumOwnerChainFloorStore(explicit?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  if (explicit) return explicit;
  if (browserBundle() || nodeTestWorker()) return createMemoryForumOwnerChainFloorStore();
  if (runtimeFloorStore) {
    try {
      return runtimeFloorStore();
    } catch {
      return createMemoryForumOwnerChainFloorStore();
    }
  }
  return createMemoryForumOwnerChainFloorStore();
}