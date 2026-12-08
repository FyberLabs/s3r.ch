import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runTsxHarness } from "../test-spawn-harness.test-helpers";

test("ACL production runtime boots the scoped ACL floor store", async () => {
  const source = readFileSync(fileURLToPath(new URL("./forum-authority-runtime.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(source, /forum-owner-chain-floor-local/);
  assert.doesNotMatch(source, /forum-owner-chain-floor-gun/);
  assert.match(source, /createAclForumOwnerChainFloorStore/);
  assert.doesNotMatch(source, /Symbol\.for\(\s*['"]s3rch\.terminal/);
  assert.doesNotMatch(source, /TEST_CLOCK/);
});

test("bootstrapForumOwnerChainFloorStore starts in ACL mode without a database URL", () => {
  assert.doesNotThrow(() =>
    runTsxHarness("identity/forum-authority-runtime-isolated.test.harness.ts", "bootstrap-without-database"),
  );
});

test("acl getRuntimeForumOwnerChainFloorStore never auto-provisions memory floor", () => {
  const source = readFileSync(fileURLToPath(new URL("./forum-authority-runtime.ts", import.meta.url)), "utf8");
  const getRuntime = source.slice(
    source.indexOf("export function getRuntimeForumOwnerChainFloorStore"),
    source.indexOf("export function getProductionForumAuthority"),
  );
  const aclBranch = getRuntime.match(/if \(serverForumAuthorityEnabled\(\)\) \{[\s\S]*?\n  \}/);
  assert.ok(aclBranch?.[0]);
  assert.doesNotMatch(aclBranch![0], /createMemoryForumOwnerChainFloorStore/);
});

test("getRuntimeForumOwnerChainFloorStore fails closed under acl without ACL bootstrap", () => {
  assert.doesNotThrow(() =>
    runTsxHarness("identity/forum-authority-runtime-isolated.test.harness.ts", "runtime-floor-fails-closed"),
  );
});