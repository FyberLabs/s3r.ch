import assert from "node:assert/strict";
import test from "node:test";
import { readOwnerActivity } from "./squad-owner-bridge";
import type { OwnerReadSession } from "./squad-owner-status";

const graph = { ownerOf: () => "owner" } as unknown as OwnerReadSession["graph"];
const scope = { principal: "owner", forumId: "forum", graph };
const binding = { source: "00000000-0000-4000-8000-000000000001",
  task: "00000000-0000-8000-8000-000000000002", binding: "00000000-0000-4000-8000-000000000003" };
const now = () => 123;

test("the panel requests one scoped read and shows the linked activity", async () => {
  const messages: Record<string,string>[] = [];
  const status = await readOwnerActivity(scope, new AbortController().signal, now, async request => {
    messages.push(request);
    return request.op === "bind" ? binding : { structuredContent: {
      version: 1, task_id: binding.task, status: "queued", desired: "running" } };
  });
  assert.deepEqual(messages, [
    { op: "bind", owner: "owner", forum: "forum" },
    { op: "read", owner: "owner", forum: "forum", source: binding.source, binding: binding.binding },
  ]);
  assert.deepEqual(status, { kind: "ready", status: "queued", desired: "running",
    activity: "000000000002", forumId: "forum" });
});

test("owner mismatch and account switch prevent dispatch", async () => {
  const controller = new AbortController();
  let calls = 0;
  const send = async () => { calls++; controller.abort(); return binding; };
  assert.equal((await readOwnerActivity({ ...scope, principal: "other" }, controller.signal, now, send)).kind, "denied");
  assert.equal(calls, 0);
  assert.equal((await readOwnerActivity(scope, controller.signal, now, send)).kind, "discarded");
  assert.equal(calls, 1);
});

test("refusal stays denied and a disconnected host is unavailable", async () => {
  const signal = new AbortController().signal;
  assert.equal((await readOwnerActivity(scope, signal, now, async m =>
    m.op === "bind" ? binding : { denied: true })).kind, "denied");
  assert.equal((await readOwnerActivity(scope, signal, now, async () => ({}))).kind, "unavailable");
});
