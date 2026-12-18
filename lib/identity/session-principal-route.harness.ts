import { fixtureEnvironment } from "../../scripts/secret-file-fixtures";
/**
 * Isolated process: real /api/identity/session and /api/outbound handlers with ACL fetch stub.
 * Spawned from session-principal-route.test.ts only.
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { createRequire } from "node:module";
import { createIdentitySessions } from "./sea-session";
import { signForumRecord } from "../forum-sign";
import { seaSessionCookieNames } from "./sea-session-http";
import type { SeaPair } from "./sea";
import { forumRotationTestPub, mintOwnerForumRotation } from "./forum-rotation-test-helpers";
import { principalFromPubkey } from "./session-keys";
import {
  applySessionPrincipalAclEnv,
  installAclSnapshotFetch,
  rotationSnapshot,
} from "./session-principal-acl.test-helpers";

async function seaSessionCookie(pair: SeaPair, origin: string, secret: string, owner: string): Promise<string> {
  const principal = principalFromPubkey(owner);
  assert.ok(principal);
  const sessions = createIdentitySessions({
    origin, secret, consume: async () => true, principalAuthority: async () => ({ ok: true, principal }),
  });
  const challenge = await sessions.challenge(pair.pub);
  const exchange = await sessions.exchange(challenge, (await signForumRecord(challenge, pair))!);
  assert.ok(exchange);
  return `${seaSessionCookieNames()[0]}=${exchange}`;
}

async function main() {
  const origin = "https://test.s3r.ch";
  const secret = "s".repeat(40);
  fixtureEnvironment.S3RCH_SESSION_SIGNING_KEY = secret;

  const principal = forumRotationTestPub(1);
  const currentKey = forumRotationTestPub(2);
  const at = Math.floor(Date.now() / 1000);
  const scalar = (n: number) => {
    const bytes = new Uint8Array(48);
    bytes[47] = n;
    return Buffer.from(bytes).toString("base64url");
  };
  const pair: SeaPair = {
    pub: currentKey,
    priv: scalar(2),
    epub: "fPJ7GI0DT36KUjgDBLUaw8CJaeJ38hs1pgtI_EdmmXg.B3dVENuO0EApPZrGn3Qw27p9reY86YIpngS3nSJ4c9E",
    epriv: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI",
  };
  const rotation = mintOwnerForumRotation({
    principal,
    owner: 1,
    prev: 1,
    next: 2,
    at: at - 60,
    seq: 1,
  });

  applySessionPrincipalAclEnv();
  const restoreFetch = installAclSnapshotFetch(rotationSnapshot(principal, rotation, at));
  let snapshotReads = 0;
  let ownerResolutions = 0;
  let sourceDown = false;
  const readFixture = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    if (String(input).endsWith("/api/v1/acl/sociacl/statements/forum/snapshot")) {
      snapshotReads++;
      if (sourceDown) return Promise.resolve(new Response(null, { status: 503 }));
    }
    if (String(input).endsWith("/api/v1/acl/sociacl/statements/forum/owner-chain-resolve")) {
      ownerResolutions++;
      if (sourceDown) return Promise.resolve(new Response(null, { status: 503 }));
    }
    return readFixture(input, init);
  };
  mock.timers.enable({ apis: ["Date"], now: at * 1000 });

  const { GET: sessionGET } = await import("../../app/api/identity/session/route");
  const { GET: outboundGET, POST: outboundPOST } = await import("../../app/api/outbound/route");
  const { GET: squadGET } = await import("../../app/api/squad/[...path]/route");
  const readClientConfig = (cookie?: string) => squadGET(
    new Request(`${origin}/api/squad/client-config`, { headers: cookie ? { cookie } : undefined }),
    { params: Promise.resolve({ path: ["client-config"] }) },
  );

  try {
    const cookie = await seaSessionCookie(pair, origin, secret, principal);
    const outsider = forumRotationTestPub(3);
    const outsiderCookie = await seaSessionCookie({ pub: outsider, priv: scalar(3), epub: "fPJ7GI0DT36KUjgDBLUaw8CJaeJ38hs1pgtI_EdmmXg.B3dVENuO0EApPZrGn3Qw27p9reY86YIpngS3nSJ4c9E", epriv: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI" }, origin, secret, outsider);
    assert.equal((await readClientConfig()).status, 401);
    assert.equal(snapshotReads, 0);
    const [sessionRes, config, denied] = await Promise.all([
      sessionGET(new Request(`${origin}/api/identity/session`, { headers: { cookie } })),
      readClientConfig(cookie),
      readClientConfig(outsiderCookie),
    ]);
    assert.equal(config.status, 200);
    assert.equal((await config.json()).config.squad, null);
    assert.equal(denied.status, 401);
    assert.equal(snapshotReads, 1);
    assert.ok(ownerResolutions > 0);
    const sessionText = await sessionRes.text();
    assert.equal(sessionRes.status, 200, sessionText);
    const sessionBody = JSON.parse(sessionText);
    assert.equal(sessionBody.principal, principal);
    assert.equal(sessionBody.currentKey, pair.pub);
    assert.notEqual(sessionBody.principal, sessionBody.currentKey);

    assert.equal((await outboundGET(new Request(`${origin}/api/outbound`, { headers: { cookie } }))).status, 200);

    const owned = {
      id: `s3rch:post:${principal}:${at}:abc`,
      source: "s3rch" as const,
      kind: "post" as const,
      author: principal,
      body: "owned",
    };
    const foreign = {
      ...owned,
      id: `s3rch:post:${forumRotationTestPub(9)}:${at}:def`,
      author: forumRotationTestPub(9),
    };
    const postHeaders = { cookie, "content-type": "application/json" };
    assert.notEqual(
      (await outboundPOST(new Request(`${origin}/api/outbound`, {
        method: "POST",
        headers: postHeaders,
        body: JSON.stringify({ network: "farcaster", item: owned }),
      }))).status,
      403,
    );
    assert.equal(
      (await outboundPOST(new Request(`${origin}/api/outbound`, {
        method: "POST",
        headers: postHeaders,
        body: JSON.stringify({ network: "farcaster", item: foreign }),
      }))).status,
      403,
    );

    Object.defineProperty(Object.prototype, "__s3rchSessionPrincipalResolverForTests", {
      configurable: true,
      value: async () => ({ ok: true, principal: principalFromPubkey(forumRotationTestPub(99))! }),
    });
    const { lookupSessionPrincipal } = await import("./resolve-session-principal");
    const retired = await lookupSessionPrincipal(forumRotationTestPub(1), at);
    assert.equal(retired.ok, false);
    delete (Object.prototype as { __s3rchSessionPrincipalResolverForTests?: unknown })
      .__s3rchSessionPrincipalResolverForTests;

    mock.timers.tick(1000);
    sourceDown = true;
    assert.equal((await readClientConfig(cookie)).status, 503);
    assert.equal((await readClientConfig(outsiderCookie)).status, 503);
    assert.equal(snapshotReads, 1);
  } finally {
    mock.timers.reset();
    restoreFetch();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
