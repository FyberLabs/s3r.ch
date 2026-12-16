import { withSecretFiles } from "../scripts/secret-file-fixtures";
import assert from "node:assert/strict";
import test from "node:test";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";

test("the authenticated roster reports adoption only after using the dedicated credential", async t => {
  const f = await forumBotFixture(t);
  t.mock.timers.enable({ apis: ["Date"], now: f.now() * 1000 });
  await t.mock.module("./identity/sea-request-session.ts", { namedExports: {
    readSeaRequestSessionResult: async (request: Request) => request.headers.get("cookie") === "session=fixture"
      ? { ok: true, session: { currentKey: f.a.pub } } : { ok: false, reason: "unauthorized" },
  } });
  const { serveVisorSquadRoster } = await import("./squad-project-runtime");
  const origin = "https://s3r.ch";
  const server = { origin, config: FORUM_AUTHORITY_CONFIG, services: { authenticate: async () => null },
    source: { read: async () => ({
      completeThrough: f.now(), rows: f.rows,
      history: { completeThrough: f.now(), links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
        principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
      })) },
    }) },
  };
  const env = withSecretFiles({ S3RCH_IDENTITY_REPLAY_ORIGIN: "https://storage.example", S3RCH_IDENTITY_REPLAY_TENANT_ID: f.tenant,
    S3RCH_STATEMENT_SOURCE_TENANT_ID: f.tenant, S3RCH_SERVICE_CREDENTIAL: "signup-fixture" });
  const keys: (string | null)[] = [];
  let denied = false;
  const transport: typeof fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/storage\.example\/api\/v1\/storage\/records\//);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-tenant-id"), f.tenant);
    keys.push(headers.get("x-api-key"));
    return new Response(null, { status: denied ? 403 : 404 });
  };
  const read = (dedicated?: string, cookie = "session=fixture") => serveVisorSquadRoster(
    new Request(`${origin}/api/squad/${f.forum}/visor-roster`, { headers: { cookie } }), f.forum, server,
    withSecretFiles({ ...env, S3RCH_SQUAD_ROSTER_CREDENTIAL: dedicated }), transport,
  );
  const legacy = await read();
  assert.equal(legacy.status, 200);
  assert.equal(legacy.headers.get("x-s3rch-roster-binding"), null);
  assert.deepEqual([...new Set(keys.splice(0))], ["signup-fixture"]);

  const dedicated = await read("roster-fixture");
  assert.equal(dedicated.status, 200);
  assert.equal(dedicated.headers.get("x-s3rch-roster-binding"), "dedicated");
  assert.deepEqual(await dedicated.json(), { forum: f.forum, members: [] });
  assert.deepEqual([...new Set(keys.splice(0))], ["roster-fixture"]);

  assert.equal((await read("roster-fixture", "")).status, 401);
  assert.equal((await read("")).status, 503);
  assert.deepEqual(keys, []);

  denied = true;
  const refused = await read("roster-fixture");
  assert.equal(refused.status, 503);
  assert.equal(refused.headers.get("x-s3rch-roster-binding"), null);
  assert.deepEqual(keys, ["roster-fixture"]);
});
