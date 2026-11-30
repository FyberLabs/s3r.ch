import assert from "node:assert/strict";
import test from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { postSquadForumMetaResign } from "./squad-forum-meta-client";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { mintSquadForumId } from "./squad-forum-mint";

const b64 = (x: Uint8Array) => Buffer.from(x).toString("base64url");
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const priv = (n: number) => {
  const b = secret(n);
  const compressed = p256.getPublicKey(b, true);
  const privB64 = b64(b);
  const pub = `${b64(compressed.slice(1, 33))}.${b64(compressed.slice(33))}`;
  return { pub, priv: privB64 };
};

test("postSquadForumMetaResign posts current meta to /api/squad/meta", async (t) => {
  const owner = forumRotationTestPub(41);
  const pair = priv(41);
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
    pair: { pub: pair.pub, priv: pair.priv, epub: "", epriv: "" },
    issuedAt: 1_700_000_000,
  }));
  assert.ok(posted && typeof posted === "object");
  assert.equal((posted as { version?: number }).version, 1);
});