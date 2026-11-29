import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryForumOwnerChainFloorStore, isBrandedForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import {
  clearRuntimeForumOwnerChainFloorStoreForTests,
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

test("floor registry is first-writer-wins, branded, and prototype-safe", () => {
  clearRuntimeForumOwnerChainFloorStoreForTests();
  const store = createMemoryForumOwnerChainFloorStore();
  registerRuntimeForumOwnerChainFloorStore(() => store);
  assert.equal(resolveForumOwnerChainFloorStore(), store);
  assert.throws(
    () => registerRuntimeForumOwnerChainFloorStore(() => store),
    /already registered/,
  );
  const key = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");
  const desc = Object.getOwnPropertyDescriptor(globalThis, key);
  assert.ok(desc);
  assert.equal(desc?.writable, false);
  assert.equal(desc?.configurable, false);
  const polluted = Object.create({ [key]: { getter: () => store } }) as typeof globalThis;
  assert.equal(resolveForumOwnerChainFloorStore(), store);
  assert.notEqual(registryGetterThroughPrototype(polluted, key), store);
  const fake = { get: () => null, advance: () => false };
  assert.throws(
    () => registerRuntimeForumOwnerChainFloorStore(() => fake as never),
    /already registered/,
  );
  assert.ok(isBrandedForumOwnerChainFloorStore(store));
});

function registryGetterThroughPrototype(bag: typeof globalThis, key: symbol): unknown {
  return (bag as typeof globalThis & Record<symbol, unknown>)[key];
}