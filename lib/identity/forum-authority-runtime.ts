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
  clearRuntimeForumOwnerChainFloorStoreForTests,
  registerRuntimeForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

type Clock = () => number;

/** CI terminal child preload only (`scripts/terminal-floor-fixture.cjs`); never set in production. */
const TERMINAL_TEST_FLOOR_STORE = Symbol.for("s3rch.terminal.testFloorStore");

function serverForumAuthorityEnabled(): boolean {
  return process.env.S3RCH_AUTHORITY_BACKEND === "acl";
}

function terminalTestFloorStore(): ForumOwnerChainFloorStore | null {
  const adopted = (globalThis as Record<symbol, unknown>)[TERMINAL_TEST_FLOOR_STORE];
  if (!adopted || typeof adopted !== "object" || adopted === null) return null;
  const store = adopted as ForumOwnerChainFloorStore;
  return typeof store.get === "function" && typeof store.advance === "function" ? store : null;
}

let floorStore: ForumOwnerChainFloorStore | null = null;
let floorBootstrap: Promise<ForumOwnerChainFloorStore> | null = null;

async function buildProductionFloorStore(): Promise<ForumOwnerChainFloorStore> {
  if (!serverForumAuthorityEnabled()) {
    throw new Error("Forum owner-chain floor store is required when S3RCH_AUTHORITY_BACKEND=acl");
  }
  const injected = terminalTestFloorStore();
  if (injected) return injected;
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
  floorBootstrap = buildProductionFloorStore().then(store => {
    floorStore = store;
    registerRuntimeForumOwnerChainFloorStore(() => {
      if (!floorStore) throw new Error("Forum owner-chain floor store is not initialized");
      return floorStore;
    });
    return store;
  });
  return floorBootstrap;
}

/** Adopt a provisioned floor store for this process (explicit test wiring). */
export function adoptForumOwnerChainFloorStore(store: ForumOwnerChainFloorStore): void {
  floorStore = store;
  registerRuntimeForumOwnerChainFloorStore(() => store);
}

export function getRuntimeForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  if (floorStore) return floorStore;
  const injected = terminalTestFloorStore();
  if (injected) {
    adoptForumOwnerChainFloorStore(injected);
    return floorStore!;
  }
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
}