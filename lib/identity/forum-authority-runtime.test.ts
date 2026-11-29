import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

test("ACL production runtime boots Postgres floor store only", async () => {
  const source = readFileSync(fileURLToPath(new URL("./forum-authority-runtime.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(source, /forum-owner-chain-floor-local/);
  assert.doesNotMatch(source, /forum-owner-chain-floor-gun/);
  assert.match(source, /S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL/);
  assert.doesNotMatch(source, /Symbol\.for\(\s*['"]s3rch\.terminal/);
  assert.doesNotMatch(source, /TEST_CLOCK/);
});

test("bootstrapForumOwnerChainFloorStore fails closed without Postgres URL when acl", async () => {
  const prevBackend = process.env.S3RCH_AUTHORITY_BACKEND;
  const prevUrl = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
  const { resetProductionForumAuthorityForTests, bootstrapForumOwnerChainFloorStore } =
    await import("./forum-authority-runtime");
  try {
    resetProductionForumAuthorityForTests();
    process.env.S3RCH_AUTHORITY_BACKEND = "acl";
    delete process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
    await assert.rejects(
      () => bootstrapForumOwnerChainFloorStore(),
      /S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL/,
    );
  } finally {
    resetProductionForumAuthorityForTests();
    if (prevBackend === undefined) delete process.env.S3RCH_AUTHORITY_BACKEND;
    else process.env.S3RCH_AUTHORITY_BACKEND = prevBackend;
    if (prevUrl === undefined) delete process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
    else process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL = prevUrl;
  }
});