import assert from "node:assert/strict";
import test from "node:test";
import { readBoundedSquadCreateBody, SQUAD_CREATE_BODY_BYTE_CAP } from "./squad-create-request-body";
import { createSquadForumHandler } from "./squad-forum-create";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { installTestRuntimeFloorStore } from "./identity/forum-authority.test-helpers";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
const time = 1700000060;
const owner = forumRotationTestPub(3);

test("create handler returns 413 when body exceeds byte cap", async () => {
  installTestRuntimeFloorStore();
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  };
  const source = {
    async read() { return { snapshot: structuredClone(snapshot), fence: "fence" }; },
    async append() { return true; },
  };
  const handler = createSquadForumHandler(async () => ({ key: owner }), source, () => time);
  const over = SQUAD_CREATE_BODY_BYTE_CAP + 1;
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": String(over) },
    body: JSON.stringify({ version: 1, label: "x", forumId: mintSquadForumId(owner), rows: [] }),
  }));
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "too-large" });
});

test("create handler returns 400 for invalid JSON body under cap", async () => {
  installTestRuntimeFloorStore();
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: time,
    rows: [],
    history: { completeThrough: time, links: [], accounts: [{ principal: owner, rotations: [], revocations: [], genesisEpubBindings: [] }] },
  };
  const source = {
    async read() { return { snapshot: structuredClone(snapshot), fence: "fence" }; },
    async append() { return true; },
  };
  const handler = createSquadForumHandler(async () => ({ key: owner }), source, () => time);
  const response = await handler(new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "request" });
});

test("aborting a squad request cancels a pending body read", async () => {
  const controller = new AbortController();
  const cancelled = test.mock.fn();
  const request = new Request("https://s3r.ch/api/squad/create", {
    method: "POST",
    body: new ReadableStream({ cancel: cancelled }),
    signal: controller.signal,
    ...{ duplex: "half" },
  });
  const read = readBoundedSquadCreateBody(request);
  controller.abort();
  await assert.rejects(read, { name: "AbortError" });
  assert.equal(cancelled.mock.callCount(), 1);
});
