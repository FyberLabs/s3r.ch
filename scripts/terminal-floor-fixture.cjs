// CI-only child preload for built Next standalone: in-memory owner-chain floor before instrumentation.
"use strict";
const path = require("node:path");

if (process.env.S3RCH_AUTHORITY_BACKEND !== "acl") return;
if (process.env.S3RCH_FORUM_OWNER_CHAIN_FLOOR_DATABASE_URL?.trim()) return;

const FLOOR_KEY = Symbol.for("s3rch.terminal.testFloorStore");
require(path.resolve(__dirname, "../node_modules/tsx/dist/cjs/index.cjs"));
const { createMemoryForumOwnerChainFloorStore } = require(
  path.resolve(__dirname, "../lib/identity/forum-owner-chain-floor.ts"),
);
globalThis[FLOOR_KEY] = createMemoryForumOwnerChainFloorStore();