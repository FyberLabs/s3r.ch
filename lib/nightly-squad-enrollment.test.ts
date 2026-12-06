import assert from "node:assert/strict";
import test from "node:test";
import {
  requireSquadNestClaims, requireSquadResponse, requireSquadRosterWrite, requireSquadTaskResume,
} from "../scripts/nightly-squad-enrollment";
import { createSeaPair } from "./identity/sea";

test("the scheduled Squad step checks the exact audience, owner, agent, grant and narrowed scope", async () => {
  const owner = (await createSeaPair()).pub;
  const claims = {
    iss: "https://test.s3r.ch", aud: "https://test.s3r.ch",
    sub: owner, agent: "agent", delegationId: "grant", scopes: ["squad:visor-companion:resolve"],
  };
  const token = (value: object) => "e30." + Buffer.from(JSON.stringify(value)).toString("base64url") + ".fixture";
  assert.equal(requireSquadNestClaims(token(claims), "agent", "grant"), claims.sub);
  for (const change of [
    { aud: "https://example.test" }, { agent: "another" }, { delegationId: "another" }, { sub: undefined },
    { scopes: ["forum:read", "squad:visor-companion:resolve"] },
  ]) {
    assert.throws(() => requireSquadNestClaims(token({ ...claims, ...change }), "agent", "grant"));
  }
});

test("the scheduled Squad step distinguishes revocation from outages and wrong routes", async () => {
  const response = (status: number, error: string) => Response.json({ error }, { status });
  await requireSquadResponse(response(403, "delegation"), 403, "delegation");
  await requireSquadResponse(response(403, "project-unavailable"), 403, "project-unavailable");
  await assert.rejects(requireSquadResponse(response(503, "project-unavailable"), 403, "project-unavailable"));
  await assert.rejects(requireSquadResponse(response(404, "project-unavailable"), 403, "project-unavailable"));
  await requireSquadResponse(response(409, "scope-or-time"), 409, "scope-or-time");
  await assert.rejects(requireSquadResponse(response(403, "authentication"), 409, "scope-or-time"));
  await assert.rejects(requireSquadResponse(response(503, "agent-identity-unavailable"), 403, "delegation"));
  await assert.rejects(requireSquadResponse(response(404, "not-found"), 403, "delegation"));
  await assert.rejects(requireSquadResponse(response(403, "authentication"), 403, "delegation"));
});

test("the scheduled Squad write must acknowledge the exact roster and set for the signed-in forum", async () => {
  const coordinates = {
    forumId: "forum_fixture", owner: "owner", setId: "set", setGeneration: "generation",
    destination: "https://test.s3r.ch/feed/squad?forum=forum_fixture",
  };
  const companion = { principal: "agent", role: "companion" } as const;
  const external = { principal: "owner", role: "external" } as const;
  const success = { version: 1, ...coordinates, roster: [external, companion] };
  const registered = { ...coordinates, members: [companion, external] };
  const removed = { ...coordinates, members: [external] };

  await requireSquadRosterWrite(Response.json(success), registered);
  await requireSquadRosterWrite(Response.json({ ...success, roster: [external] }), removed);
  await requireSquadRosterWrite(Response.json({ ...success, roster: [] }), { ...coordinates, members: [] });
  await assert.rejects(requireSquadRosterWrite(Response.json(success), removed), /Unexpected Squad roster/);
  for (const change of [
    { forumId: "forum_other" },
    { owner: "another" },
    { setGeneration: "stale" },
    { destination: coordinates.destination + "&token=fixture" },
    { roster: [external, external] },
    { roster: [external, { ...companion, role: "external" }] },
    { roster: [external, null] },
  ]) {
    await assert.rejects(requireSquadRosterWrite(Response.json({ ...success, ...change }), registered),
      /Unexpected Squad roster/);
  }
  await assert.rejects(requireSquadRosterWrite(Response.json(success, { status: 409 }), registered),
    /Squad roster write refused/);
});

test("local task resume binds the saved cursor to the handoff, source, and agent", async () => {
  const task = {
    taskId: "task", taskRevision: 1, nodeId: "node", title: "Source branch", outcome: "Review source",
    source: "https://test.s3r.ch/features/groups", note: "Check the source",
    owner: "owner", from: "owner", agent: "agent", operation: "handoff",
  } as const;
  const handoff = {
    taskId: task.taskId, actor: task.owner, from: task.from, to: task.agent,
    operation: task.operation, note: task.note, cursor: 3,
  };
  const context = {
    taskId: task.taskId, taskRevision: task.taskRevision, cursor: 3, changed: true, owner: task.agent, delegate: task.agent,
    outcome: task.outcome, branch: [{ id: task.nodeId, parentId: null, title: task.title }],
    sources: [task.source], handoff,
  };
  const checkpoint = { taskId: task.taskId, cursor: 3, changed: false };

  assert.equal(await requireSquadTaskResume(Response.json(context), task), 3);
  await requireSquadTaskResume(Response.json(checkpoint), task, 3);
  for (const change of [
    { taskId: "other" }, { taskRevision: 2 }, { cursor: 4 }, { changed: false }, { delegate: task.owner },
    { branch: [null] }, { sources: [] }, { handoff: { ...handoff, note: "Different action" } },
  ]) {
    await assert.rejects(requireSquadTaskResume(Response.json({ ...context, ...change }), task));
  }
  await assert.rejects(requireSquadTaskResume(Response.json({ ...checkpoint, cursor: 4 }), task, 3));
  await assert.rejects(requireSquadTaskResume(Response.json({ ...checkpoint, sources: [task.source] }), task, 3));
  await assert.rejects(requireSquadTaskResume(Response.json(checkpoint, { status: 403 }), task, 3));

  const nextTask = {
    ...task, agent: "successor", from: task.agent, operation: "assign", taskRevision: 2,
    note: "Use the revised workbook.",
  } as const;
  const nextHandoff = {
    ...handoff, from: task.agent, to: nextTask.agent, operation: nextTask.operation, note: nextTask.note, cursor: 7,
  };
  const next = {
    ...context, owner: nextTask.agent, delegate: nextTask.agent, taskRevision: nextTask.taskRevision,
    handoff: nextHandoff, cursor: nextHandoff.cursor,
  };
  assert.equal(await requireSquadTaskResume(Response.json(next), nextTask), 7);
  for (const change of [{ from: task.owner }, { actor: task.agent }, { to: task.agent }, { operation: task.operation }]) {
    await assert.rejects(requireSquadTaskResume(Response.json({
      ...next, handoff: { ...nextHandoff, ...change },
    }), nextTask));
  }
});
