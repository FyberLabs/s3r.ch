import { withSecretFiles } from "../scripts/secret-file-fixtures";
import { createSeaPair } from "@/lib/identity/sea";
import { serveSquadProject } from "./squad-project-runtime";
import { createTestForumAuthority } from "./identity/forum-authority.test-helpers";
import assert from "node:assert/strict";
import test from "node:test";

import {  type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { signForumAuthorityRow } from "./identity/forum-authority-sign";
import { createBotStatementAdmission } from "./forum-bot-statement-admission";
import { createForumAuthorityService } from "./forum-authority-service";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { seaToPrincipalKey } from "./identity/forum-check";
import { mintSquadForumId } from "./squad-forum-mint";
import type { SeaPair } from "./identity/sea";


function mockSource(rows: ForumAuthoritySnapshot["rows"], accounts: string[]) {
  let snapshot: ForumAuthoritySnapshot = {
    completeThrough: 100,
    history: {
      completeThrough: 100,
      links: [],
      accounts: accounts.map(principal => ({ principal, rotations: [], revocations: [], genesisEpubBindings: [] })),
    },
    rows: [...rows],
  };
  return {
    async read(_at?: number, _signal?: AbortSignal) {
      return { snapshot: structuredClone(snapshot), fence: "fence-1" };
    },
    async append(_fence: string, additions: ForumAuthoritySnapshot["rows"]) {
      snapshot = { ...snapshot, rows: [...snapshot.rows, ...additions.map(row => ({ ...row }))] };
      return true;
    },
  };
}

async function bootstrapForum(owner: SeaPair, forumId: string, at = 100) {
  const sign = (kind: AuthorityKind, fields: object) => {
    const row = { issuedAt: at - 10, ...fields, sig: "pending" };
    const parsed = parseForumAuthority(kind, row);
    assert.ok(parsed);
    row.sig = signForumAuthorityRow(kind, row, Buffer.from(owner.priv, "base64url"), owner.pub);
    return { kind, soul: parsed.soul, record: row };
  };
  return [
    sign("object", { object: forumId, owner: owner.pub }),
    sign("see", { owner: owner.pub, object: forumId, accessor: owner.pub, stated: 1, hamState: 1, from: at - 20, until: at + 1000 }),
    sign("post", { owner: owner.pub, object: forumId, accessor: owner.pub, stated: 1, hamState: 1, from: at - 20, until: at + 1000 }),
  ];
}

test("two owners cannot write each other's squad forums without a grant", async () => {
  const [ownerA, ownerB] = await Promise.all([createSeaPair(), createSeaPair()]);
  const forumA = mintSquadForumId(ownerA.pub, "a".repeat(32));
  const forumB = mintSquadForumId(ownerB.pub, "b".repeat(32));
  const rowsA = await bootstrapForum(ownerA, forumA);
  const rowsB = await bootstrapForum(ownerB, forumB);
  const source = mockSource([...rowsA, ...rowsB], [ownerA.pub, ownerB.pub]);
  const origin = "https://s3r.ch";
  const auth = (key: string) => async () => ({ key });
  const statementsA = createBotStatementAdmission({
    origin, config: FORUM_AUTHORITY_CONFIG, authenticate: auth(ownerA.pub), source, clock: () => 100,
  });
  const statementsB = createBotStatementAdmission({
    origin, config: FORUM_AUTHORITY_CONFIG, authenticate: auth(ownerB.pub), source, clock: () => 100,
  });
  const authority = createForumAuthorityService({
    origin, config: FORUM_AUTHORITY_CONFIG, authenticate: auth(ownerA.pub),
    forumAuthority: (c, clk) => createTestForumAuthority(c, clk),
    read: async at => (await source.read(at, new AbortController().signal)).snapshot, clock: () => 100,
  });
  const graph = createTestForumAuthority(FORUM_AUTHORITY_CONFIG, () => 100);
  const verified = await graph.refresh((await source.read(100, new AbortController().signal)).snapshot, 100);
  assert.ok(verified.ok);
  assert.equal(graph.graph.ownerOf(forumA, 100), ownerA.pub);
  assert.equal(graph.graph.ownerOf(forumB, 100), ownerB.pub);
  assert.equal(graph.graph.checkForumSee(forumA, ownerB.pub, 100).allowed, false);

  const object = `stmt_${seaToPrincipalKey(ownerB.pub)}_${"c".repeat(32)}`;
  const row = { issuedAt: 90, object, owner: ownerB.pub, sig: "pending" };
  const parsed = parseForumAuthority("object", row);
  assert.ok(parsed);
  row.sig = signForumAuthorityRow("object", row, Buffer.from(ownerB.priv, "base64url"), ownerB.pub);
  const stmtRow = { kind: "object" as const, soul: parsed.soul, record: row };
  const bWriteA = await statementsB(new Request(origin + "/api/squad/statement", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, forumId: forumA, owner: ownerA.pub, evaluatedAt: 100, rows: [stmtRow] }),
  }));
  assert.equal(bWriteA.status, 403);

  const aReadB = await authority(new Request(origin + "/api/squad/authority", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", Cookie: "ignored" },
    body: JSON.stringify({ version: 1, forumId: forumB, owner: ownerB.pub, evaluatedAt: 100 }),
  }));
  assert.equal(aReadB.status, 403);
});
test("project records and task ownership stay inside the requested Squad", async () => {
  const [ownerA, ownerB] = await Promise.all([createSeaPair(), createSeaPair()]);
  const forumA = mintSquadForumId(ownerA.pub, "a".repeat(32));
  const forumB = mintSquadForumId(ownerB.pub, "b".repeat(32));
  const source = mockSource([
    ...await bootstrapForum(ownerA, forumA), ...await bootstrapForum(ownerB, forumB),
  ], [ownerA.pub, ownerB.pub]);
  const origin = "https://s3r.ch";
  const tenant = "11111111-1111-4111-8111-111111111111";
  const env = withSecretFiles({ S3RCH_IDENTITY_REPLAY_ORIGIN: "https://storage.example", S3RCH_IDENTITY_REPLAY_TENANT_ID: tenant,
    S3RCH_STATEMENT_SOURCE_TENANT_ID: tenant, S3RCH_SERVICE_CREDENTIAL: "signup-fixture",
    S3RCH_SQUAD_ROSTER_CREDENTIAL: "squad-fixture" });
  const rows = new Map<string, { bytes: Uint8Array; etag: string }>();
  let writes = 0;
  let reads = 0;
  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(new Headers(init?.headers).get("x-api-key"), env.S3RCH_SQUAD_ROSTER_CREDENTIAL);
    assert.equal(new Headers(init?.headers).get("x-tenant-id"), tenant);
    if (url.endsWith("/access")) return new Response(null, { status: 404 });
    if (init?.method === "GET") {
      const row = rows.get(url);
      reads++;
      return row ? new Response(new Uint8Array(row.bytes), { headers: { ETag: row.etag } })
        : new Response(null, { status: 404 });
    }
    assert.equal(init?.method, "PUT");
    const bytes = new Uint8Array(await new Response(init?.body).arrayBuffer());
    const row = rows.get(url);
    const headers = new Headers(init?.headers);
    if (row ? headers.get("if-match") !== row.etag : headers.get("if-none-match") !== "*")
      return new Response(null, { status: 412 });
    const etag = `"${(++writes).toString(16).padStart(64, "0")}"`;
    rows.set(url, { bytes, etag });
    return new Response(null, { status: row ? 204 : 201, headers: { ETag: etag } });
  };
  const server = { origin, config: FORUM_AUTHORITY_CONFIG,
    source: { read: async () => (await source.read()).snapshot },
    services: { authenticate: async (request: Request) => ({ key: request.headers.get("x-fixture-key")! }) } };
  const post = (key: string, forum: string, fields: object) => serveSquadProject(new Request(
    origin + "/api/squad/" + forum + "/project", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Fixture-Key": key },
      body: JSON.stringify({ forum, ...fields }),
    }), forum, server, env, () => 100, transport);

  const nodeId = "22222222-2222-4222-8222-222222222222";
  const taskId = "33333333-3333-4333-8333-333333333333";
  const node = { action: "node", cursor: 0, id: nodeId, parentId: null, title: "Partner briefing" };
  assert.equal((await post(ownerA.pub, forumA, node)).status, 200);
  assert.equal((await post(ownerB.pub, forumB, node)).status, 200);
  assert.equal(rows.size, 2);

  const before = reads;
  assert.equal((await post(ownerB.pub, forumA, { action: "board" })).status, 403);
  assert.equal((await post(ownerB.pub, forumA, node)).status, 403);
  assert.equal((await post(ownerA.pub, mintSquadForumId(ownerA.pub, "c".repeat(32)), { action: "board" })).status, 404);
  assert.equal(reads, before);

  assert.equal((await post(ownerA.pub, forumA, { action: "create-task", id: taskId, nodeId, label: "pricing",
    outcome: "Price the proposal", issue: null, sources: [] })).status, 200);
  const transition = { action: "task-transition", taskId, operation: "release", taskRevision: 0, target: null, note: "Ready for review" };
  assert.equal((await post(ownerA.pub, forumA, transition)).status, 200);
  const results = await Promise.all([1, 2].map(() => post(ownerA.pub, forumA,
    { ...transition, operation: "claim", taskRevision: 1, note: "" })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const board = await (await post(ownerA.pub, forumA, { action: "board" })).json();
  assert.equal(board.tasks[0].owner, ownerA.pub);
  assert.deepEqual(board.activity.map((entry: { operation: string }) => entry.operation), ["create", "release", "claim"]);

  const artifactId = "44444444-4444-4444-8444-444444444444";
  const revisionId = "55555555-5555-4555-8555-555555555555";
  const nextRevision = "66666666-6666-4666-8666-666666666666";
  assert.equal((await post(ownerA.pub, forumA, { action: "brief-create", taskId, artifactId, revisionId,
    markdown: "# Partner briefing" })).status, 200);
  const review = (kind: string, revision: string = revisionId) => post(ownerA.pub, forumA, {
    action: "brief-review", taskId, id: crypto.randomUUID(), kind, revisionId: revision, lines: null, text: "",
  });
  assert.equal((await review("detail-approve")).status, 409);
  assert.equal((await review("shape-approve")).status, 200);
  assert.equal((await review("approve")).status, 409);
  assert.equal((await review("detail-approve")).status, 200);
  const finalConfig = { action: "brief-final-config", taskId, revisionId, reviewer: ownerA.pub, mode: "approval" };
  const finalDecision = { action: "brief-final-decision", taskId, revisionId, decision: "approved" };
  assert.equal((await post(ownerA.pub, forumA, finalConfig)).status, 200);
  assert.equal((await post(ownerA.pub, forumA, finalDecision)).status, 403);
  assert.equal((await review("approve")).status, 200);
  const inbox = await (await post(ownerA.pub, forumA, { action: "board" })).json();
  assert.deepEqual(inbox.reviewNotices, [{ taskId, revision: revisionId, mode: "approval" }]);
  const decided = await post(ownerA.pub, forumA, finalDecision);
  assert.equal(decided.status, 200);
  assert.deepEqual((await decided.json()).brief.finalReview.decisions, [{ kind: "approved", at: 100 }]);
  assert.equal((await post(ownerA.pub, forumA, { action: "brief-revise", taskId, base: revisionId,
    revisionId: nextRevision, markdown: "# Revised partner briefing" })).status, 200);
  assert.equal((await review("approve", nextRevision)).status, 409);
  assert.equal((await review("approve")).status, 409);

  const dependencyId = "77777777-7777-4777-8777-777777777777";
  const dependency = { action: "create-task", id: dependencyId, nodeId, outcome: "Confirm pricing source",
    label: "pricing", issue: null, sources: [] };
  assert.equal((await post(ownerA.pub, forumA, dependency)).status, 200);
  const refine = { action: "refine-task", taskId, taskRevision: 2, stage: "execution",
    outcome: "Price the updated proposal", dependencies: [dependencyId], note: "" };
  assert.equal((await post(ownerA.pub, forumA, refine)).status, 200);
  assert.equal((await post(ownerA.pub, forumA, { ...refine, taskId: dependencyId, taskRevision: 0,
    dependencies: [taskId] })).status, 409);
  assert.equal((await post(ownerA.pub, forumA, { ...transition, operation: "complete", taskRevision: 3 })).status, 409);
  assert.equal((await post(ownerA.pub, forumA, { ...transition, taskId: dependencyId, operation: "complete" })).status, 200);
  assert.equal((await post(ownerA.pub, forumA, { ...transition, operation: "complete", taskRevision: 3 })).status, 200);
});
