import { fixtureEnvironment } from "../scripts/secret-file-fixtures";
import assert from "node:assert/strict";
import test from "node:test";
import { SignJWT } from "jose";
import { GET } from "../app/api/identity/grant-key/route";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import { applySessionPrincipalAclEnv, installAclSnapshotFetch, stablePrincipalsSnapshot } from "./identity/session-principal-acl.test-helpers";

const origin = "https://test.s3r.ch";
const reader = forumRotationTestPub(31);
const owner = forumRotationTestPub(32);

function request(principal: string, issuedAt: number, token = "") {
  return new Request(`${origin}/api/identity/grant-key?${new URLSearchParams({ principal, issuedAt: String(issuedAt) })}`, {
    headers: { cookie: `__Host-s3rch-squad-session=${token}` },
  });
}

test("an enrolled reader resolves one current owner key with no Squad rows", async (t) => {
  applySessionPrincipalAclEnv();
  const at = Math.floor(Date.now() / 1000);
  t.mock.timers.enable({ apis: ["Date"], now: at * 1000 });
  const restore = installAclSnapshotFetch(stablePrincipalsSnapshot([reader, owner], at));
  const fixtureFetch = globalThis.fetch;
  let sourceReads = 0;
  t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
    sourceReads++;
    return fixtureFetch(...args);
  });
  try {
    const token = await new SignJWT({ sub: reader, iss: origin, aud: origin, iat: at, exp: at + 300, jti: "a".repeat(64) })
      .setProtectedHeader({ alg: "HS256", typ: "s3rch-identity-session-v1" })
      .sign(new TextEncoder().encode(fixtureEnvironment.S3RCH_SESSION_SIGNING_KEY));
    assert.equal((await GET(request(owner, at))).status, 401);
    const [valid, other] = await Promise.all([GET(request(owner, at, token)), GET(request(reader, at, token))]);
    assert.equal(valid.status, 200);
    assert.equal(other.status, 200);
    assert.equal(valid.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await valid.json(), { currentKey: owner });
    assert.equal((await GET(request(forumRotationTestPub(33), at, token))).status, 404);
    assert.equal(sourceReads, 1);
    t.mock.timers.setTime((at + 1) * 1000);
    assert.equal((await GET(request(owner, at, token))).status, 200);
    assert.equal(sourceReads, 2);
  } finally {
    restore();
  }
});
