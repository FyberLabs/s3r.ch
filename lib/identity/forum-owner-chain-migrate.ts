import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Pool } from "pg";

const migrationsDir = join(process.cwd(), "migrations");

/** Stable advisory lock so only one instance migrates a shared database at a time. */
export const FORUM_OWNER_CHAIN_MIGRATE_ADVISORY_LOCK_KEY = 4_775_149_23;

/** Apply numbered SQL migrations in migrations/*.sql once per database. */
export async function migrateForumOwnerChainFloorSchema(pool: Pool): Promise<void> {
  const files = readdirSync(migrationsDir)
    .filter(name => /^\d+_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en"));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [FORUM_OWNER_CHAIN_MIGRATE_ADVISORY_LOCK_KEY]);
    for (const file of files) {
      const id = file.replace(/\.sql$/, "");
      let applied = false;
      try {
        const probe = await client.query(
          "SELECT 1 FROM forum_owner_chain_schema_migrations WHERE id = $1",
          [id],
        );
        applied = (probe.rowCount ?? 0) > 0;
      } catch {
        // Undefined migration catalog aborts the transaction; start a fresh one.
        await client.query("ROLLBACK");
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1)", [FORUM_OWNER_CHAIN_MIGRATE_ADVISORY_LOCK_KEY]);
        applied = false;
      }
      if (applied) continue;
      const sql = readFileSync(join(migrationsDir, file), "utf8");
      await client.query(sql);
      await client.query(
        "INSERT INTO forum_owner_chain_schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING",
        [id],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}