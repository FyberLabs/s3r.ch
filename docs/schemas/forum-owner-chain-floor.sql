-- Reference schema for the optional hyperme.sh Postgres adapter (#749).
-- Applied migration: migrations/001_forum_owner_chain_floor.sql
-- Default s3r.ch uses lib/identity/forum-owner-chain-floor-local.ts, not Postgres.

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