/** Subprocess harness for global floor registry planting contract. */
import assert from "node:assert/strict";
import {
  registerRuntimeForumOwnerChainFloorStore,
  resolveForumOwnerChainFloorStore,
} from "./forum-owner-chain-floor-resolve";

const REGISTRY_KEY = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");

async function forgedRegistryCell() {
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
}

runCase().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function runCase() {
  await forgedRegistryCell();
}