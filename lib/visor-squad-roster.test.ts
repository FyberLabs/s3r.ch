import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { StatementSourceConflict } from "./acl-graph-source-server";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createRecordVisorCompanionSetStore, createSimulatedRecordStore } from "./visor-companion-set-store";
import { createVisorCompanionSquadService } from "./visor-companion-squad-service";
import { VISOR_COMPANION_AGENT_SCOPE } from "./visor-companion-squad";
import { readVisorSquadRoster } from "./visor-squad-roster-client";
import { createVisorSquadRosterHandler } from "./visor-squad-roster-server";

test("signed-in Squad reads the registered participants and drops a removed companion", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://squad.example.test";
  const records = createSimulatedRecordStore();
  const store = createRecordVisorCompanionSetStore(records, f.forum);
  const browserStore = createRecordVisorCompanionSetStore(records, f.forum);
  const companion = { role: "companion", principal: f.b.pub, companion: randomUUID(),
    session: randomUUID(), generation: randomUUID() };
  const external = { role: "external", principal: f.a.pub };
  const machineId = randomUUID(), setId = randomUUID(), setGeneration = randomUUID();
  let authorityRows = f.rows;
  const snapshot = async () => ({
    completeThrough: f.now(), rows: authorityRows,
    history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
      principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
    })) },
  });
  const resolve = createVisorCompanionSquadService({
    forum: f.forum, origin, config: FORUM_AUTHORITY_CONFIG, tenant: f.tenant, store, read: snapshot, clock: f.now,
    authenticateAgent: async request => request.headers.get("authorization") === "Bearer agent.fixture" ? {
      principal: f.owner.pub, agent: f.a.pub, delegationId: "a".repeat(64), scopes: [VISOR_COMPANION_AGENT_SCOPE],
    } : null,
  });
  const write = (members: object[]) => resolve(new Request(`${origin}/api/squad/${f.forum}/visor-companion`, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer agent.fixture" },
    body: JSON.stringify({ version: 1, evaluatedAt: f.now(), tenant: f.tenant, machineId, setId, setGeneration, members }),
  }));
  let viewer: string = f.owner.pub;
  let tickOnRead = false;
  let rolloverConflict = false;
  const read = createVisorSquadRosterHandler({
    forum: f.forum, origin, config: FORUM_AUTHORITY_CONFIG, clock: f.now,
    async readAuthority() {
      if (rolloverConflict) {
        rolloverConflict = false;
        f.tick();
        throw new StatementSourceConflict();
      }
      return snapshot();
    },
    authenticate: async request => request.headers.get("cookie") === "session=browser" ? { key: viewer } : null,
    async readRoster(owner) {
      if (tickOnRead) f.tick();
      return browserStore.readRoster(f.tenant, owner);
    },
  });
  const signal = new AbortController().signal;
  const path = `/api/squad/${f.forum}/visor-roster`;
  const navigate = () => readVisorSquadRoster(f.forum, signal, async (url, init) => {
    assert.equal(url, path);
    assert.equal(init?.credentials, "same-origin");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    const response = await read(new Request(origin + path, { ...init, headers: { cookie: "session=browser" } }));
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response;
  });

  assert.equal((await read(new Request(origin + path))).status, 401);
  assert.equal((await read(new Request(origin + path, { headers: {
    cookie: "session=browser", authorization: "Bearer agent.fixture",
  } }))).status, 403);
  assert.equal((await read(new Request(origin + path, { headers: {
    cookie: "session=browser", origin: "https://elsewhere.example",
  } }))).status, 403);

  const first = await write([companion, external]);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).destination, `${origin}/feed/squad?forum=${f.forum}`);
  rolloverConflict = true;
  assert.deepEqual(new Map((await navigate()).map(row => [row.principal, row.role])),
    new Map([[f.b.pub, "companion"], [f.a.pub, "external"]]));

  viewer = f.a.pub;
  tickOnRead = true;
  assert.equal((await navigate()).length, 2);
  tickOnRead = false;
  viewer = f.owner.pub;
  assert.deepEqual(await createRecordVisorCompanionSetStore(records, "forum_other").readRoster(f.tenant, f.owner.pub), []);
  assert.deepEqual(await browserStore.readRoster(f.tenant, f.a.pub), []);
  assert.deepEqual(await browserStore.readRoster(randomUUID(), f.owner.pub), []);

  // An earlier accepted enrollment cannot override the current forum grants.
  authorityRows = f.rows.filter(row => !(row.kind === "see" && (row.record as { accessor?: string }).accessor === f.b.pub));
  assert.deepEqual(await navigate(), [external]);
  viewer = f.b.pub;
  await assert.rejects(navigate, /unavailable/);
  viewer = f.owner.pub;
  authorityRows = f.rows;

  assert.equal((await write([external])).status, 200);
  rolloverConflict = true;
  assert.deepEqual(await navigate(), [external]);
  assert.equal((await write([companion, external])).status, 409);
  assert.deepEqual(await navigate(), [external]);
  assert.equal((await write([])).status, 200);
  assert.deepEqual(await navigate(), []);
});

test("browser roster rejects a different forum before publishing members", async t => {
  const f = await forumBotFixture(t);
  const signal = new AbortController().signal;
  await assert.rejects(readVisorSquadRoster(f.forum, signal, async () =>
    Response.json({ forum: "forum_other", members: [{ principal: f.a.pub, role: "external" }] })),
  /Invalid Squad roster/);
});
