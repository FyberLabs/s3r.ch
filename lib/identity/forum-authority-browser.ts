/**
 * Browser clients are not the durable owner-chain floor authority. Server edge
 * (local JSON + Gun mirror, optional Postgres) persists rotation floors.
 * Client admission uses a session-scoped in-memory floor tracker so truncated
 * snapshots cannot be re-admitted within the same page session before signing.
 */
import {
  createForumAuthority,
  FORUM_AUTHORITY_CONFIG,
  type ForumAuthorityConfig,
  type ForumAuthorityHandle,
} from "./forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

export function createSessionForumOwnerChainFloorStore() {
  return createMemoryForumOwnerChainFloorStore();
}

export function createBrowserForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: () => number = () => Math.floor(Date.now() / 1000),
): ForumAuthorityHandle {
  return createForumAuthority(config, clock, createSessionForumOwnerChainFloorStore());
}