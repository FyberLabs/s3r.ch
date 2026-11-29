-- Tighten head_id to exactly 64 lowercase hex (B9 review).
ALTER TABLE forum_owner_chain_floor
  DROP CONSTRAINT IF EXISTS forum_owner_chain_floor_head_id_check;
ALTER TABLE forum_owner_chain_floor
  ADD CONSTRAINT forum_owner_chain_floor_head_id_check CHECK (head_id ~ '^[0-9a-f]{64}$');