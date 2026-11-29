/** Test-only helpers; production paths must not import this module. */
import {
  createForumAuthority,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityHandle,
} from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore, type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import {
  clearRuntimeForumOwnerChainFloorStoreForTests,
  registerRuntimeForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";
import { adoptForumOwnerChainFloorStore, resetProductionForumAuthorityForTests } from "./forum-authority-runtime";

export function memoryFloorStore(initial?: Parameters<typeof createMemoryForumOwnerChainFloorStore>[0]) {
  return createMemoryForumOwnerChainFloorStore(initial);
}

export function createTestForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: () => number = () => Math.floor(Date.now() / 1000),
  floorStore?: ForumOwnerChainFloorStore,
): ForumAuthorityHandle {
  return createForumAuthority(config, clock, floorStore ?? memoryFloorStore());
}

export function installTestRuntimeFloorStore(store?: ForumOwnerChainFloorStore): ForumOwnerChainFloorStore {
  const resolved = store ?? memoryFloorStore();
  adoptForumOwnerChainFloorStore(resolved);
  return resolved;
}

export function clearTestRuntimeFloorStore() {
  clearRuntimeForumOwnerChainFloorStoreForTests();
}

export { resetProductionForumAuthorityForTests };