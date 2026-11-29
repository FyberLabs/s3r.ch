import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Pool } from "pg";

const migrationsDir = join(process.cwd(), "migrations");

/** Apply numbered SQL migrations in migrations/*.sql once per database. */
export async function migrateForumOwnerChainFloorSchema(pool: Pool): Promise<void> {
  const files = readdirSync(migrationsDir)
    .filter(name => /^\d+_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en"));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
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