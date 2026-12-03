import { createAclGraphTransport, StatementSourceConflict } from "../acl-graph-source-server";
import { aclStatementConfig } from "../acl-statement-source-server";
import { matchesRequestOrigin } from "../request-origin";
import { createSpanopticonRecordStore } from "../spanopticon-record-store-server";
import { recordBinding } from "../squad-project-runtime";
import { retireTestVisorCompanionSet } from "../visor-companion-set-store";
import { isForumObjectId, isSeaPubkey } from "./forum-check";
import { TEST_SIGNUP_ORIGIN, TEST_SQUAD_FIXTURE } from "./test-sea-signup";
import { testSquadFixtureToken, testSquadMachineId } from "./test-squad-fixture-token";

const reply = (status: number, value: object) => Response.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function siteTestSquadRetirement(request: Request,
  env: Record<string, string | undefined> = process.env, transport: typeof fetch = fetch) {
  if (!matchesRequestOrigin(request, new URL(TEST_SIGNUP_ORIGIN))) return reply(404, { error: "not-found" });
  const token = testSquadFixtureToken(request.headers.get(TEST_SQUAD_FIXTURE) ?? "");
  if (request.method !== "DELETE" || request.body || !token) return reply(403, { error: "invalid-fixture" });
  try {
    const config = aclStatementConfig(env, transport);
    const storage = recordBinding(env);
    if (!config || !storage || storage.tenant !== config.tenant) return reply(503, { error: "retirement-unavailable" });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
    const call = createAclGraphTransport(config, "statements", transport);
    const retired = await call("test-squad-retirement", { ...token, action: "retire" }, signal);
    if (retired?.state === "closed") return reply(200, { state: "closed" });
    if (retired?.state === "settling") return reply(202, { state: "settling" });
    if (retired?.state !== "retiring" || !Array.isArray(retired.forums) || retired.forums.length > 2 ||
        (retired.owner !== null && !isSeaPubkey(retired.owner)) ||
        (retired.owner === null && retired.forums.length) ||
        !retired.forums.every((forum: unknown) => typeof forum === "string" && isForumObjectId(forum, "forum"))) {
      return reply(503, { error: "retirement-unavailable" });
    }
    const machine = testSquadMachineId(token.id);
    const records = createSpanopticonRecordStore(storage, transport);
    for (const forum of retired.forums) {
      await retireTestVisorCompanionSet(records, storage.tenant, retired.owner, forum, machine, signal);
    }
    const done = await call("test-squad-retirement", { ...token, action: "finish" }, signal);
    return done?.state === "closed"
      ? reply(200, { state: "closed" }) : reply(503, { error: "retirement-unavailable" });
  } catch (error) {
    if (error instanceof StatementSourceConflict) return reply(409, { error: "fixture-changed" });
    return reply(503, { error: "retirement-unavailable" });
  }
}
