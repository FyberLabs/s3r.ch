import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { StatementSourceConflict } from "./acl-graph-source-server";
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
  let rollover: "response" | "conflict" | undefined;
  const read = async (at: number) => {
    const nextRollover = rollover;
    rollover = undefined;
    if (nextRollover) f.tick();
    if (nextRollover === "conflict") throw new StatementSourceConflict();
    return {
      completeThrough: at, rows: f.rows,
      history: { completeThrough: at, links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
        principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
      })) },
    };
  };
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
  const taskResume = { action: "resume", taskId, since: 0 };
  const list = { action: "my-tasks", since: 0 };
  const ownerBoard = async () => (await invoke({ action: "board" }, true)).json();
  const transition = (operation: string, taskRevision: number, target: string | null = null, note = "") =>
    invoke({ action: "task-transition", taskId, operation, taskRevision, target, note }, true);

  assert.equal((await transition("release", 0)).status, 200);
  assert.equal((await transition("claim", 1)).status, 200);
  assert.equal((await invoke({ action: "refine-task", taskId, taskRevision: 2, stage: "execution",
    outcome: "Draft the partner brief", dependencies: [], note: "Use the agreed pricing source" }, true)).status, 200);
  const briefRevision = randomUUID();
  assert.equal((await invoke({ action: "brief-create", taskId, artifactId: randomUUID(),
    revisionId: briefRevision, markdown: "# Partner briefing" }, true)).status, 200);
  const artifact = { action: "brief-read", taskId, revisionId: briefRevision };
  assert.deepEqual((await (await invoke(list)).json()).tasks, []);
  assert.equal((await invoke(artifact)).status, 404);
  assert.equal((await invoke(resume)).status, 404);
  const note = "Draft the brief from the linked pricing source.";
  const delegate = { action: "delegate", cursor: (await ownerBoard()).cursor, taskId, taskRevision: 3,
    delegate: f.a.pub, delegationId, intent, note };
  assert.equal((await invoke(delegate, true)).status, 503);
  assert.equal((await store.read(new AbortController().signal)).project.ledger[0].status, "pending");
  assert.equal((await invoke(resume)).status, 404);

  for (let i = 0; i < 21; i++) f.tick();
  planePrincipal = f.a.pub;
  assert.equal((await invoke(delegate, true)).status, 200);
  assert.equal(planeCalls, 2);
  const ownerView = await ownerBoard();
  assert.equal(ownerView.tasks[0].owner, f.owner.pub);
  assert.equal(ownerView.ledger[0].note, note);
  assert.equal((await invoke(delegate, true)).status, 200);
  assert.equal((await invoke({ ...delegate, note: "Changed note" }, true)).status, 409);
  assert.equal(planeCalls, 2);

  const discovered = await (await invoke(list)).json();
  assert.deepEqual(discovered.tasks, [{ id: taskId, outcome: "Draft the partner brief", revision: 3,
    status: "active", stage: "execution", dependencies: [], planeTaskId: delivery }]);
  assert.deepEqual(await (await invoke({ ...list, since: discovered.cursor })).json(),
    { cursor: discovered.cursor, changed: false, tasks: [] });
  const result = await invoke(resume);
  assert.equal(result.status, 200);
  const context = await result.json();
  assert.equal(context.taskId, taskId);
  assert.equal(context.planeTaskId, delivery);
  assert.equal(context.delegate, f.a.pub);
  assert.equal(context.owner, f.owner.pub);
  assert.equal(context.delegationNote, note);
  assert.equal(context.stage, "execution");
  assert.deepEqual(await (await invoke(taskResume)).json(), context);
  const brief = await (await invoke(artifact)).json();
  assert.equal(brief.brief.selected.id, briefRevision);
  assert.equal(context.branch[0].id, nodeId);
  assert.deepEqual(context.sources, ["https://sources.example/prices"]);
  for (const boundary of ["response", "conflict"] as const) {
    rollover = boundary;
    const resumed = await invoke({ ...resume, since: context.cursor });
    assert.equal(resumed.status, 200);
    assert.deepEqual(await resumed.json(), { taskId, cursor: context.cursor, changed: false });
  }
  assert.equal((await invoke({ ...resume, forum: `${f.forum}other` })).status, 404);
  assert.equal((await invoke({ ...resume, planeTaskId: randomUUID() })).status, 404);
  principal = f.b.pub;
  assert.equal((await invoke(resume)).status, 404);
  principal = f.a.pub;
  currentGrant = "c".repeat(64);
  assert.equal((await invoke(resume)).status, 404);
  assert.equal((await invoke(taskResume)).status, 404);
  assert.equal((await invoke(artifact)).status, 404);
  assert.deepEqual((await (await invoke(list)).json()).tasks, []);
  currentGrant = "";
  rollover = "response";
  const revoked = await invoke({ ...resume, since: context.cursor });
  assert.equal(revoked.status, 403);
  assert.equal(rollover, "response", "revoked agents never reach the authority read");
  rollover = undefined;

  currentGrant = delegationId;
  const nextAction = "Review the assumptions in the brief.";
  assert.equal((await transition("handoff", 4, f.b.pub, nextAction)).status, 200);
  const reassigned = await (await invoke({ ...list, since: discovered.cursor })).json();
  assert.ok(reassigned.cursor > discovered.cursor);
  assert.deepEqual(reassigned.tasks, []);
  assert.equal((await invoke(resume)).status, 404);
  principal = f.b.pub;
  currentGrant = "d".repeat(64);
  const successor = await (await invoke(taskResume)).json();
  assert.equal(successor.owner, f.b.pub);
  assert.equal(successor.handoff.note, nextAction);
  assert.equal((await invoke(artifact)).status, 200);
  assert.equal((await invoke(resume)).status, 404);
  principal = f.a.pub;
  currentGrant = delegationId;
  assert.equal((await transition("assign", 5, f.owner.pub)).status, 200);
  assert.equal((await invoke(resume)).status, 404);
  assert.equal((await invoke(artifact)).status, 404);
  assert.equal((await invoke(delegate, true)).status, 409);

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
