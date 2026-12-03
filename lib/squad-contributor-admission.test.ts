import assert from "node:assert/strict";
import test from "node:test";
import { forumBotFixture } from "./forum-bot.test-fixture";
import { FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { createSquadContributorAdmission } from "./squad-contributor-admission";
import { signSquadContributorGrant } from "./squad-contributor-grant";
import { mintSquadForumId } from "./squad-forum-mint";

test("a Squad owner signs exactly one contributor's read and post access on the named forum", async t => {
  const f = await forumBotFixture(t);
  const origin = "https://squad.example";
  const at = f.now();
  const snapshot: ForumAuthoritySnapshot = {
    completeThrough: at,
    history: { completeThrough: at, links: [], accounts: [f.owner, f.a, f.b].map(pair => ({
      principal: pair.pub, rotations: [], revocations: [], genesisEpubBindings: [],
    })) },
    rows: f.rows.slice(0, 1),
  };
  let current = snapshot;
  let actor: string = f.owner.pub;
  let appends = 0;
  let conflict = false;
  const call = createSquadContributorAdmission({
    forum: f.forum, origin, config: FORUM_AUTHORITY_CONFIG, clock: f.now,
    floorStore: createMemoryForumOwnerChainFloorStore(),
    authenticate: async () => ({ key: actor }),
    source: {
      read: async () => ({ snapshot: structuredClone(current), fence: "fixture" }),
      append: async (fence, rows, guard) => {
        guard();
        assert.equal(fence, "fixture");
        if (conflict) return false;
        current = { ...current, rows: [...current.rows, ...rows] };
        appends++;
        return true;
      },
    },
  });
  const rows = signSquadContributorGrant(f.owner, f.owner.pub, f.forum, f.a.pub, at);
  const send = (overrides: object = {}, headers: Record<string, string> = {}) => call(new Request(
    origin + "/api/squad/" + f.forum + "/contributors", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ forum: f.forum, contributor: f.a.pub, rows, ...overrides }),
    },
  ));

  actor = f.b.pub;
  assert.equal((await send()).status, 403);
  actor = f.owner.pub;
  assert.equal((await send({}, { Authorization: "Bearer fixture" })).status, 403);
  assert.equal((await send({}, { Origin: "https://other.example" })).status, 403);
  assert.equal((await send({ forum: mintSquadForumId(f.owner.pub) })).status, 400);
  assert.equal((await send({ contributor: f.b.pub })).status, 403);
  assert.equal((await send({ rows: [rows[0], rows[0]] })).status, 400);
  const stale = signSquadContributorGrant(f.owner, f.owner.pub, f.forum, f.a.pub, at - 61);
  assert.equal((await send({ rows: stale })).status, 403);
  current = { ...snapshot, history: {
    ...snapshot.history, accounts: snapshot.history.accounts.filter(account => account.principal !== f.a.pub),
  } };
  const unknownIdentity = await send();
  assert.equal(unknownIdentity.status, 403);
  assert.deepEqual(await unknownIdentity.json(), { error: "contributor-identity" });
  assert.equal(appends, 0);
  current = snapshot;

  conflict = true;
  assert.equal((await send()).status, 409);
  assert.equal(appends, 0);
  conflict = false;
  const admitted = await send();
  assert.equal(admitted.status, 200);
  assert.deepEqual(await admitted.json(), { admission: "admitted" });
  assert.equal(current.rows.length, 3);
  const existing = await send();
  assert.equal(existing.status, 200);
  assert.deepEqual(await existing.json(), { admission: "existing" });
  assert.equal(appends, 1);

  // A contributor with older, shorter access keeps the original grants.
  const short = signSquadContributorGrant(f.owner, f.owner.pub, f.forum, f.a.pub, at - 3600);
  current = { ...snapshot, rows: [...snapshot.rows, ...short] };
  const preserved = await send();
  assert.deepEqual(await preserved.json(), { admission: "existing" });
  assert.equal(appends, 1);
});
