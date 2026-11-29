/** Test-only helpers; production paths must not import this module. */
import {
  createForumAuthority,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityHandle,
} from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore, type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";
import { adoptForumOwnerChainFloorStore } from "./forum-authority-runtime";
import { clearForumAuthorityRuntimeFloorBootstrap } from "./forum-authority-runtime-state";
import { resetProductionForumAuthorityForTests } from "./forum-authority-runtime.test-helpers";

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
  clearTestRuntimeFloorStore();
  const resolved = store ?? memoryFloorStore();
  adoptForumOwnerChainFloorStore(resolved);
  return resolved;
}

export function clearTestRuntimeFloorStore() {
  clearRuntimeForumOwnerChainFloorStoreForTests();
  clearForumAuthorityRuntimeFloorBootstrap();
}

export { resetProductionForumAuthorityForTests };
