import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createSquadPlaneForum, squadPlaneTaskId } from "./squad-plane-forum";
import { createSquadProjectService } from "./squad-project-service";
import { createSquadProjectStore } from "./squad-project";
import { createSimulatedRecordStore } from "./visor-companion-set-store";

test("owner-admitted Plane delivery binds current forum, task, agent and grant", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://s3r.ch", planeOrigin = "https://plane.example";
  const squad = { forumId: f.forum, owner: f.owner.pub, label: "Squad" };
  const delegationId = "a".repeat(64);
  const taskId = randomUUID(), nodeId = randomUUID();
  const intent = {
    version: 1, bot_id: f.botA, source_task_id: randomUUID(), assignment_id: randomUUID(),
    session_id: randomUUID(), kind: "remote-agent", request_sha256: "b".repeat(64),
  };
  const delivery = squadPlaneTaskId(f.tenant, f.forum, intent.source_task_id);
  const read = async () => ({
    completeThrough: f.now(), rows: f.rows,
    history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
      principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
    })) },
  });
  let planeCalls = 0;
  let planePrincipal = f.b.pub;
  let planeRefused = false;
  const authenticate = async (request: Request) =>
    request.headers.get("cookie") === "fixture" ? { key: f.owner.pub } : null;
  const config = FORUM_AUTHORITY_CONFIG;
  const dispatch = createSquadPlaneForum({
    siteOrigin: origin, squad, plane: { origin: planeOrigin, tenant: f.tenant }, config, read,
    clock: f.now, authenticate,
    fetch: async (url, init) => {
      planeCalls++;
      assert.equal(String(url), `${planeOrigin}/api/v1/hypermesh/bots/${f.botA}/forum/tasks`);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-tenant-id"), f.tenant);
      assert.equal(headers.get("authorization"), "Bearer owner.plane.jwt");
      assert.equal(headers.get("cookie"), null);
      assert.equal(init?.redirect, "error");
      const { bot_id: _botId, ...planeIntent } = intent;
      assert.deepEqual(JSON.parse(init?.body as string), {
        ...planeIntent, forum_id: f.forum, delegation_id: delegationId, principal: f.a.pub,
      });
      if (planeRefused) return new Response(null, { status: 403 });
      return Response.json({
        version: 1, tenant_id: f.tenant, bot_id: f.botA, assignment_id: intent.assignment_id,
        session_id: intent.session_id, task_id: delivery, status: "queued", desired: "running",
        forum: { id: f.forum, source_task_id: intent.source_task_id, principal: planePrincipal, kind: intent.kind },
      });
    },
  });
  const store = createSquadProjectStore(createSimulatedRecordStore(), f.tenant, f.forum);
  const held = await store.read(new AbortController().signal);
  held.project.nodes.push({ id: nodeId, title: "Branch", parentId: null });
  held.project.tasks.push({ id: taskId, nodeId, outcome: "Complete the draft", label: "pricing",
    issue: null, sources: ["https://sources.example/prices"], owner: f.owner.pub, revision: 0 });
  await store.save(held.project, held.etag, new AbortController().signal);
  let currentGrant = delegationId;
  let principal = f.a.pub;
  const createService = () => createSquadProjectService({
    origin, squad, config, store, dispatch, read, clock: f.now, authenticate,
    authenticateAgent: async request => currentGrant && request.headers.get("authorization") === "Bearer agent.token"
      ? { principal: f.owner.pub, agent: principal, delegationId: currentGrant } : null,
  });
  const invoke = (body: object, browser = false) => createService()(new Request(`${origin}/api/squad/${f.forum}/project`, {
    method: "POST",
    headers: browser ? { "content-type": "application/json", origin, cookie: "fixture", authorization: "Bearer owner.plane.jwt" }
      : { "content-type": "application/json", authorization: "Bearer agent.token" },
    body: JSON.stringify({ forum: f.forum, ...body }),
  }));
  const resume = { action: "resume", planeTaskId: delivery, since: 0 };
  assert.equal((await invoke(resume)).status, 404);
  const delegate = { action: "delegate", cursor: 0, taskId, taskRevision: 0, delegate: f.a.pub, delegationId, intent };
  assert.equal((await invoke(delegate, true)).status, 503);
  assert.equal((await store.read(new AbortController().signal)).project.ledger[0].status, "pending");
  assert.equal((await invoke(resume)).status, 404);

  for (let i = 0; i < 21; i++) f.tick();
  planePrincipal = f.a.pub;
  assert.equal((await invoke(delegate, true)).status, 200);
  assert.equal(planeCalls, 2);
  const result = await invoke(resume);
  assert.equal(result.status, 200);
  const context = await result.json();
  assert.equal(context.taskId, taskId);
  assert.equal(context.planeTaskId, delivery);
  assert.equal(context.delegate, f.a.pub);
  assert.equal(context.branch[0].id, nodeId);
  assert.deepEqual(context.sources, ["https://sources.example/prices"]);
  assert.deepEqual(await (await invoke({ ...resume, since: context.cursor })).json(),
    { taskId, cursor: context.cursor, changed: false });
  assert.equal((await invoke({ ...resume, forum: `${f.forum}other` })).status, 404);
  assert.equal((await invoke({ ...resume, planeTaskId: randomUUID() })).status, 404);
  principal = f.b.pub;
  assert.equal((await invoke(resume)).status, 404);
  principal = f.a.pub;
  currentGrant = "c".repeat(64);
  assert.equal((await invoke(resume)).status, 404);
  currentGrant = "";
  assert.equal((await invoke(resume)).status, 403);

  const expired = await store.read(new AbortController().signal);
  const reservation = expired.project.ledger[0];
  reservation.status = "pending";
  reservation.leaseUntil = f.now() - 1;
  delete reservation.planeTaskId;
  await store.save(expired.project, expired.etag, new AbortController().signal);
  planeRefused = true;
  assert.equal((await invoke(delegate, true)).status, 403);
  const refused = await store.read(new AbortController().signal);
  assert.equal(refused.project.ledger[0].status, "pending");
  const reassign = { action: "task-transition", operation: "assign", target: f.b.pub, taskId,
    taskRevision: expired.project.tasks[0].revision, note: "Recover the task" };
  assert.equal((await invoke(reassign, true)).status, 409);
  for (let i = 0; i < 20; i++) f.tick();
  assert.equal((await invoke(reassign, true)).status, 200);
  const recovered = await store.read(new AbortController().signal);
  assert.equal(recovered.project.ledger[0].status, "rejected");
  assert.equal(recovered.project.tasks[0].owner, f.b.pub);
});
