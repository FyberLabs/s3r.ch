import type { Pool } from "pg";
import type { ForumOwnerChainFloor } from "./forum-owner-chain";
import type { ForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import { floorsEqual, floorNeverRegresses } from "./forum-owner-chain-floor-order";
import { migrateForumOwnerChainFloorSchema } from "./forum-owner-chain-migrate";

export type ForumOwnerChainFloorPgStore = ForumOwnerChainFloorStore & {
  ready: Promise<void>;
  close: () => Promise<void>;
};

/** Required durable shared CAS store when S3RCH_AUTHORITY_BACKEND=acl (Postgres). */
export function createPostgresForumOwnerChainFloorStore(pool: Pool): ForumOwnerChainFloorPgStore {
  const cache = new Map<string, ForumOwnerChainFloor | null>();
  const floorRequired = new Set<string>();
  const rowToFloor = (row: { min_seq: number; head_seq: number; head_id: string }): ForumOwnerChainFloor =>
    Object.freeze({ minSeq: row.min_seq, headSeq: row.head_seq, headId: row.head_id });
  const loadPrincipal = async (owner: string, forUpdate = false): Promise<ForumOwnerChainFloor | null> => {
    const sql = forUpdate
      ? "SELECT min_seq, head_seq, head_id FROM forum_owner_chain_floor WHERE principal = $1 FOR UPDATE"
      : "SELECT min_seq, head_seq, head_id FROM forum_owner_chain_floor WHERE principal = $1";
    const locked = await pool.query<{ min_seq: number; head_seq: number; head_id: string }>(sql, [owner]);
    const stored: ForumOwnerChainFloor | null = locked.rows[0] ? rowToFloor(locked.rows[0]) : null;
    cache.set(owner, stored);
    return stored;
  };
  const ready = migrateForumOwnerChainFloorSchema(pool).then(async () => {
    const [floors, required] = await Promise.all([
      pool.query<{ principal: string; min_seq: number; head_seq: number; head_id: string }>(
        "SELECT principal, min_seq, head_seq, head_id FROM forum_owner_chain_floor",
      ),
      pool.query<{ principal: string }>("SELECT principal FROM forum_owner_chain_floor_required"),
    ]);
    cache.clear();
    for (const row of floors.rows) {
      cache.set(row.principal, Object.freeze({
        minSeq: row.min_seq,
        headSeq: row.head_seq,
        headId: row.head_id,
      }));
    }
    floorRequired.clear();
    for (const row of required.rows) {
      if (!cache.has(row.principal)) floorRequired.add(row.principal);
    }
  });
  return {
    ready,
    close: () => pool.end(),
    get: owner => cache.get(owner) ?? null,
    readFresh: owner => ready.then(() => loadPrincipal(owner, false)),
    readRequireFloor: owner => ready.then(async () => {
      const stored = await loadPrincipal(owner, false);
      const required = await pool.query<{ principal: string }>(
        "SELECT principal FROM forum_owner_chain_floor_required WHERE principal = $1",
        [owner],
      );
      if (stored !== null) floorRequired.delete(owner);
      else if (required.rows.length > 0) floorRequired.add(owner);
      return required.rows.length > 0 && stored === null;
    }),
    requireFloor: owner => floorRequired.has(owner) && cache.get(owner) == null,
    markFloorRequired(owner) {
      if (cache.get(owner) == null) floorRequired.add(owner);
    },
    async advance(owner, expectedPrev, next) {
      await ready;
      if (!floorNeverRegresses(expectedPrev, next)) return false;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const locked = await client.query<{ min_seq: number; head_seq: number; head_id: string }>(
          "SELECT min_seq, head_seq, head_id FROM forum_owner_chain_floor WHERE principal = $1 FOR UPDATE",
          [owner],
        );
        const stored: ForumOwnerChainFloor | null = locked.rows[0] ? rowToFloor(locked.rows[0]) : null;
        if (!floorsEqual(stored, expectedPrev)) {
          cache.set(owner, stored);
          await client.query("ROLLBACK");
          return false;
        }
        if (floorsEqual(stored, next)) {
          await client.query("DELETE FROM forum_owner_chain_floor_required WHERE principal = $1", [owner]);
          floorRequired.delete(owner);
          cache.set(owner, next);
          await client.query("COMMIT");
          return true;
        }
        if (stored) {
          const updated = await client.query(
            `UPDATE forum_owner_chain_floor
             SET min_seq = $2, head_seq = $3, head_id = $4, updated_at = NOW()
             WHERE principal = $1 AND min_seq = $5 AND head_seq = $6 AND head_id = $7`,
            [owner, next.minSeq, next.headSeq, next.headId, stored.minSeq, stored.headSeq, stored.headId],
          );
          if ((updated.rowCount ?? 0) !== 1) {
            await loadPrincipal(owner, false);
            await client.query("ROLLBACK");
            return false;
          }
        } else {
          const inserted = await client.query(
            `INSERT INTO forum_owner_chain_floor (principal, min_seq, head_seq, head_id)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (principal) DO NOTHING`,
            [owner, next.minSeq, next.headSeq, next.headId],
          );
          if ((inserted.rowCount ?? 0) !== 1) {
            await loadPrincipal(owner, false);
            await client.query("ROLLBACK");
            return false;
          }
        }
        cache.set(owner, Object.freeze({ minSeq: next.minSeq, headSeq: next.headSeq, headId: next.headId }));
        await client.query("DELETE FROM forum_owner_chain_floor_required WHERE principal = $1", [owner]);
        floorRequired.delete(owner);
        await client.query("COMMIT");
        return true;
      } catch {
        await client.query("ROLLBACK");
        return false;
      } finally {
        client.release();
      }
    },
  };
}

export async function connectForumOwnerChainFloorPool(connectionString: string): Promise<Pool> {
  const { default: pg } = await import("pg");
  return new pg.Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 1_000,
    allowExitOnIdle: true,
  });
}