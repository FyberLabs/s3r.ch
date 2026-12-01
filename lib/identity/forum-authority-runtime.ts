import { forumAcceptancePolicy } from "./forum-acceptance-receipt";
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
import {
  adoptForumOwnerChainFloorStore,
  assignForumAuthorityRuntimeFloorBootstrap,
  readForumAuthorityRuntimeFloorBootstrap,
  readForumAuthorityRuntimeFloorStore,
} from "./forum-authority-runtime-state";
import {
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

export { adoptForumOwnerChainFloorStore } from "./forum-authority-runtime-state";

type Clock = () => number;

function serverForumAuthorityEnabled(): boolean {
  return process.env.S3RCH_AUTHORITY_BACKEND === "acl";
}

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
  const existingStore = readForumAuthorityRuntimeFloorStore();
  if (existingStore) return Promise.resolve(existingStore);
  const inFlight = readForumAuthorityRuntimeFloorBootstrap();
  if (inFlight) return inFlight;
  return assignForumAuthorityRuntimeFloorBootstrap(
    buildProductionFloorStore().then(async store => {
      adoptForumOwnerChainFloorStore(store);
      try {
        const { isPostgresForumOwnerChainFloorStore } = await import("./forum-owner-chain-floor-pg");
        registerRuntimeForumOwnerChainFloorStore(() => {
          const live = readForumAuthorityRuntimeFloorStore();
          if (!live) throw new Error("Forum owner-chain floor store is not initialized");
          if (!isPostgresForumOwnerChainFloorStore(live)) {
            throw new Error("Forum owner-chain floor store must be the Postgres production class");
          }
          return live;
        });
      } catch (error) {
        if (!(error instanceof Error) || !/already registered/.test(error.message)) throw error;
      }
      return store;
    }),
  );
}

export function getRuntimeForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  try {
    return resolveForumOwnerChainFloorStore();
  } catch {
    // not registered in this module copy yet
  }
  const store = readForumAuthorityRuntimeFloorStore();
  if (store) return store;
  if (serverForumAuthorityEnabled()) {
    throw new Error(
      "Forum owner-chain floor store is not initialized; call bootstrapForumOwnerChainFloorStore() or adoptForumOwnerChainFloorStore()",
    );
  }
  adoptForumOwnerChainFloorStore(createMemoryForumOwnerChainFloorStore());
  return readForumAuthorityRuntimeFloorStore()!;
}

/** Observer keys authenticate application acceptance receipts. The owner chain remains independent. */
export function configuredForumAuthority(env: Readonly<Record<string, string | undefined>> = process.env): ForumAuthorityConfig {
  const setting = env.S3RCH_FORUM_ACCEPTANCE_POLICY;
  if (setting === undefined) return FORUM_AUTHORITY_CONFIG;
  if (setting.length > 4096) throw Error("Invalid forum acceptance observer policy");
  const acceptance = forumAcceptancePolicy(JSON.parse(setting));
  if (!acceptance) throw Error("Invalid forum acceptance observer policy");
  return Object.freeze({ acceptance });
}

/** Production forum authority: one graph per call; only the floor store is shared. */
export function getProductionForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: Clock = () => Math.floor(Date.now() / 1000),
): ForumAuthorityHandle {
  const store = getRuntimeForumOwnerChainFloorStore();
  return createForumAuthority(config === FORUM_AUTHORITY_CONFIG ? configuredForumAuthority() : config, clock, store);
}