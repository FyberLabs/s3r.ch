import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PROTECTED_GRAPH_ROWS, type ProtectedGraphSnapshot } from "./acl-graph-source-server";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createSquadAgentEnrollmentService } from "./squad-agent-enrollment-service";
import { approveSquadAgent, revokeSquadAgent, SQUAD_AGENT_GRANT_SECONDS } from "./squad-agent-enrollment";
import { squadAgentNoncePrefix } from "./squad-agent-scope";

test("Squad enrollment reserves revocation space within owner and tenant capacity", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://squad.example";
  const at = f.now();
  const state = { owner: f.owner.pub, evaluatedAt: at, noncePrefix: squadAgentNoncePrefix(f.forum), grants: [] };
  const history = {
    completeThrough: at, links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
      principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
    })),
  };
  const grant = approveSquadAgent(f.owner, state, origin, f.a.pub, true, true);
  const second = approveSquadAgent(f.owner, state, origin, f.b.pub, true);
  const expired = { ...state, evaluatedAt: at - SQUAD_AGENT_GRANT_SECONDS };
  const ownHistory = { kind: "delegation", record: approveSquadAgent(f.owner, expired, origin, f.a.pub) };
  const otherHistory = { kind: "delegation", record: approveSquadAgent(
    f.b, { ...expired, owner: f.b.pub }, origin, f.a.pub,
  ) };

  for (const [historical, limit] of [[ownHistory, 64], [otherHistory, MAX_PROTECTED_GRAPH_ROWS]] as const) {
    const rows: unknown[] = Array.from({ length: limit - 2 }, () => historical);
    const fence = () => String(rows.length);
    let writes = 0;
    let rollover = false;
    const call = createSquadAgentEnrollmentService({
      origin, forum: f.forum, config: FORUM_AUTHORITY_CONFIG, clock: f.now,
      authenticate: async () => ({ key: f.owner.pub }),
      read: async at => ({ completeThrough: at, history: { ...history, completeThrough: at }, rows: f.rows }),
      journal: {
        read: async at => {
          const snapshot: ProtectedGraphSnapshot = {
            audience: origin, completeThrough: at, history: { ...history, completeThrough: at }, rows: [...rows],
          };
          if (rollover) {
            rollover = false;
            f.tick();
          }
          return { fence: fence(), snapshot };
        },
        append: async (expected, next, guard) => {
          guard();
          assert.equal(expected, fence());
          rows.push(...next);
          writes++;
          return true;
        },
      },
    });
    const request = (action: string, record: unknown) => call(new Request(origin + "/api/squad/" + f.forum + "/enrollment", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ action, forum: f.forum, record }),
    }));

    const approved = await request("approve", grant);
    assert.equal(approved.status, 200);
    const { id } = await approved.json();
    assert.equal((await request("approve", second)).status, 429);
    assert.equal(writes, 1);

    const revocation = revokeSquadAgent(f.owner, {
      ...state, grants: [{ id, agent: f.a.pub, expiresAt: grant.expiresAt, status: "active" }],
    }, id);
    rollover = true;
    assert.equal((await request("revoke", revocation)).status, 200);
    assert.equal((await request("revoke", revocation)).status, 200);
    assert.equal((await request("approve", second)).status, 429);
    assert.equal(rows.length, limit);
    assert.equal(writes, 2);
  }
});
