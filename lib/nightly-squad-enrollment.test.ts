import assert from "node:assert/strict";
import test from "node:test";
import { requireSquadNestClaims, requireSquadResponse } from "../scripts/nightly-squad-enrollment";

test("the scheduled Squad step checks the exact audience, agent, grant and narrowed scope", () => {
  const claims = {
    iss: "https://test.s3r.ch", aud: "https://test.s3r.ch",
    agent: "agent", delegationId: "grant", scopes: ["squad:visor-companion:resolve"],
  };
  const token = (value: object) => "e30." + Buffer.from(JSON.stringify(value)).toString("base64url") + ".fixture";
  assert.doesNotThrow(() => requireSquadNestClaims(token(claims), "agent", "grant"));
  for (const change of [
    { aud: "https://example.test" }, { agent: "another" }, { delegationId: "another" },
    { scopes: ["forum:read", "squad:visor-companion:resolve"] },
  ]) {
    assert.throws(() => requireSquadNestClaims(token({ ...claims, ...change }), "agent", "grant"));
  }
});

test("the scheduled Squad step distinguishes revocation from outages and wrong routes", async () => {
  const response = (status: number, error: string) => Response.json({ error }, { status });
  await requireSquadResponse(response(403, "delegation"), 403, "delegation");
  await requireSquadResponse(response(409, "scope-or-time"), 409, "scope-or-time");
  await assert.rejects(requireSquadResponse(response(403, "authentication"), 409, "scope-or-time"));
  await assert.rejects(requireSquadResponse(response(503, "agent-identity-unavailable"), 403, "delegation"));
  await assert.rejects(requireSquadResponse(response(404, "not-found"), 403, "delegation"));
  await assert.rejects(requireSquadResponse(response(403, "authentication"), 403, "delegation"));
});
