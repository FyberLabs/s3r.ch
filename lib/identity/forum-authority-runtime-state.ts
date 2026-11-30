import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

const RUNTIME_FLOOR_STATE = Symbol.for("s3rch.forumAuthorityRuntimeFloor.state.v1");

type RuntimeFloorState = {
  floorStore: ForumOwnerChainFloorStore | null;
  floorBootstrap: Promise<ForumOwnerChainFloorStore> | null;
};

function runtimeFloorState(): RuntimeFloorState {
  const bag = globalThis as Record<symbol, RuntimeFloorState | undefined>;
  if (!Object.prototype.hasOwnProperty.call(bag, RUNTIME_FLOOR_STATE)) {
    Object.defineProperty(bag, RUNTIME_FLOOR_STATE, {
      value: { floorStore: null, floorBootstrap: null },
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  return bag[RUNTIME_FLOOR_STATE]!;
}

export function readForumAuthorityRuntimeFloorStore(): ForumOwnerChainFloorStore | null {
  return runtimeFloorState().floorStore;
}

export function readForumAuthorityRuntimeFloorBootstrap(): Promise<ForumOwnerChainFloorStore> | null {
  return runtimeFloorState().floorBootstrap;
}

export function adoptForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): void {
  const state = runtimeFloorState();
  if (state.floorStore) {
    if (state.floorStore === store) return;
    throw new Error("Forum owner-chain floor store already adopted");
  }
  state.floorStore = store;
}

export function assignForumAuthorityRuntimeFloorBootstrap(
  bootstrap: Promise<ForumOwnerChainFloorStore>,
): Promise<ForumOwnerChainFloorStore> {
  const state = runtimeFloorState();
  state.floorBootstrap = bootstrap;
  return bootstrap;
}