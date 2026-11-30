/** Isolated process: Object.prototype pollution cannot affect session principal lookup. */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { principalFromPubkey } from "./session-keys";
import { lookupSessionPrincipal } from "./resolve-session-principal";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
} from "./session-principal-acl.test-helpers";

async function main() {
  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const time = 1_700_000_300;
  const rotation = mintOwnerForumRotation({ principal, owner: 1, prev: 1, next: 2, at: time - 60, seq: 1 });
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: time * 1000 });
  try {
    applySessionPrincipalAclEnv();
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, rotation, time));
    Object.defineProperty(Object.prototype, "__s3rchSessionPrincipalResolverForTests", {
      configurable: true,
      value: async () => ({ ok: true, principal: principalFromPubkey(forumRotationTestPub(99))! }),
    });
    try {
      const result = await lookupSessionPrincipal(currentKey, time);
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.principal, principal);
      const retired = await lookupSessionPrincipal(principal, time);
      assert.equal(retired.ok, false);
    } finally {
      delete (Object.prototype as { __s3rchSessionPrincipalResolverForTests?: unknown })
        .__s3rchSessionPrincipalResolverForTests;
      restore();
    }
  } finally {
    mock.timers.reset();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});