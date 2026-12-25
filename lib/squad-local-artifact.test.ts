import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import type { SeaPair } from "./identity/sea";
import { LOCAL_SQUAD_ARTIFACT_SCOPES, SQUAD_ARTIFACT_WRITE_SCOPE } from "./squad-agent-enrollment";
import { openLocalSquadArtifactPublisher } from "./squad-local-reporter";
import { createSquadProjectService } from "./squad-project-service";
import { createSquadProjectStore } from "./squad-project";
import { createSimulatedRecordStore } from "./visor-companion-set-store";
import { requireSquadTaskResume } from "../scripts/nightly-squad-enrollment";

test("local Squad artifacts follow signed task assignment and retain exact pricing sources across handoff", async t => {
  const f = await forumBotFixture(t);
  const at = f.now(), origin = "https://s3r.ch";
  const nodeId = randomUUID(), taskId = randomUUID(), briefId = randomUUID(), workbookId = randomUUID(), previewId = randomUUID();
  const briefRevision = randomUUID(), workbookRevision = randomUUID(), previewRevision = randomUUID();
  const agentKeys = new Map([["fixture.a", f.a.pub], ["fixture.b", f.b.pub]]);
  const grantIds = new Map([["fixture.a", "a".repeat(64)], ["fixture.b", "b".repeat(64)]]);
  const revoked = new Set<string>();
  const store = createSquadProjectStore(createSimulatedRecordStore(), f.tenant, f.forum);
  const signal = new AbortController().signal;
  let revokeAtRecheck = false, writeAuthChecks = 0, captureSignature = false;
  const signedRequests: Request[] = [];
  const service = createSquadProjectService({
    origin, squad: { forumId: f.forum, owner: f.owner.pub, label: "Squad" }, config: FORUM_AUTHORITY_CONFIG, store,
    clock: f.now,
    read: async () => ({
      completeThrough: at, rows: f.rows, history: {
        completeThrough: at, links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
          principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
        })),
      },
    }),
    authenticate: async request => {
      const key = request.headers.get("cookie");
      return key === f.owner.pub || key === f.a.pub ? { key } : null;
    },
    authenticateAgent: async (request, scopes) => {
      const token = request.headers.get("authorization")?.slice(7) ?? "";
      const agent = agentKeys.get(token), delegationId = grantIds.get(token);
      if (!agent || !delegationId || revoked.has(token)) return null;
      if (scopes.includes(SQUAD_ARTIFACT_WRITE_SCOPE)) {
        assert.deepEqual(scopes, LOCAL_SQUAD_ARTIFACT_SCOPES);
        if (revokeAtRecheck && ++writeAuthChecks === 2) return null;
      }
      return { principal: f.owner.pub, agent, delegationId };
    },
  });
  const forums = "https://plane.fixture.test/forums";
  const endpoint = origin + "/forums/" + f.forum + "/project";
  const browser = (body: object, key = f.owner.pub) => service(new Request(endpoint, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Cookie: key },
    body: JSON.stringify({ forum: f.forum, ...body }),
  }));
  const directory = await mkdtemp(join(tmpdir(), "squad-local-artifact-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  async function publisher(token: string, pair: SeaPair) {
    const pairFile = join(directory, token + ".key.json"), identityFile = join(directory, token + ".identity.json");
    const delegationId = grantIds.get(token);
    await writeFile(pairFile, JSON.stringify(pair), { mode: 0o600, flag: "wx" });
    await writeFile(identityFile, JSON.stringify({ version: 1, origin, authUrl: "https://auth.fixture.test/agent", forum: f.forum, pairFile, delegationId }),
      { mode: 0o600, flag: "wx" });
    return openLocalSquadArtifactPublisher(identityFile, async (url, init) => {
      assert.equal(init?.credentials, "omit");
      assert.equal(init?.redirect, "error");
      const request = new Request(url, init);
      if (String(url) === forums + "/" + f.forum + "/project") {
        if (captureSignature) signedRequests.push(request.clone());
        return service(new Request(endpoint, init));
      }
      if (String(url) === "https://auth.fixture.test/agent/challenge") {
        assert.deepEqual(await request.json(), { delegationId, forum: f.forum, scopes: [...LOCAL_SQUAD_ARTIFACT_SCOPES] });
        return Response.json({ challenge: "squad.fixture.challenge" });
      }
      assert.equal(String(url), "https://auth.fixture.test/agent/exchange");
      assert.equal((await request.json()).forum, f.forum);
      return Response.json({ tokenType: "Bearer", token });
    }, forums);
  }

  const first = await publisher("fixture.a", f.a), second = await publisher("fixture.b", f.b);
  assert.equal((await browser({ action: "node", id: nodeId, cursor: 0, parentId: null, title: "Briefing" })).status, 200);
  assert.equal((await browser({ action: "create-task", id: taskId, nodeId, outcome: "Prepare the partner briefing",
    issue: null, label: "partner-pilot", sources: ["https://example.test/pricing"] })).status, 200);
  const brief = { kind: "brief", draft: { taskId, artifactId: briefId, revisionId: briefRevision,
    base: null, markdown: "# Partner briefing\n10 seats for 30 days." } };
  await assert.rejects(first({ version: 1, taskRevision: 0, artifact: brief }, signal), /publication refused/);
  assert.equal((await browser({ action: "task-transition", operation: "handoff", taskId, taskRevision: 0,
    target: f.a.pub, note: "Draft brief and pricing" })).status, 200);
  const firstBrief = { version: 1, taskRevision: 1, artifact: brief };
  assert.equal((await browser({ action: "local-artifact", taskRevision: 1, artifact: brief })).status, 403);
  revokeAtRecheck = true;
  await assert.rejects(first(firstBrief, signal), /publication refused/);
  assert.equal((await store.read(signal)).project.briefs, undefined);
  revokeAtRecheck = false;
  const receipt = { version: 1, taskId, artifactId: briefId, revisionId: briefRevision };
  captureSignature = true;
  assert.deepEqual(await first(firstBrief, signal), receipt);
  captureSignature = false;
  const [firstSignedRequest] = signedRequests;
  assert.ok(firstSignedRequest);
  const signed = await firstSignedRequest.json();
  const tampered = await service(new Request(endpoint, {
    method: "POST", headers: firstSignedRequest.headers,
    body: JSON.stringify({ ...signed, artifact: { ...brief, draft: { ...brief.draft, markdown: "Unsigned change" } } }),
  }));
  assert.equal(tampered.status, 403);
  assert.deepEqual(await tampered.json(), { error: "artifact-signature" });
  const cursor = (await store.read(signal)).project.cursor;
  assert.deepEqual(await first(firstBrief, signal), receipt);
  assert.equal((await store.read(signal)).project.cursor, cursor);
  await assert.rejects(first({ ...firstBrief, artifact: { ...brief, draft: { ...brief.draft, markdown: "Changed" } } }, signal),
    /publication refused/);

  const inputs = { quantity: 10, unitPriceCents: 12_000, discountBps: 0 };
  await first({ version: 1, taskRevision: 1, artifact: { kind: "workbook",
    draft: { taskId, artifactId: workbookId, revisionId: workbookRevision, inputs } } }, signal);
  const copy = { title: "Offer", summary: "10 seats for 30 days", highlights: [], nextStep: "Review pricing" };
  const preview = { kind: "preview", draft: {
    taskId, artifactId: previewId, revisionId: previewRevision, base: null, briefRevisionId: briefRevision, workbookRevisionId: workbookRevision, copy,
  } };
  await first({ version: 1, taskRevision: 1, artifact: preview }, signal);
  const editedWorkbook = randomUUID();
  assert.equal((await browser({ action: "workbook-revise", taskId, base: workbookRevision,
    revisionId: editedWorkbook, inputs: { ...inputs, discountBps: 1000 } })).status, 200);
  const assigned = await browser({ action: "task-transition", operation: "assign", taskId, taskRevision: 1,
    target: f.b.pub, note: "Use the revised quote" });
  assert.equal(assigned.status, 200);
  const { activity } = await assigned.json();
  assert.deepEqual(activity.slice(-2).map(({ actor, from, to, operation }: {
    actor: string; from: string; to: string; operation: string;
  }) => ({ actor, from, to, operation })), [
    { actor: f.owner.pub, from: f.owner.pub, to: f.a.pub, operation: "handoff" },
    { actor: f.owner.pub, from: f.a.pub, to: f.b.pub, operation: "assign" },
  ]);
  const resume = (token: string, since: number) => service(new Request(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ action: "resume", forum: f.forum, taskId, since }),
  }));
  const previousAgent = await resume("fixture.a", cursor);
  assert.equal(previousAgent.status, 404);
  assert.deepEqual(await previousAgent.json(), { error: "task" });
  const handoff = {
    taskId, taskRevision: 2, nodeId, title: "Briefing", outcome: "Prepare the partner briefing",
    source: "https://example.test/pricing", note: "Use the revised quote",
    owner: f.owner.pub, from: f.a.pub, agent: f.b.pub, operation: "assign",
  } as const;
  const successorCursor = await requireSquadTaskResume(await resume("fixture.b", cursor), handoff);
  assert.ok(successorCursor > cursor);
  await requireSquadTaskResume(await resume("fixture.b", successorCursor), handoff, successorCursor);
  const editedPreview = randomUUID();
  const successorDraft = { kind: "preview", draft: {
    ...preview.draft, revisionId: editedPreview, base: previewRevision, workbookRevisionId: editedWorkbook,
  } };
  await assert.rejects(first({ version: 1, taskRevision: 2, artifact: successorDraft }, signal), /publication refused/);
  await assert.rejects(second({ version: 1, taskRevision: 1, artifact: successorDraft }, signal), /publication refused/);
  assert.deepEqual(await second({ version: 1, taskRevision: 2, artifact: successorDraft }, signal),
    { version: 1, taskId, artifactId: previewId, revisionId: editedPreview });
  const { project } = await store.read(signal);
  assert.deepEqual(project.previews?.[0]?.revisions.map(row => ({
    author: row.author, run: row.run, price: row.inputs.workbook.cents, cell: row.inputs.workbook.cell,
    workbook: row.inputs.workbook.revisionId, editedBy: row.inputs.workbook.author,
  })), [
    { author: f.a.pub, run: null, price: 120000, cell: "B5", workbook: workbookRevision, editedBy: f.a.pub },
    { author: f.b.pub, run: null, price: 108000, cell: "B5", workbook: editedWorkbook, editedBy: f.owner.pub },
  ]);
  revoked.add("fixture.b");
  await assert.rejects(second({ version: 1, taskRevision: 2, artifact: successorDraft }, signal), /publication refused/);
  revoked.delete("fixture.b");
  const managed = await store.read(signal);
  managed.project.ledger.push({
    taskId, taskRevision: 2, cursor: managed.project.cursor, requestedBy: f.owner.pub,
    delegate: f.b.pub, botId: f.botB, delegationId: grantIds.get("fixture.b"),
    assignmentId: randomUUID(), sessionId: randomUUID(), sourceTaskId: randomUUID(), intentDigest: "fixture",
    context: { task: managed.project.tasks[0], branch: managed.project.nodes },
    status: "accepted", leaseUntil: 0, planeTaskId: randomUUID(),
  });
  await store.save(managed.project, managed.etag, signal);
  await assert.rejects(second({ version: 1, taskRevision: 2, artifact: successorDraft }, signal), /publication refused/);
  assert.equal((await store.read(signal)).project.previews?.[0]?.revisions.length, 2);
});
