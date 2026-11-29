import {
  createForumAuthority,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityGraph,
  type ForumAuthoritySnapshot,
  type ForumAuthorityHandle,
} from "./forum-authority";

export {
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityGraph,
  type ForumAuthoritySnapshot,
} from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore, type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";
import {
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";
import { resetSquadForumMetaSourceForTests } from "../squad-forum-meta-store";

type Clock = () => number;

function serverForumAuthorityEnabled(): boolean {
  return process.env.S3RCH_AUTHORITY_BACKEND === "acl";
}

let floorStore: ForumOwnerChainFloorStore | null = null;
let floorBootstrap: Promise<ForumOwnerChainFloorStore> | null = null;
async function buildProductionFloorStore(): Promise<ForumOwnerChainFloorStore> {
  if (!serverForumAuthorityEnabled()) {
    throw new Error("Forum owner-chain floor store is required when S3RCH_AUTHORITY_BACKEND=acl");
  }
  const url = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL is required for server forum authority (durable shared CAS store)",
    );
  }
  const { connectForumOwnerChainFloorPool, createPostgresForumOwnerChainFloorStore } = await import("./forum-owner-chain-floor-pg");
  const pool = await connectForumOwnerChainFloorPool(url);
  const store = createPostgresForumOwnerChainFloorStore(pool);
  await store.ready;
  return store;
}

/** Load the process-wide owner-chain floor store when ACL server authority is enabled. */
export function bootstrapForumOwnerChainFloorStore(): Promise<ForumOwnerChainFloorStore | null> {
  if (!serverForumAuthorityEnabled()) return Promise.resolve(null);
  if (floorStore) return Promise.resolve(floorStore);
  if (floorBootstrap) return floorBootstrap;
  floorBootstrap = buildProductionFloorStore().then(async store => {
    floorStore = store;
    try {
      const { isPostgresForumOwnerChainFloorStore } = await import("./forum-owner-chain-floor-pg");
      registerRuntimeForumOwnerChainFloorStore(() => {
        if (!floorStore) throw new Error("Forum owner-chain floor store is not initialized");
        if (!isPostgresForumOwnerChainFloorStore(floorStore)) {
          throw new Error("Forum owner-chain floor store must be the Postgres production class");
        }
        return floorStore;
      });
    } catch (error) {
      if (!(error instanceof Error) || !/already registered/.test(error.message)) throw error;
    }
    return store;
  });
  return floorBootstrap;
}

/** Adopt a provisioned floor store for this process (explicit test wiring). */
export function adoptForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): void {
  floorStore = store;
}

export function getRuntimeForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  try {
    return resolveForumOwnerChainFloorStore();
  } catch {
    // not registered in this module copy yet
  }
  if (floorStore) return floorStore;
  if (!serverForumAuthorityEnabled()) {
    adoptForumOwnerChainFloorStore(createMemoryForumOwnerChainFloorStore());
    return floorStore!;
  }
  throw new Error("Forum owner-chain floor store is not initialized; call bootstrapForumOwnerChainFloorStore() or adoptForumOwnerChainFloorStore()");
}

/** Production forum authority: one graph per call; only the floor store is shared. */
export function getProductionForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: Clock = () => Math.floor(Date.now() / 1000),
): ForumAuthorityHandle {
  const store = getRuntimeForumOwnerChainFloorStore();
  return createForumAuthority(config, clock, store);
}

export function resetProductionForumAuthorityForTests() {
  floorStore = null;
  floorBootstrap = null;
  clearRuntimeForumOwnerChainFloorStoreForTests();
  resetSquadForumMetaSourceForTests();
}