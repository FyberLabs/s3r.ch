import assert from "node:assert/strict";
import test from "node:test";
import {
  requireSquadNestClaims, requireSquadResponse, requireSquadRosterWrite,
} from "../scripts/nightly-squad-enrollment";
import { createSeaPair } from "./identity/sea";

test("the scheduled Squad step checks the exact audience, owner, agent, grant and narrowed scope", async () => {
  const owner = (await createSeaPair()).pub;
  const claims = {
    iss: "https://test.s3r.ch", aud: "https://test.s3r.ch",
    sub: owner, agent: "agent", delegationId: "grant", scopes: ["squad:visor-companion:resolve"],
  };
  const token = (value: object) => "e30." + Buffer.from(JSON.stringify(value)).toString("base64url") + ".fixture";
  assert.equal(requireSquadNestClaims(token(claims), "agent", "grant"), claims.sub);
  for (const change of [
    { aud: "https://example.test" }, { agent: "another" }, { delegationId: "another" }, { sub: undefined },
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

test("the scheduled Squad write must acknowledge the exact roster and set for the signed-in forum", async () => {
  const coordinates = {
    forumId: "forum_fixture", owner: "owner", setId: "set", setGeneration: "generation",
    destination: "https://test.s3r.ch/feed/squad?forum=forum_fixture",
  };
  const companion = { principal: "agent", role: "companion" } as const;
  const external = { principal: "owner", role: "external" } as const;
  const success = { version: 1, ...coordinates, roster: [external, companion] };
  const registered = { ...coordinates, members: [companion, external] };
  const removed = { ...coordinates, members: [external] };

  await requireSquadRosterWrite(Response.json(success), registered);
  await requireSquadRosterWrite(Response.json({ ...success, roster: [external] }), removed);
  await requireSquadRosterWrite(Response.json({ ...success, roster: [] }), { ...coordinates, members: [] });
  await assert.rejects(requireSquadRosterWrite(Response.json(success), removed), /Unexpected Squad roster/);
  for (const change of [
    { forumId: "forum_other" },
    { owner: "another" },
    { setGeneration: "stale" },
    { destination: coordinates.destination + "&token=fixture" },
    { roster: [external, external] },
    { roster: [external, { ...companion, role: "external" }] },
    { roster: [external, null] },
  ]) {
    await assert.rejects(requireSquadRosterWrite(Response.json({ ...success, ...change }), registered),
      /Unexpected Squad roster/);
  }
  await assert.rejects(requireSquadRosterWrite(Response.json(success, { status: 409 }), registered),
    /Squad roster write refused/);
});
