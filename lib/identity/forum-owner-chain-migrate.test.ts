import test from "node:test";
import assert from "node:assert/strict";
import { connectForumOwnerChainFloorPool } from "./forum-owner-chain-floor-pg";
import { migrateForumOwnerChainFloorSchema } from "./forum-owner-chain-migrate";

const pgUrl = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL?.trim();

test(
  "migrate: concurrent startup on fresh database applies once",
  { skip: !pgUrl, timeout: 120_000 },
  async () => {
    const dbName = `s3r_migrate_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^a-z0-9_]/g, "_");
    const adminUrl = new URL(pgUrl!);
    const adminPool = await connectForumOwnerChainFloorPool(adminUrl.toString());
    try {
      await adminPool.query(`CREATE DATABASE ${dbName}`);
    } finally {
      await adminPool.end();
    }
    const target = new URL(pgUrl!);
    target.pathname = `/${dbName}`;
    const pool = await connectForumOwnerChainFloorPool(target.toString());
    try {
      await Promise.all([
        migrateForumOwnerChainFloorSchema(pool),
        migrateForumOwnerChainFloorSchema(pool),
        migrateForumOwnerChainFloorSchema(pool),
      ]);
      const applied = await pool.query("SELECT id FROM forum_owner_chain_schema_migrations ORDER BY id");
      assert.ok((applied.rowCount ?? 0) > 0);
    } finally {
      await pool.end();
      const dropPool = await connectForumOwnerChainFloorPool(adminUrl.toString());
      try {
        await dropPool.query(`DROP DATABASE ${dbName} WITH (FORCE)`);
      } finally {
        await dropPool.end();
      }
    }
  },
);