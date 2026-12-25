import assert from "node:assert/strict";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { registerRuntimeForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor-resolve";

const store = installTestRuntimeFloorStore();
registerRuntimeForumOwnerChainFloorStore(() => store);
const key = Symbol.for("s3rch.forum.ownerChainFloorStore.runtime.v1");
const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
assert.ok(descriptor);
assert.equal(descriptor.writable, false);
assert.equal(descriptor.configurable, false);
assert.ok(typeof descriptor.value === "object" && descriptor.value !== null);
assert.ok(Object.isFrozen(descriptor.value));
const retired = Symbol.for("s3rch.squadForumServer.runtime.v1");
assert.equal(Object.hasOwn(globalThis, retired), false);
