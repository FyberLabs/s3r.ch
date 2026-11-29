/** Test harness teardown for forum authority runtime module state. */
import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";
import { clearForumAuthorityRuntimeFloorBootstrap } from "./forum-authority-runtime-state";
export function resetProductionForumAuthorityForTests(): void {
  clearForumAuthorityRuntimeFloorBootstrap();
  clearRuntimeForumOwnerChainFloorStoreForTests();
}