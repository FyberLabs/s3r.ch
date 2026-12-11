import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpAssignmentClient } from "./assignment-client";
const key = forumRotationTestPub(1), scope = { forum: "test", owner: key }, id = "a".repeat(32);
const receipt = { operationId: id, replacement: key, revision: "2", evaluatedAt: 100 };
const client = (body: unknown, status = 200) => createHttpAssignmentClient({ base: "/test", fetch: async () => new Response(JSON.stringify(body), { status }) });
test("completion requires a receipt bound to the requested operation and replacement", async () => {
  assert.deepEqual(await client({ status: "complete", receipt }).resume(scope, id, key), { status: "complete", receipt });
  for (const bad of [null, {}, { status: "complete" }, { status: "complete", receipt: { ...receipt, operationId: "b".repeat(32) } },
    { status: "complete", receipt: { ...receipt, replacement: "foreign" } }, { status: "complete", receipt: { ...receipt, revision: "" } }])
    await assert.rejects(client(bad).resume(scope, id, key));
});
test("foreign or malformed state and failed child admission never become success", async () => {
  await assert.rejects(client({ ...scope, forum: "foreign", assignee: key, revision: 1, operation: null, receipts: {} }).read(scope));
  await assert.rejects(client({ ...scope, assignee: key, revision: 1, operation: false, receipts: {} }).read(scope));
  await assert.rejects(client({}, 403).read(scope), /owner/);
});

test("assignment response parsing bounds declared and streamed JSON", async () => {
  for (const response of [new Response("{}", { headers: { "content-length": "524289" } }), new Response("x".repeat(524289))]) {
    const bounded = createHttpAssignmentClient({ base: "/test", fetch: async () => response });
    await assert.rejects(bounded.read({ forum: "unused", owner: "unused" }), /too large/);
  }
});
