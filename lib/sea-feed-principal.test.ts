import assert from "node:assert/strict";
import test from "node:test";
import { composeNativePost, ownsNativePost } from "./compose";
import { composeUser, assembleMineUser, userObjectSoul } from "./users";
import { createMemoryUserOverlayStore } from "./identity/user-overlay";
import type { Principal } from "./identity/session-keys";

const wallet = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

test("wallet and OIDC credentials cannot create owned feed or user records", async () => {
  for (const address of [wallet, "oidc:issuer:subject", ""] as Principal[]) {
    assert.equal(composeNativePost({ address, body: "text" }), null);
    assert.equal(composeUser({ address: address as string }), null);
    assert.equal(assembleMineUser({ address: address as string }), null);
    assert.equal(await createMemoryUserOverlayStore().get(address as string), null);
    assert.throws(() => userObjectSoul(address as string), /SEA principal/);
    assert.equal(ownsNativePost({ source: "s3rch", author: address as string }, null), false);
  }
});