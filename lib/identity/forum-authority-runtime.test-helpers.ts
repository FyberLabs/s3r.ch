/** Test harness teardown for forum authority runtime module state. */
import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";
import { clearForumAuthorityRuntimeFloorBootstrap } from "./forum-authority-runtime-state";
import { clearSquadForumMetaSourceHarness } from "../squad-forum-meta-store.test-helpers";

export function resetProductionForumAuthorityForTests(): void {
  clearForumAuthorityRuntimeFloorBootstrap();
  clearRuntimeForumOwnerChainFloorStoreForTests();
  clearSquadForumMetaSourceHarness();
}