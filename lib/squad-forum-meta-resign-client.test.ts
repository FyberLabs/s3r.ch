import assert from "node:assert/strict";
import test from "node:test";
import { postSquadForumMetaResign } from "./squad-forum-meta-client";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";
import { p256 } from "@noble/curves/nist.js";

const b64 = (x: Uint8Array) => Buffer.from(x).toString("base64url");
const secret = (n: number) => {
  const bytes = new Uint8Array(32);
  bytes[28] = (n >>> 24) & 0xff;
  bytes[29] = (n >>> 16) & 0xff;
  bytes[30] = (n >>> 8) & 0xff;
  bytes[31] = n & 0xff;
  return bytes;
};

test("postSquadForumMetaResign posts current meta to /api/squad/meta", async (t) => {
  const owner = forumRotationTestPub(41);
  const privBytes = secret(41);
  let posted: unknown;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), /\/api\/squad\/meta$/);
    posted = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ forumId: "forum_x", label: "Alpha" }), { status: 200 });
  };
  t.after(() => { globalThis.fetch = original; });
  assert.ok(await postSquadForumMetaResign({
    forumId: mintSquadForumId(owner),
    owner,
    label: "Alpha",
    seq: 2,
    pair: { pub: owner, priv: b64(privBytes), epub: "", epriv: "" },
    issuedAt: 1_700_000_000,
  }));
  assert.ok(posted && typeof posted === "object");
  assert.equal((posted as { version?: number }).version, 1);
});