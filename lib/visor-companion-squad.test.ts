import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import vectors from "./identity/vectors/forum-authority.json";
import { createMemoryVisorCompanionSetStore } from "./visor-companion-set-store";
import { createVisorCompanionSquadService } from "./visor-companion-squad-service";
import {
  parseVisorCompanionResolveRequest,
  resolveVisorCompanionSquad,
  squadForumDestination,
  VISOR_COMPANION_AGENT_SCOPE,
} from "./visor-companion-squad";

const machineId = "11111111-1111-4111-8111-111111111111";
const setId = "22222222-2222-4222-8222-222222222222";
const gen = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function body(f: Awaited<ReturnType<typeof forumBotFixture>>, members: unknown[], generation = gen(1), evaluatedAt = f.now()) {
  return {
    version: 1,
    evaluatedAt,
    tenant: f.tenant,
    machineId,
    setId,
    setGeneration: generation,
    members,
  };
}

test("slice done check: Visor companion binding contract (#551)", async t => {
  const f = await forumBotFixture(t);
  const store = createMemoryVisorCompanionSetStore();
  const origin = "https://pilot.example.test";
  const snapshot = () => ({
    completeThrough: f.now(),
    rows: f.rows,
    history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
      principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
    })) },
  });
  const companion = randomUUID();
  const session = randomUUID();
  const generation = gen(1);
  const common = { squad: { forumId: f.forum, owner: f.owner.pub, label: "Pilot" }, origin, authority: FORUM_AUTHORITY_CONFIG,
    tenant: f.tenant, ownerPrincipal: f.owner.pub, store, clock: f.now, evaluatedAt: f.now(), snapshot: snapshot() };
  const first = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [
      { role: "companion", principal: f.b.pub, companion, session, generation },
      { role: "external", principal: f.a.pub },
    ]))! });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.body.destination, `${origin}/feed/squad?forum=${f.forum}`);
  assert.deepEqual(first.body.roster.map(row => row.principal).sort(), [f.a.pub, f.b.pub].sort());
  for (const replaced of [{ session: randomUUID(), principal: f.b.pub }, { session, principal: f.a.pub }]) {
    const result = await resolveVisorCompanionSquad({ ...common,
      request: parseVisorCompanionResolveRequest(body(f, [
        { role: "companion", ...replaced, companion, generation },
      ]))! });
    assert.deepEqual(result, { ok: false, reason: "stale-generation" });
  }
  const stale = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [
      { role: "companion", principal: f.b.pub, companion, session, generation },
    ], gen(2)))! });
  assert.equal(stale.ok, false);
  if (stale.ok) return;
  assert.equal(stale.reason, "stale-generation");
  const removed = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [{ role: "external", principal: f.a.pub }], gen(2)))! });
  assert.equal(removed.ok, true);
  if (!removed.ok) return;
  assert.deepEqual(removed.body.roster.map(row => row.principal), [f.a.pub]);
  const resurrected = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [
      { role: "companion", principal: f.b.pub, companion, session, generation },
    ], gen(1)))! });
  assert.equal(resurrected.ok, false);
  if (!resurrected.ok) assert.equal(resurrected.reason, "stale-generation");
  const sameGenRevive = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [
      { role: "companion", principal: f.b.pub, companion, session, generation },
      { role: "external", principal: f.a.pub },
    ], gen(2)))! });
  assert.equal(sameGenRevive.ok, false);
  if (!sameGenRevive.ok) assert.equal(sameGenRevive.reason, "stale-generation");
  const revoked = await resolveVisorCompanionSquad({ ...common, ownerPrincipal: f.b.pub, snapshot: snapshot(),
    request: parseVisorCompanionResolveRequest(body(f, [{ role: "external", principal: f.a.pub }], gen(3)))! });
  assert.equal(revoked.ok, false);
  assert.equal(revoked.reason, "owner");
  const wrongTenant = await resolveVisorCompanionSquad({ ...common, tenant: randomUUID(),
    request: parseVisorCompanionResolveRequest(body(f, [{ role: "external", principal: f.a.pub }], gen(4)))! });
  assert.equal(wrongTenant.ok, false);
  assert.equal(wrongTenant.reason, "tenant");
  assert.equal(VISOR_COMPANION_AGENT_SCOPE, "squad:visor-companion:resolve");
  const skewed = await resolveVisorCompanionSquad({ ...common, evaluatedAt: f.now(),
    request: parseVisorCompanionResolveRequest(body(f, [{ role: "external", principal: f.a.pub }], gen(5), f.now() - 120))! });
  assert.equal(skewed.ok, false);
  if (!skewed.ok) assert.equal(skewed.reason, "scope-or-time");
  const before = await store.read(f.tenant, f.owner.pub, machineId);
  const expired = await resolveVisorCompanionSquad({ ...common,
    request: parseVisorCompanionResolveRequest(body(f, [], gen(6)))!,
    authorizeWrite: async () => { f.tick(); return true; },
  });
  assert.deepEqual(expired, { ok: false, reason: "scope-or-time" });
  assert.deepEqual(await store.read(f.tenant, f.owner.pub, machineId), before);
});

test("parser rejects client roster forgery fields and tokenized destinations", () => {
  const helper = forumRotationTestPub(1);
  assert.equal(parseVisorCompanionResolveRequest(null), null);
  assert.equal(parseVisorCompanionResolveRequest({ version: 1 }), null);
  const forum = `forum_p_${"a".repeat(192)}_${"b".repeat(32)}`;
  assert.throws(() => squadForumDestination("http://insecure.example", forum));
  assert.throws(() => squadForumDestination("https://pilot.example.test", forum + "&token=x"));
  assert.equal(squadForumDestination("https://pilot.example.test", forum), `https://pilot.example.test/feed/squad?forum=${forum}`);
  const tenant = randomUUID();
  const valid = parseVisorCompanionResolveRequest({
    version: 1, evaluatedAt: 1, tenant, machineId, setId, setGeneration: gen(1),
    members: [{ role: "external", principal: helper }],
  });
  assert.ok(valid);
  assert.equal(parseVisorCompanionResolveRequest({ ...valid, members: [{ role: "external", principal: "bad" }] }), null);
  assert.equal(parseVisorCompanionResolveRequest({
    version: 1, evaluatedAt: 1, tenant, machineId, setId, setGeneration: gen(1),
    members: [{ role: "companion", principal: helper, companion: randomUUID() }],
  }), null);
});
test("the native resolver rechecks the enrolled grant before reserving the companion set", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://s3r.ch";
  const store = createMemoryVisorCompanionSetStore();
  let checks = 0;
  let revoked = true;
  const service = createVisorCompanionSquadService({
    origin, config: FORUM_AUTHORITY_CONFIG, tenant: f.tenant, store, clock: f.now,
    forum: f.forum,
    authenticateAgent: async request => {
      if (request.headers.get("authorization") !== "Bearer agent.fixture" || (++checks === 2 && revoked))
        return null;
      return { principal: f.owner.pub, agent: f.a.pub, delegationId: "a".repeat(64), scopes: [VISOR_COMPANION_AGENT_SCOPE] };
    },
    read: async () => ({
      completeThrough: f.now(), rows: f.rows,
      history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
        principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
      })) },
    }),
  });
  const request = (authorization?: string) => new Request(`${origin}/api/squad/${f.forum}/visor-companion`, {
    method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    body: JSON.stringify(body(f, [{ role: "external", principal: f.a.pub }])),
  });
  assert.equal((await service(request())).status, 403);
  assert.equal((await service(request("Bearer agent.fixture"))).status, 403);
  assert.equal((await store.read(f.tenant, f.owner.pub, machineId)).snapshot, null);
  revoked = false;
  const accepted = await service(request("Bearer agent.fixture"));
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).destination, `${origin}/feed/squad?forum=${f.forum}`);
});
