-- Forum owner-chain durable floors (#749). Applied by lib/identity/forum-owner-chain-migrate.ts.

CREATE TABLE IF NOT EXISTS forum_owner_chain_schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forum_owner_chain_floor (
  principal TEXT PRIMARY KEY,
  min_seq INTEGER NOT NULL CHECK (min_seq >= 0),
  head_seq INTEGER NOT NULL CHECK (head_seq >= 0),
  head_id TEXT NOT NULL CHECK (char_length(head_id) <= 64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS forum_owner_chain_floor_required (
  principal TEXT PRIMARY KEY,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);