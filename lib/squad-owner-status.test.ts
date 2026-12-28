import assert from "node:assert/strict";
import test from "node:test";
import { createOwnerStatusReader, type OwnerReadSession } from "./squad-owner-status";

const sourceTaskId = "00000000-0000-4000-8000-000000000001";
const taskId = "00000000-0000-8000-8000-000000000004";
const fact = { version: 1, task_id: taskId, status: "completed", desired: "stopped" };
function fixture(call: OwnerReadSession["call"], owner = () => "owner"): OwnerReadSession {
  const graph = { ownerOf: owner, checkForumSee: () => ({ allowed: true }) } as unknown as OwnerReadSession["graph"];
  return { principal: "owner", forumId: "forum", graph, sourceTaskId, taskId, call };
}

test("owner read uses one tool argument and projects only safe fields", async () => {
  const reader = createOwnerStatusReader();
  let calls = 0;
  reader.select(fixture(async (name, args) => {
    calls++;
    assert.equal(name, "readSquadTaskStatus");
    assert.deepEqual(args, { source_task_id: sourceTaskId });
    return { structuredContent: fact, content: [{ text: "private" }] };
  }));
  assert.deepEqual(await reader.read(), { kind: "ready", forumId: "forum", activity: taskId.slice(-12),
    status: "completed", desired: "stopped" });
  assert.equal(calls, 1);
});

test("membership alone, revoked ownership and Plane denial stay denied", async () => {
  const reader = createOwnerStatusReader();
  let owner = "other";
  let calls = 0;
  reader.select(fixture(async () => {
    calls++;
    owner = "other";
    return { structuredContent: fact };
  }, () => owner));
  assert.equal((await reader.read()).kind, "denied");
  assert.equal(calls, 0);
  owner = "owner";
  assert.equal((await reader.read()).kind, "denied");
  reader.select(fixture(async () => ({ isError: true, content: [{ type: "text", text: "squad_task_unavailable" }] })));
  assert.equal((await reader.read()).kind, "denied");
});

test("rejects mismatched tasks, drift and upstream details", async () => {
  const reader = createOwnerStatusReader();
  for (const patch of [{ task_id: sourceTaskId }, { version: 2 }, { raw: "private" }, { status: "other" }]) {
    reader.select(fixture(async () => ({ structuredContent: { ...fact, ...patch } })));
    assert.deepEqual(await reader.read(), { kind: "unavailable" });
  }
  reader.select(fixture(async () => { throw Error("private"); }));
  assert.deepEqual(await reader.read(), { kind: "unavailable" });
});

test("switching forum or account cancels the old call and discards late success", async () => {
  const reader = createOwnerStatusReader();
  let aborted = false;
  reader.select(fixture(async (_, __, signal) => {
    signal.addEventListener("abort", () => { aborted = true; });
    return { structuredContent: fact };
  }));
  const pending = reader.read();
  reader.select(null);
  assert.deepEqual(await pending, { kind: "discarded" });
  assert.ok(aborted);
});
