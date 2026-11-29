-- Required schema for server ACL forum owner-chain floors (#749).
-- Applied by lib/identity/forum-owner-chain-migrate.ts when
-- S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL is set (see migrations/001_forum_owner_chain_floor.sql).
-- Gun and local JSON are not authoritative for server admission.

CREATE TABLE IF NOT EXISTS forum_owner_chain_floor (
  principal TEXT PRIMARY KEY,
  min_seq INTEGER NOT NULL CHECK (min_seq >= 0),
  head_seq INTEGER NOT NULL CHECK (head_seq >= 0),
  head_id TEXT NOT NULL CHECK (char_length(head_id) <= 64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forum_owner_chain_floor_known (
  principal TEXT PRIMARY KEY,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);