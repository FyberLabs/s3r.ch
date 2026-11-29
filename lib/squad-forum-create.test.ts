import assert from "node:assert/strict";
import test from "node:test";
import { parseSquadCreateRequest, verifySquadBootstrapRows } from "./squad-forum-create";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { seaToPrincipalKey } from "./identity/forum-check";
import { mintSquadForumId } from "./squad-forum-mint";
import { squadForumBootstrapRows } from "./squad-forum-bootstrap";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;
const pair = (n = 7) => {
  const priv = Buffer.from(secret(n)).toString("base64url");
  return { pub: pub(n), priv, epub: pub(n), epriv: priv };
};

test("parseSquadCreateRequest requires client-minted forumId", () => {
  assert.equal(parseSquadCreateRequest({ version: 1, label: "Squad", rows: [{ kind: "object", soul: "a", record: {} }] }), null);
  const owner = pub(1);
  const forumId = mintSquadForumId(owner);
  assert.ok(parseSquadCreateRequest({
    version: 1,
    label: "Squad",
    forumId,
    rows: [{ kind: "object", soul: "a", record: {} }],
    meta: { record: {}, ownerSignOff: "OSF1:deadbeef" },
  }));
});

test("verifySquadBootstrapRows requires matching forumId", async () => {
  const floor = createMemoryForumOwnerChainFloorStore();
  const owner = pub(1);
  const forumId = mintSquadForumId(owner);
  const rows = await squadForumBootstrapRows(pair(1), time, owner, forumId);
  const ok = await verifySquadBootstrapRows(owner, forumId, rows, { history: { accounts: [{ principal: owner }] } }, time, owner, floor);
  assert.equal(ok, true);
  assert.equal(await verifySquadBootstrapRows(owner, mintSquadForumId(pub(2)), rows, { history: { accounts: [{ principal: owner }] } }, time, owner, floor), false);
});