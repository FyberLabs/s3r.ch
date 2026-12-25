import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { SignJWT } from "jose";
import { createAclStatementSource } from "./acl-statement-source-server";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { readForumSignature } from "./forum-sign";
import { openVisorForumReporter } from "./forum-visor-reporter";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { verifyForumKeySignature } from "./identity/forum-key-signature";
import { seaSessionCookieNames } from "./identity/sea-session-http";
import { createSquadProjectStore } from "./squad-project";
import { createSquadProjectService } from "./squad-project-service";
import { createSimulatedRecordStore } from "./visor-companion-set-store";

test("Visor publication uses ACL's exact Plane decision and commits only to the current Squad assignment", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://s3r.ch", aclOrigin = "https://acl.example.test", scope = "squad-statements";
  const { tenant, forum } = f;
  const delegationId = createHash("sha256").update(randomUUID()).digest("hex");
  const taskId = randomUUID(), nodeId = randomUUID(), taskRevision = 3;
  const report = { tenant, botId: f.botA, assignmentId: randomUUID(), sessionId: randomUUID(),
    taskId: randomUUID(), deliveryId: randomUUID(), forumId: forum, principal: f.a.pub, status: "completed" };
  const signal = new AbortController().signal;
  const store = createSquadProjectStore(createSimulatedRecordStore(), tenant, forum);
  const fresh = await store.read(signal);
  const node = { id: nodeId, parentId: null, title: "Partner pilot" };
  const task = { id: taskId, nodeId, outcome: "Deliver the pilot", label: "pricing" as const,
    issue: null, sources: ["https://sources.example.test/prices"], owner: f.owner.pub, revision: taskRevision };
  fresh.project.cursor = 5;
  fresh.project.nodes.push(node);
  fresh.project.tasks.push({ ...task, revision: taskRevision + 1 });
  fresh.project.ledger.push({ taskId, taskRevision, cursor: 5, requestedBy: f.owner.pub, delegate: f.a.pub,
    botId: f.botA, delegationId, assignmentId: report.assignmentId, sessionId: report.sessionId, sourceTaskId: randomUUID(),
    intentDigest: "a".repeat(64), context: { task, branch: [node] }, status: "accepted", leaseUntil: 0, planeTaskId: report.taskId });
  await store.save(fresh.project, fresh.etag, signal);

  type Envelope = Record<string, string | number>;
  const decisions = new Map<Envelope["artifact_kind"], Envelope>();
  let aclCalls = 0, revoked = false, decisionStatus = 200, wrongDigest = false;
  let duringDecision: (() => Promise<void>) | undefined;
  const source = createAclStatementSource({ origin: aclOrigin, tenant, scope, apiKey: "fixture-service-key" },
    async (url, init) => {
      aclCalls++;
      assert.equal(String(url), aclOrigin + "/api/v1/acl/sociacl/statements/" + scope + "/forum-publication");
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-tenant-id"), tenant);
      assert.equal(headers.get("x-api-key"), "fixture-service-key");
      assert.equal(headers.get("cookie"), null);
      const envelope = JSON.parse(init?.body as string) as Envelope;
      const { artifact_kind, digest, signature } = envelope;
      assert.deepEqual(envelope, { version: 1, bot_id: f.botA, forum_id: forum, task_id: report.taskId,
        assignment_id: report.assignmentId, session_id: report.sessionId, delivery_id: report.deliveryId,
        delegation_id: delegationId, principal: f.a.pub, artifact_kind, digest, signature });
      // Independently spell out Plane's published length-prefixed transcript.
      const transcript = Buffer.concat(["squad-plane-artifact-publication-v1", tenant, f.botA, forum, report.taskId,
        report.assignmentId, report.sessionId, report.deliveryId, delegationId, f.a.pub, artifact_kind, digest]
        .map(field => {
          const bytes = Buffer.from(String(field));
          const size = Buffer.alloc(4);
          size.writeUInt32LE(bytes.length);
          return Buffer.concat([size, bytes]);
        }));
      assert.equal(verifyForumKeySignature(f.a.pub, signature, transcript), true);
      if (revoked) return new Response(null, { status: 403 });
      if (decisionStatus !== 200) return new Response(null, { status: decisionStatus });
      if (wrongDigest) return Response.json({ version: 1, digest: "0".repeat(64) });
      const before = decisions.get(artifact_kind);
      if (before && before.digest !== digest) return new Response(null, { status: 409 });
      if (before) assert.deepEqual(envelope, before);
      decisions.set(artifact_kind, envelope);
      await duringDecision?.();
      return Response.json({ version: 1, digest });
    }, f.now);

  const cookie = seaSessionCookieNames()[0];
  const service = createSquadProjectService({
    origin, squad: { forumId: forum, owner: f.owner.pub, label: "Squad" },
    config: FORUM_AUTHORITY_CONFIG, store, clock: f.now, authorizeManagedArtifact: source.authorizeManagedArtifact,
    authenticate: async request => request.headers.get("cookie") === cookie + "=proof" ? { key: f.a.pub } : null,
    read: async at => ({
      completeThrough: at, rows: f.rows,
      history: { completeThrough: at, links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
        principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
      })) },
    }),
  });
  type PublicationRequest = { taskRevision: number; artifact: { draft: { markdown: string } };
    publication: { assignment_id: string } };
  let changeSubmission: ((body: PublicationRequest) => void) | undefined;
  let challenge: string, lastProjectStatus = 0;
  const routes = { authUrl: "https://auth.example/agent", forumsUrl: "https://plane.example/forums" };
  const fetchSite: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    assert.equal(request.headers.get("cookie"), null);
    if (request.url === routes.authUrl + "/challenge") {
      assert.deepEqual(await request.json(), { key: f.a.pub });
      const now = Math.floor(Date.now() / 1000);
      challenge = await new SignJWT({}).setProtectedHeader({ alg: "HS256", typ: "s3rch-identity-challenge-v1" })
        .setIssuer(origin).setAudience(origin).setSubject(f.a.pub).setJti("a".repeat(64)).setIssuedAt(now)
        .setExpirationTime(now + 60).sign(new Uint8Array(32));
      return Response.json({ challenge });
    }
    if (request.url === routes.authUrl + "/exchange") {
      const proof = await request.json();
      assert.equal(proof.challenge, challenge);
      assert.equal(await readForumSignature(proof.signature, f.a.pub), challenge);
      return Response.json({ tokenType: "Bearer", token: "fixture.proof" });
    }
    assert.equal(request.url, routes.forumsUrl + "/" + forum + "/project");
    assert.equal(request.headers.get("authorization"), "Bearer fixture.proof");
    const body = await request.json();
    if (body.action === "managed-artifact") changeSubmission?.(body);
    const response = await service(new Request(origin + "/forums/" + forum + "/project", { method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie + "=proof" }, body: JSON.stringify(body) }));
    lastProjectStatus = response.status;
    return response;
  };
  const stateDirectory = mkdtempSync(join(tmpdir(), "squad-managed-publish-"));
  t.after(() => rmSync(stateDirectory, { recursive: true, force: true }));
  const pairFile = join(stateDirectory, "pair.json"), configFile = join(stateDirectory, "reporter.json");
  writeFileSync(pairFile, JSON.stringify(f.a), { mode: 0o600 });
  writeFileSync(configFile, JSON.stringify({ version: 1, tenant, botId: f.botA, forumId: forum, principal: f.a.pub,
    owner: f.owner.pub, origin, peer: origin + "/gun", pairFile, stateDirectory, readers: [],
    authority: FORUM_AUTHORITY_CONFIG }), { mode: 0o600 });
  let reporter = openVisorForumReporter(configFile, fetchSite, routes);
  const brief = { kind: "brief", draft: { taskId, artifactId: randomUUID(), revisionId: randomUUID(), base: null,
    markdown: "# Partner pilot\nTen seats." } };
  const workbook = { kind: "workbook", draft: { taskId, artifactId: randomUUID(), revisionId: randomUUID(),
    inputs: { quantity: 10, unitPriceCents: 12000, discountBps: 0 } } };
  const preview = { kind: "preview", draft: { taskId, artifactId: randomUUID(), revisionId: randomUUID(), base: null,
    briefRevisionId: brief.draft.revisionId, workbookRevisionId: workbook.draft.revisionId,
    copy: { title: "Partner pilot", summary: "Ten seats.", highlights: [], nextStep: "Confirm the quote." } } };
  const publish = (artifact: object) => reporter.report({ version: 1, report, artifact }, signal);
  const refused = async (artifact: object, status: number) => {
    const before = await store.read(signal);
    await assert.rejects(publish(artifact), /publication refused/);
    assert.equal(lastProjectStatus, status);
    assert.deepEqual(await store.read(signal), before);
  };

  changeSubmission = body => { body.artifact.draft.markdown = "Changed after signing"; };
  await refused(brief, 403);
  changeSubmission = body => { body.taskRevision--; };
  await refused(brief, 409);
  changeSubmission = body => { body.publication.assignment_id = randomUUID(); };
  await refused(brief, 409);
  changeSubmission = undefined;
  assert.equal(aclCalls, 0);

  revoked = true;
  await refused(brief, 403);
  revoked = false;
  decisionStatus = 409;
  await refused(brief, 409);
  decisionStatus = 503;
  await refused(brief, 503);
  decisionStatus = 200;
  wrongDigest = true;
  await refused(brief, 503);
  wrongDigest = false;
  assert.equal(aclCalls, 4);

  for (const artifact of [brief, workbook, preview]) {
    const { artifactId, revisionId } = artifact.draft;
    const receipt = { version: 1, taskId, artifactId, revisionId };
    if (artifact === preview) {
      duringDecision = async () => {
        const concurrent = await store.read(signal);
        concurrent.project.cursor++;
        await store.save(concurrent.project, concurrent.etag, signal);
      };
      await assert.rejects(publish(artifact), /publication refused/);
      assert.equal(lastProjectStatus, 409);
      assert.equal((await store.read(signal)).project.previews, undefined);
      duringDecision = undefined;
    }
    assert.deepEqual(await publish(artifact), receipt);
    if (artifact === brief) reporter = openVisorForumReporter(configFile, fetchSite, routes);
    const saved = await store.read(signal);
    assert.deepEqual(await publish(artifact), receipt);
    assert.deepEqual(await store.read(signal), saved);
  }
  const { project } = await store.read(signal);
  assert.equal(project.cursor, 9);
  assert.equal(project.briefs?.[0].revisions[0].markdown, brief.draft.markdown);
  assert.deepEqual(project.workbooks?.[0].revisions[0].inputs, workbook.draft.inputs);
  assert.equal(project.previews?.[0].revisions[0].inputs.workbook.cents, 120000);
  for (const rows of [project.briefs, project.workbooks, project.previews]) {
    assert.equal(rows?.length, 1);
    assert.equal(rows?.[0].taskId, taskId);
    assert.equal(rows?.[0].revisions.length, 1);
    assert.equal(rows?.[0].revisions[0].author, f.a.pub);
    assert.deepEqual(rows?.[0].revisions[0].run, { taskId: report.taskId, deliveryId: report.deliveryId });
  }

  const altered = { ...brief, draft: { ...brief.draft, markdown: "Different content with the same IDs" } };
  const beforeAltered = await store.read(signal);
  await assert.rejects(publish(altered), /delivery changed/);
  assert.deepEqual(await store.read(signal), beforeAltered);
  revoked = true;
  await refused(brief, 403);
  revoked = false;

  // Even an exact retry refuses a reassignment during the ACL call.
  duringDecision = async () => {
    const concurrent = await store.read(signal);
    concurrent.project.tasks[0].owner = f.b.pub;
    concurrent.project.tasks[0].revision++;
    concurrent.project.cursor++;
    await store.save(concurrent.project, concurrent.etag, signal);
  };
  await assert.rejects(publish(preview), /publication refused/);
  assert.equal(lastProjectStatus, 409);
  duringDecision = undefined;
  const reassigned = await store.read(signal);
  assert.deepEqual(reassigned.project.previews, project.previews);
  await refused(brief, 409);
});
