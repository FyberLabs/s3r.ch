import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

let floorStore: ForumOwnerChainFloorStore | null = null;
let floorBootstrap: Promise<ForumOwnerChainFloorStore> | null = null;

export function readForumAuthorityRuntimeFloorStore(): ForumOwnerChainFloorStore | null {
  return floorStore;
}

export function readForumAuthorityRuntimeFloorBootstrap(): Promise<ForumOwnerChainFloorStore> | null {
  return floorBootstrap;
}

export function adoptForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): void {
  if (floorStore) {
    if (floorStore === store) return;
    throw new Error("Forum owner-chain floor store already adopted");
  }
  floorStore = store;
}

export function assignForumAuthorityRuntimeFloorBootstrap(
  bootstrap: Promise<ForumOwnerChainFloorStore>,
): Promise<ForumOwnerChainFloorStore> {
  floorBootstrap = bootstrap;
  return bootstrap;
}

export function clearForumAuthorityRuntimeFloorBootstrap(): void {
  floorStore = null;
  floorBootstrap = null;
}