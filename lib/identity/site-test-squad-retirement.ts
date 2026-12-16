import { serviceSecret } from "../service-secret";
import { createAclGraphTransport, StatementSourceConflict } from "../acl-graph-source-server";
import { aclStatementConfig } from "../acl-statement-source-server";
import { matchesRequestOrigin } from "../request-origin";
import { createSpanopticonRecordStore } from "../spanopticon-record-store-server";
import { recordBinding } from "../squad-project-runtime";
import { createSquadProjectStore } from "../squad-project";
import { retireTestVisorCompanionSet } from "../visor-companion-set-store";
import { isForumObjectId, isSeaPubkey } from "./forum-check";
import { readBoundedIdentityJson } from "./bounded-json";
import { TEST_SIGNUP_ORIGIN } from "./test-sea-signup";
import { authenticateSquadSchedule } from "./test-squad-scheduled-run";
import { testSquadFixtureToken, testSquadMachineId } from "./test-squad-fixture-token";

const reply = (status: number, value: object) => Response.json(value, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function siteTestSquadRetirement(request: Request,
  env: Record<string, string | undefined> = process.env, transport: typeof fetch = fetch,
  authenticate = authenticateSquadSchedule) {
  if (!matchesRequestOrigin(request, new URL(TEST_SIGNUP_ORIGIN))) return reply(404, { error: "not-found" });
  if (request.method !== "PATCH" || request.headers.get("Content-Type") !== "application/json") {
    return reply(403, { error: "invalid-fixture" });
  }
  const run = await authenticate(request, serviceSecret(env, "S3RCH_TEST_SQUAD_SCHEDULER_JWK"));
  if (!run) return reply(403, { error: "invalid-schedule" });
  try {
    const config = aclStatementConfig(env, transport);
    const storage = recordBinding(env);
    if (!config || !storage || storage.tenant !== config.tenant) return reply(503, { error: "retirement-unavailable" });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
    const input = await readBoundedIdentityJson(new Response(request.body), 128, signal).catch(() => null);
    if (!input || typeof input !== "object" || Object.keys(input).join() !== "action" ||
        !("action" in input) || (input.action !== "prepare" && input.action !== "recover")) {
      return reply(400, { error: "invalid-fixture" });
    }
    const records = createSpanopticonRecordStore(storage, transport);
    const call = createAclGraphTransport(config, "statements", transport);
    const journal = await call("test-squad-controller", { action: "pending" }, signal);
    const pending = journal?.pending;
    if (pending !== null) {
      if (!pending || typeof pending.id !== "string" || !/^[a-f0-9]{64}$/.test(pending.id) ||
          !Number.isSafeInteger(pending.until) || pending.until < 1 ||
          typeof pending.run !== "string" || !/^[1-9][0-9]{0,19}$/.test(pending.run)) {
        return reply(503, { error: "retirement-unavailable" });
      }
      if (input.action === "recover" && pending.run !== run) return reply(200, { state: "closed" });
      const token = { id: pending.id, until: pending.until };
      const retired = await call("test-squad-retirement", { ...token, action: "retire" }, signal);
      if (retired?.state === "settling") return reply(202, { state: "settling" });
      if (retired?.state !== "closed") {
        if (retired?.state !== "retiring" || !Array.isArray(retired.forums) || retired.forums.length > 2 ||
            (retired.owner !== null && !isSeaPubkey(retired.owner)) || (retired.owner === null && retired.forums.length) ||
            !retired.forums.every((forum: unknown) => typeof forum === "string" && isForumObjectId(forum, "forum"))) {
          return reply(503, { error: "retirement-unavailable" });
        }
        const machine = testSquadMachineId(token.id);
        for (const forum of retired.forums) {
          await retireTestVisorCompanionSet(records, storage.tenant, retired.owner, forum, machine, signal);
          const project = createSquadProjectStore(records, storage.tenant, forum);
          const { etag } = await project.read(signal);
          if (etag) await project.remove(etag, signal);
        }
        const done = await call("test-squad-retirement", { ...token, action: "finish" }, signal);
        if (done?.state !== "closed") return reply(503, { error: "retirement-unavailable" });
      }
    }
    if (input.action === "recover") return reply(200, { state: "closed" });
    try {
      await records.get("cache", "vc-index-" + storage.tenant, signal);
    } catch {
      return reply(503, { error: "roster-storage-unavailable" });
    }
    const capability = `${Math.floor(Date.now() / 1000) + 1500}.${randomBytes(32).toString("hex")}`;
    const token = testSquadFixtureToken(capability)!;
    const reserved = await call("test-squad-controller", { ...token, action: "reserve", run }, signal);
    return reserved?.reserved === true
      ? reply(200, { state: "reserved", capability }) : reply(503, { error: "retirement-unavailable" });
  } catch (error) {
    if (error instanceof StatementSourceConflict) return reply(409, { error: "fixture-changed" });
    return reply(503, { error: "retirement-unavailable" });
  }
}
import { randomBytes } from "node:crypto";
