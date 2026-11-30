import assert from "node:assert/strict";
import test from "node:test";
import { lookupConfiguredPrincipals } from "./identity/resolve-session-principal";
import { mintOwnerForumRotation, forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { applySessionPrincipalAclEnv, installAclSnapshotFetch, rotationSnapshot,
  withPinnedWallClockSeconds } from "./identity/session-principal-acl.test-helpers";
import { outboundOwnerStartup } from "./outbound-owner-startup";

test("outbound configuration accepts a rotated owner's stable principal", async t => {
  const at = 1_700_001_000, principal = forumRotationTestPub(1), latestKey = forumRotationTestPub(2);
  await withPinnedWallClockSeconds(t, at, async () => {
    applySessionPrincipalAclEnv("outbound-owner-startup");
    const row = mintOwnerForumRotation({ at: at - 20 });
    const restore = installAclSnapshotFetch(rotationSnapshot(principal, row, at));
    try {
      assert.deepEqual(await outboundOwnerStartup({
        MASTODON_OUTBOUND_OWNER: principal, NOSTR_OUTBOUND_OWNER: latestKey,
      }, lookupConfiguredPrincipals, at), { invalid: ["NOSTR_OUTBOUND_OWNER"], authorityUnavailable: false });
    } finally { restore(); }
  });
});

test("unset settings need no lookup and an outage does not mislabel a valid value", async () => {
  const never = async () => assert.fail("unexpected authority lookup");
  assert.equal(await outboundOwnerStartup({}, never), null);
  assert.deepEqual(await outboundOwnerStartup({ NOSTR_OUTBOUND_OWNER: "bad-owner" }, never),
    { invalid: ["NOSTR_OUTBOUND_OWNER"], authorityUnavailable: false });
  assert.deepEqual(await outboundOwnerStartup({ NOSTR_OUTBOUND_OWNER: forumRotationTestPub(1) }, async () => null),
    { invalid: [], authorityUnavailable: true });
});
