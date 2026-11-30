import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";

const RUNTIME_FLOOR_STATE = Symbol.for("s3rch.forumAuthorityRuntimeFloor.state.v1");

function clearForumAuthorityRuntimeFloorBootstrapForTests(): void {
  const bag = globalThis as Record<
    symbol,
    { floorStore: unknown; floorBootstrap: unknown } | undefined
  >;
  const state = bag[RUNTIME_FLOOR_STATE];
  if (state) {
    state.floorStore = null;
    state.floorBootstrap = null;
  }
}

export function resetProductionForumAuthorityForTests(): void {
  clearForumAuthorityRuntimeFloorBootstrapForTests();
  clearRuntimeForumOwnerChainFloorStoreForTests();
}