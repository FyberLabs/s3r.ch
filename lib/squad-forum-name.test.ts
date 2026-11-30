import assert from "node:assert/strict";
import test from "node:test";
import { authorizeForumSquadName } from "./forum-squad";
import { parseForumSquadName } from "./squad-forum-name";
import * as fixture from "./forum-coordination-test-vectors";

test("authorizeForumSquadName rejects non-owner signer", () => {
  const forumId = fixture.PILOT_FORUM_ID;
  const name = parseForumSquadName({ forumId, label: "Custom" }, forumId);
  assert.ok(name);
  assert.equal(authorizeForumSquadName(name, "attacker", forumId, fixture.PILOT_OWNER), false);
  assert.equal(authorizeForumSquadName(name, fixture.PILOT_OWNER, forumId, fixture.PILOT_OWNER), true);
});