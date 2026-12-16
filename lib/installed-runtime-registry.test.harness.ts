import { fixtureEnvironment } from "../scripts/secret-file-fixtures";
import assert from "node:assert/strict";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";

const SQUAD_REGISTRY = Symbol.for("s3rch.squadForumServer.runtime.v1");
const FLOOR_REGISTRY = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

async function main() {
  process.env.S3RCH_AUTHORITY_BACKEND = "acl";
  process.env.S3RCH_SITE_ORIGIN = "https://test.s3r.ch";
  fixtureEnvironment.S3RCH_SESSION_SIGNING_KEY = fixtureEnvironment.S3RCH_SESSION_SIGNING_KEY ?? "s".repeat(40);
  process.env.S3RCH_IDENTITY_REPLAY_BACKEND = "spanopticon";
  process.env.S3RCH_IDENTITY_REPLAY_ORIGIN = "https://api.test.hyperme.sh";
  process.env.S3RCH_IDENTITY_REPLAY_TENANT_ID = "01234567-89ab-cdef-0123-456789abcdef";
  process.env.S3RCH_STATEMENT_SOURCE_ORIGIN = "https://api.test.hyperme.sh";
  process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID = "01234567-89ab-cdef-0123-456789abcdef";
  process.env.S3RCH_STATEMENT_SOURCE_SCOPE = "forum";
  fixtureEnvironment.S3RCH_SERVICE_CREDENTIAL = "registry-install-harness";

  installTestRuntimeFloorStore();

  const { getSquadForumServer } = await import("./squad-forum-server");
  const server = getSquadForumServer();
  assert.ok(server);
  const credential = fixtureEnvironment.S3RCH_SERVICE_CREDENTIAL;
  fixtureEnvironment.S3RCH_SERVICE_CREDENTIAL = "different-registry-install-harness";
  const rotated = getSquadForumServer();
  assert.ok(rotated);
  assert.notEqual(rotated, server);
  fixtureEnvironment.S3RCH_SERVICE_CREDENTIAL = credential;
  const restored = getSquadForumServer();
  assert.ok(restored);
  assert.equal(getSquadForumServer(), restored);
  const tenant = process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID;
  process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID = "different-tenant";
  assert.equal(getSquadForumServer(), null);
  process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID = tenant;

  const { registerRuntimeForumOwnerChainFloorStore } = await import("./identity/forum-owner-chain-floor-resolve");
  const { readForumAuthorityRuntimeFloorStore } = await import("./identity/forum-authority-runtime-state");
  const store = readForumAuthorityRuntimeFloorStore();
  if (store) {
    try {
      registerRuntimeForumOwnerChainFloorStore(() => store);
    } catch {
      // already registered in this process copy
    }
  }

  for (const key of [SQUAD_REGISTRY, FLOOR_REGISTRY]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    assert.ok(descriptor, `missing registry slot ${String(key)}`);
    assert.equal(descriptor!.writable, false);
    assert.equal(descriptor!.configurable, false);
    assert.ok(typeof descriptor!.value === "object" && descriptor!.value !== null);
    assert.ok(Object.isFrozen(descriptor!.value));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});