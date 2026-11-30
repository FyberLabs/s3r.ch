/** Subprocess harness: forum runtime floor bootstrap without production singleton reset. */
import assert from "node:assert/strict";

async function bootstrapWithoutPostgres() {
  const prevBackend = process.env.S3RCH_AUTHORITY_BACKEND;
  const prevUrl = process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
  const { bootstrapForumOwnerChainFloorStore } = await import("./forum-authority-runtime");
  try {
    process.env.S3RCH_AUTHORITY_BACKEND = "acl";
    delete process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
    await assert.rejects(
      () => bootstrapForumOwnerChainFloorStore(),
      /S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL/,
    );
  } finally {
    if (prevBackend === undefined) delete process.env.S3RCH_AUTHORITY_BACKEND;
    else process.env.S3RCH_AUTHORITY_BACKEND = prevBackend;
    if (prevUrl === undefined) delete process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL;
    else process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL = prevUrl;
  }
}

async function runtimeFloorFailsClosedUnderAcl() {
  const prevBackend = process.env.S3RCH_AUTHORITY_BACKEND;
  const { getRuntimeForumOwnerChainFloorStore } = await import("./forum-authority-runtime");
  try {
    process.env.S3RCH_AUTHORITY_BACKEND = "acl";
    assert.throws(() => getRuntimeForumOwnerChainFloorStore(), /not initialized/);
  } finally {
    if (prevBackend === undefined) delete process.env.S3RCH_AUTHORITY_BACKEND;
    else process.env.S3RCH_AUTHORITY_BACKEND = prevBackend;
  }
}

async function main() {
  const caseName = process.argv[2];
  if (caseName === "bootstrap-without-postgres") return bootstrapWithoutPostgres();
  if (caseName === "runtime-floor-fails-closed") return runtimeFloorFailsClosedUnderAcl();
  throw new Error(`Unknown forum-authority-runtime harness case: ${caseName}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});