import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import { createMemoryForumOwnerChainFloorStore } from "./forum-owner-chain-floor";

export type ForumOwnerChainFloorRow = Readonly<{ principal: string; minSeq: number; headSeq: number; headId: string }>;

/** Build a floor store from Postgres rows loaded at process start (see `docs/schemas/forum-owner-chain-floor.sql`). */
export function forumOwnerChainFloorStoreFromPostgres(
  rows: readonly ForumOwnerChainFloorRow[],
  knownPrincipals: readonly string[],
): ReturnType<typeof createMemoryForumOwnerChainFloorStore> {
  const floors = new Map<string, ForumOwnerChainFloor>();
  for (const row of rows) {
    floors.set(row.principal, Object.freeze({ minSeq: row.minSeq, headSeq: row.headSeq, headId: row.headId }));
  }
  const floorRequired = new Set(knownPrincipals.filter(principal => !floors.has(principal)));
  return createMemoryForumOwnerChainFloorStore({ floors, floorRequired });
}