import { fixtureEnvironment } from "../../scripts/secret-file-fixtures";
/** Subprocess harness: forum runtime floor bootstrap without production singleton reset. */
import assert from "node:assert/strict";

async function bootstrapWithoutDatabase() {
  process.env.S3RCH_AUTHORITY_BACKEND = "acl";
  process.env.S3RCH_STATEMENT_SOURCE_ORIGIN = "https://acl.example";
  process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID = "55555555-5555-5555-5555-555555555555";
  process.env.S3RCH_STATEMENT_SOURCE_SCOPE = "forum";
  fixtureEnvironment.S3RCH_SERVICE_CREDENTIAL = "contract-key";
  delete process.env.DATABASE_URL;
  delete process.env.S3RCH_STATEMENT_SOURCE_KEY_VAULT_URI;

  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ initialized: true, floor: null });
  };
  const { bootstrapForumOwnerChainFloorStore, getRuntimeForumOwnerChainFloorStore } = await import("./forum-authority-runtime");
  const store = await bootstrapForumOwnerChainFloorStore();
  assert.ok(store?.readFresh);
  assert.equal(getRuntimeForumOwnerChainFloorStore(), store);
  assert.equal(requests, 0, "startup uses local configuration");
  assert.equal(await store.readFresh("fixture-owner"), null);
  assert.equal(requests, 1);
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
  if (caseName === "bootstrap-without-database") return bootstrapWithoutDatabase();
  if (caseName === "runtime-floor-fails-closed") return runtimeFloorFailsClosedUnderAcl();
  throw new Error(`Unknown forum-authority-runtime harness case: ${caseName}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});