import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryForumOwnerChainFloorStore } from "./forum-owner-chain-floor";
import {
  clearRuntimeForumOwnerChainFloorStoreForTests,
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

test.afterEach(() => {
  clearRuntimeForumOwnerChainFloorStoreForTests();
});

test("resolveForumOwnerChainFloorStore returns registered store", () => {
  const store = createMemoryForumOwnerChainFloorStore();
  registerRuntimeForumOwnerChainFloorStore(() => store);
  assert.equal(resolveForumOwnerChainFloorStore(), store);
});

test("resolveForumOwnerChainFloorStore prefers explicit store", () => {
  const store = createMemoryForumOwnerChainFloorStore();
  const other = createMemoryForumOwnerChainFloorStore();
  registerRuntimeForumOwnerChainFloorStore(() => store);
  assert.equal(resolveForumOwnerChainFloorStore(other), other);
});

test("registered getter is stored on globalThis for cross-bundle resolution", () => {
  const store = createMemoryForumOwnerChainFloorStore();
  registerRuntimeForumOwnerChainFloorStore(() => store);
  const key = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");
  const globalGetter = (globalThis as typeof globalThis & Record<symbol, unknown>)[key];
  assert.equal(typeof globalGetter, "function");
  assert.equal((globalGetter as () => typeof store)(), store);
});