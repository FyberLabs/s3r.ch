import { prepareSquad } from "./squad-owner-journal";
import { agentDelegationBytes, agentRevocationBytes } from "sociacl-ids";
import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { base64url } from "jose";
import { planeOwner } from "./squad-plane-owner";

const tenant = "00000000-0000-4000-8000-000000000001";
const bot = "00000000-0000-4000-8000-000000000002";
const origin = "https://plane.example";
const forum = "forum_fixture";
function identity(n: number) {
  const secret = new Uint8Array(48).fill(n);
  const point = p384.getPublicKey(secret, false);
  const pub = base64url.encode(point.slice(1, 49)) + "." + base64url.encode(point.slice(49));
  return { pub, priv: base64url.encode(secret), epub: "", epriv: "" };
}
const pair = identity(17);
const agent = identity(18).pub;
const jwt = (data: object) => "e30." + base64url.encode(JSON.stringify(data)) + ".eA";
const domain = "squad-plane-account-link-v1";

function verify(fields: string[], signature: string) {
  const bytes = Buffer.concat(fields.map(field => {
    const data = Buffer.from(field);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.length);
    return Buffer.concat([length, data]);
  }));
  assert.ok(p384.verify(base64url.decode(signature), bytes,
    p384.getPublicKey(base64url.decode(pair.priv)), { lowS: false }));
}

function fixture(change: object = {}) {
  const exp = Math.floor(Date.now() / 1000) + 180;
  const nonce = "a".repeat(64);
  const challenge = jwt({ exp, nonce, jti: bot, iss: origin, aud: domain, owner_id: bot,
    tenant_id: tenant, owner_sub: "owner", purpose: "squad-account-link", ...change });
  const calls: string[] = [];
  const session = { token: jwt({ principal: pair.pub, currentKey: pair.pub, sub: "owner" }), principal: pair.pub, key: pair.pub };
  const context = {
    origin, tenant, session: () => session, verify: async () => pair.pub,
    async send(input: RequestInfo | URL, init?: RequestInit) {
      const path = String(input).slice((origin + "/api/v1/hypermesh/squad/").length);
      calls.push(path);
      assert.equal(new Headers(init?.headers).get("X-Tenant-ID"), null);
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + session.token);
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      const body = JSON.parse(String(init?.body));
      if (path === "account-link/challenge") return Response.json({ version: 1, challenge, expires_at: exp });
      if (path === "account-link/submit") {
        verify([domain, origin, domain, bot, nonce, String(exp), tenant, "owner", bot, pair.pub], body.signature);
        assert.equal(body.challenge, challenge);
        return Response.json({ version: 1, link_id: bot });
      }
      assert.equal(init?.method, "PUT");
      verify(["squad-plane-bot-binding-v1", tenant, forum, bot, pair.pub, agent, String(body.issued_at)], body.sig);
      return Response.json({ version: 1, binding_id: bot });
    },
  };
  return { context, session, calls, owner: planeOwner(pair, forum, context, new AbortController().signal) };
}

test("Plane receives owner signatures over its exact little-endian fields", async () => {
  const { owner, calls } = fixture();
  await owner.link();
  await owner.bind(bot, agent);
  assert.deepEqual(calls, ["account-link/challenge", "account-link/submit", "bot-bindings"]);
});

test("foreign, expired and wrong-purpose challenges stop before submit", async () => {
  for (const change of [{ tenant_id: bot }, { owner_sub: "other" }, { exp: 1 }, { purpose: "other" }]) {
    const { owner, calls } = fixture(change);
    await assert.rejects(owner.link());
    assert.deepEqual(calls, ["account-link/challenge"]);
  }
});

test("session changes, revoked ownership and refused writes never report success", async () => {
  const { owner, context, session, calls } = fixture();
  context.verify = async () => agent;
  await assert.rejects(owner.bind(bot, agent));
  assert.deepEqual(calls, []);
  context.verify = async () => { session.token = "other"; return pair.pub; };
  await assert.rejects(owner.link());
  assert.deepEqual(calls, ["account-link/challenge"]);
  const refused = fixture();
  refused.context.send = async () => new Response(null, { status: 403 });
  await assert.rejects(refused.owner.bind(bot, agent));
});

test("the Squad journal admits one signed grant and revokes that exact grant", async () => {
  const { context } = fixture();
  const { scope, forum, rotation } = await prepareSquad(pair);
  const successor = Uint8Array.from([4, ...base64url.decode(rotation.nextKey.replace(".", ""))]);
  const audience = "https://site.example";
  const intents: string[] = [];
  let wrongSession = false;
  const rows: { kind: string; record: { agent: string; delegationId: string } }[] = [];
  const fence = "e".repeat(64);
  const client = planeOwner(pair, forum, {
    ...context, journal: { scope, audience },
    async send(input, init) {
      const body = JSON.parse(String(init?.body));
      const taskBase = origin + "/api/v1/hypermesh/bots/" + bot + "/forum/";
      if (input === taskBase + "tasks" || input === taskBase + "control") {
        if (body.kind) {
          const submission = JSON.parse(Buffer.from(body.submission_base64, "base64").toString());
          assert.equal(submission.prompt, "Read the project brief 📄");
          assert.equal(submission.tenant_id, tenant);
          assert.match(submission.task_id, /^[a-f0-9-]{14}8[a-f0-9]{3}-[89ab]/);
          intents.push(submission.task_id);
        } else {
          assert.deepEqual(Object.keys(body).sort(), ["action", "assignment_id", "delegation_id",
            "forum_id", "session_id", "source_task_id", "version"]);
          intents.push(body.action);
        }
        return Response.json({ version: 1, task_id: intents[0], tenant_id: tenant, bot_id: bot,
          assignment_id: body.assignment_id, session_id: wrongSession ? "other" : body.session_id,
          forum: { id: forum, source_task_id: body.source_task_id, principal: agent, kind: "local" },
          desired: body.action === "pause" ? "paused" : "running" });
      }
      const base = origin + "/api/v1/acl/sociacl/delegations/" + scope;
      if (input === base + "/snapshot")
        return Response.json({ fence, snapshot: { completeThrough: body.evaluatedAt, audience, rows } });
      assert.equal(input, base + "/append");
      assert.equal(body.fence, fence);
      for (const { kind, record } of body.rows) {
        const { sig, ...unsigned } = record;
        const bytes = kind === "delegation" ? agentDelegationBytes(unsigned) : agentRevocationBytes(unsigned);
        assert.equal(record.principal, pair.pub);
        assert.ok(p384.verify(base64url.decode(sig), bytes, successor, { lowS: false }));
      }
      rows.push(...body.rows);
      return Response.json({ ok: true });
    },
  }, new AbortController().signal);
  await client.delegate(agent, "approve");
  assert.equal(rows[0].record.agent, agent);
  await assert.rejects(client.delegate(agent, "approve"));
  const task = { bot, agent, device: crypto.randomUUID(), session: crypto.randomUUID(),
    assignment: crypto.randomUUID(), operation: crypto.randomUUID(), source: crypto.randomUUID(),
    workspace: "/work/project", destination: "fixture", prompt: "Read the project brief 📄", limit: 128 };
  const { id, delegation } = await client.task(task);
  assert.equal((await client.task(task)).id, id);
  assert.equal((await client.task(task, { action: "pause", delegation })).desired, "paused");
  wrongSession = true;
  await assert.rejects(client.task(task, { action: "resume", delegation }));
  await client.delegate(agent, "revoke");
  await assert.rejects(client.task(task));
  await assert.rejects(client.task(task, { action: "resume", delegation }));
  assert.deepEqual(intents, [id, id, "pause", "resume"]);
  const { parseAgentDelegation } = await import("sociacl-ids");
  const parsed = parseAgentDelegation(rows[0].record);
  assert.ok(parsed.ok);
  assert.equal(rows[1].record.delegationId, parsed.value.id);
  await assert.rejects(client.delegate(agent, "revoke"));
  assert.deepEqual(rows.map(row => row.kind), ["delegation", "revocation"]);
});

test("invalid API configuration is explicit", () => {
  const { context } = fixture();
  for (const origin of ["", "invalid", "http://example.com"]) {
    assert.throws(() => planeOwner(pair, forum, { ...context, origin }, new AbortController().signal),
      /NEXT_PUBLIC_SEA_AUTH_ORIGIN/);
  }
});
