import assert from "node:assert/strict";
import test from "node:test";
import { clearRuntimeForumOwnerChainFloorStoreForTests } from "./forum-owner-chain-floor-resolve.test-helpers";
import {
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

const REGISTRY_KEY = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

test("floor registry rejects a pre-planted cell and requires a configured getter", async () => {
  clearRuntimeForumOwnerChainFloorStoreForTests();
  Object.defineProperty(globalThis, REGISTRY_KEY, {
    value: { forged: true },
    writable: false,
    configurable: false,
    enumerable: false,
  });
  const fake = { get: () => null, advance: () => false };
  assert.throws(
    () => registerRuntimeForumOwnerChainFloorStore(() => fake as never),
    /planted before startup/,
  );
  assert.throws(() => resolveForumOwnerChainFloorStore(), /not configured/);
});