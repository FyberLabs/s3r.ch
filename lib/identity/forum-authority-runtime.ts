import {
  createForumAuthority,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityGraph,
  type ForumAuthorityHandle,
  type ForumAuthoritySnapshot,
} from "./forum-authority";

export {
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityGraph,
  type ForumAuthoritySnapshot,
} from "./forum-authority";
import { type ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import {
  clearRuntimeForumOwnerChainFloorStoreForTests,
  registerRuntimeForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";
import { createMemoryForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { createGunBackedForumOwnerChainFloorStore } from "./forum-owner-chain-floor-gun";
import { createNodeGunFloorMirror } from "./forum-owner-chain-floor-gun-node";
import { createLocalFileForumOwnerChainFloorStore, defaultForumOwnerChainFloorPath } from "./forum-owner-chain-floor-local";

type Clock = () => number;

function nodeTestWorker(): boolean {
  return typeof process !== "undefined" && !!process.env.NODE_TEST_CONTEXT;
}

function postgresFloorConfigured(): boolean {
  if (typeof process === "undefined") return false;
  const url = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL?.trim();
  if (!url) return false;
  return !nodeTestWorker();
}

let floorStore: ForumOwnerChainFloorStore | null = null;
let floorBootstrap: Promise<ForumOwnerChainFloorStore> | null = null;
let sharedAuthority: ForumAuthorityHandle | null = null;
let sharedConfig: ForumAuthorityConfig | null = null;
let sharedClock: Clock | null = null;

async function buildDefaultFloorStore(): Promise<ForumOwnerChainFloorStore> {
  const url = postgresFloorConfigured() ? process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL!.trim() : "";
  if (url) {
    const { connectForumOwnerChainFloorPool, createPostgresForumOwnerChainFloorStore } = await import("./forum-owner-chain-floor-pg");
    const pool = await connectForumOwnerChainFloorPool(url);
    const store = createPostgresForumOwnerChainFloorStore(pool);
    await store.ready;
    return store;
  }
  const local = createLocalFileForumOwnerChainFloorStore(defaultForumOwnerChainFloorPath());
  const gun = createNodeGunFloorMirror();
  return createGunBackedForumOwnerChainFloorStore(local, gun);
}

/** Load or create the process-wide owner-chain floor store (local/Gun default; Postgres optional). */
export function bootstrapForumOwnerChainFloorStore(): Promise<ForumOwnerChainFloorStore> {
  if (floorStore) return Promise.resolve(floorStore);
  if (floorBootstrap) return floorBootstrap;
  floorBootstrap = buildDefaultFloorStore().then(store => {
    floorStore = store;
    registerRuntimeForumOwnerChainFloorStore(() => {
      if (!floorStore) throw new Error("Forum owner-chain floor store is not initialized");
      return floorStore;
    });
    return store;
  });
  return floorBootstrap;
}

/** Synchronous bootstrap for local file + Gun (no Postgres). Used when async startup is unavailable. */
export function bootstrapForumOwnerChainFloorStoreSync(): ForumOwnerChainFloorStore {
  if (floorStore) return floorStore;
  if (postgresFloorConfigured()) throw new Error("Postgres floor store requires bootstrapForumOwnerChainFloorStore()");
  if (nodeTestWorker()) {
    floorStore = createMemoryForumOwnerChainFloorStore();
    registerRuntimeForumOwnerChainFloorStore(() => floorStore!);
    return floorStore;
  }
  const local = createLocalFileForumOwnerChainFloorStore(defaultForumOwnerChainFloorPath());
  const gun = createNodeGunFloorMirror();
  floorStore = createGunBackedForumOwnerChainFloorStore(local, gun);
  registerRuntimeForumOwnerChainFloorStore(() => floorStore!);
  return floorStore;
}

export function getRuntimeForumOwnerChainFloorStore(): ForumOwnerChainFloorStore {
  if (floorStore) return floorStore;
  if (!postgresFloorConfigured()) {
    return bootstrapForumOwnerChainFloorStoreSync();
  }
  throw new Error("Forum owner-chain floor store is not initialized; call bootstrapForumOwnerChainFloorStore()");
}

/** Shared production forum authority (one graph + floor store per process). */
export function getProductionForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: Clock = () => Math.floor(Date.now() / 1000),
): ForumAuthorityHandle {
  if (!floorStore && !postgresFloorConfigured()) {
    bootstrapForumOwnerChainFloorStoreSync();
  }
  if (sharedAuthority && sharedConfig === config && sharedClock === clock) return sharedAuthority;
  const store = getRuntimeForumOwnerChainFloorStore();
  sharedAuthority = createForumAuthority(config, clock, store);
  sharedConfig = config;
  sharedClock = clock;
  return sharedAuthority;
}

export function resetProductionForumAuthorityForTests() {
  sharedAuthority = null;
  sharedConfig = null;
  sharedClock = null;
  floorStore = null;
  floorBootstrap = null;
  clearRuntimeForumOwnerChainFloorStoreForTests();
}