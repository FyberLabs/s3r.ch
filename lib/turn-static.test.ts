import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
const unitPublicKey = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey.export({ format: "jwk" });
const identityPub = `${unitPublicKey.x}.${unitPublicKey.y}`;
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { HOP_ENV } from "./turn-allocate.fixtures";
import { readStaticTurnServer, sessionGatedAllocate, turnRestCredential } from "./turn-allocate";

const ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const STATIC_ENV = {
  S3RCH_TURN_URLS: "turn:relay.example.org:3478, turns:relay.example.org:5349",
  S3RCH_TURN_SECRET_FILE: "",
};
const NOW = Date.parse("2026-10-12T12:00:00.000Z");

describe("static TURN fallback", () => {
  let directory: string;
  before(() => {
    directory = mkdtempSync(join(tmpdir(), "s3rch-turn-"));
    STATIC_ENV.S3RCH_TURN_SECRET_FILE = join(directory, "web_S3RCH_TURN_SECRET");
    writeFileSync(STATIC_ENV.S3RCH_TURN_SECRET_FILE, "relay-secret\n", { mode: 0o600 });
  });
  after(() => rmSync(directory, { recursive: true }));

  it("ignores an environment secret when the mounted file is missing", () => {
    assert.equal(readStaticTurnServer({
      ...STATIC_ENV, S3RCH_TURN_SECRET_FILE: join(directory, "absent"), S3RCH_TURN_SECRET: "relay-secret",
    }), null);
  });

  it("mints a TURN REST credential per request", () => {
    const server = readStaticTurnServer(STATIC_ENV, NOW, "sess1");
    const username = `${NOW / 1000 + 3600}:sess1`;
    assert.deepEqual(server, {
      urls: ["turn:relay.example.org:3478", "turns:relay.example.org:5349"],
      username,
      // Fixed coturn TURN REST vector for relay-secret and this username.
      credential: "NvNJdpLC+bC53Jp16031llOn1VY=",
    });
    // Known vector: coturn computes the same value with static-auth-secret.
    assert.deepEqual(turnRestCredential("north", 1700000000, "u"), {
      username: "1700000000:u",
      credential: "S5t0cXb+5/BonfPqCeQ8Z01i5VE=",
    });
    const a = readStaticTurnServer(STATIC_ENV, NOW);
    const b = readStaticTurnServer(STATIC_ENV, NOW);
    assert.notEqual(a?.username, b?.username, "opaque id differs per request");
    assert.ok(!JSON.stringify(a).includes("relay-secret"), "secret never reaches the client");
  });

  it("honours S3RCH_TURN_TTL_SEC and falls back to one hour", () => {
    const ttl = (v: string | undefined) =>
      Number(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_TTL_SEC: v }, NOW, "s")?.username?.split(":")[0]) - NOW / 1000;
    assert.equal(ttl(undefined), 3600);
    assert.equal(ttl("600"), 600);
    assert.equal(ttl("5"), 3600);
    assert.equal(ttl("abc"), 3600);
  });

  it("refuses the fixed username/password unless the insecure flag is set", () => {
    const fixed = {
      S3RCH_TURN_URLS: "turn:relay.example.org:3478",
      S3RCH_TURN_USERNAME: "s3rch",
      S3RCH_TURN_CREDENTIAL: "fixed",
    };
    assert.equal(readStaticTurnServer(fixed), null);
    assert.equal(readStaticTurnServer({ ...fixed, S3RCH_TURN_INSECURE_STATIC_CREDENTIAL: "0" }), null);
    assert.deepEqual(readStaticTurnServer({ ...fixed, S3RCH_TURN_INSECURE_STATIC_CREDENTIAL: "1" }), {
      urls: "turn:relay.example.org:3478",
      username: "s3rch",
      credential: "fixed",
    });
  });

  it("rejects a turn URL without credentials and private relay hosts", () => {
    assert.equal(readStaticTurnServer({ S3RCH_TURN_URLS: "turn:relay.example.org:3478" }), null);
    assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:10.0.0.4:3478" }), null);
    assert.equal(readStaticTurnServer({}), null);
    assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:relay.example.org:70000" }), null);
    assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:relay.example.org:0" }), null);
    assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:relay.example.org/path" }), null);
    assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:relay example.org" }), null);
  });

  it("treats upper-case TURN schemes as TURN and still requires credentials", () => {
    assert.equal(readStaticTurnServer({ S3RCH_TURN_URLS: "TURN:relay.example.org:3478" }), null);
    const server = readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "TURNS:relay.example.org:5349" }, NOW, "s");
    assert.equal(server?.urls, "turns:relay.example.org:5349");
    assert.equal(server?.username, `${NOW / 1000 + 3600}:s`);
  });

  it("accepts public IPv6 relays and rejects private IPv6 ones", () => {
    assert.ok(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:[2606:4700::1]:3478" }));
    assert.ok(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: "turn:[::ffff:8.8.8.8]:3478" }));
    for (const host of ["[::1]", "[0:0:0:0:0:0:0:1]", "[::]", "[fd00::1]", "[fe80::1]", "[::ffff:10.0.0.1]", "[0:0:0:0:0:ffff:a00:1]"]) {
      assert.equal(readStaticTurnServer({ ...STATIC_ENV, S3RCH_TURN_URLS: `turn:${host}:3478` }), null, host);
    }
  });

  it("allows a STUN-only static list", () => {
    assert.deepEqual(readStaticTurnServer({ S3RCH_TURN_URLS: "stun:stun.example.org:3478" }), {
      urls: "stun:stun.example.org:3478",
    });
  });

  it("serves the static relay when the allocate service is not configured", async () => {
    const result = await sessionGatedAllocate({ sessionPrincipal: identityPub, env: STATIC_ENV, now: NOW });
    assert.equal(result.status, 200);
    assert.equal(result.body && "expiresAt" in result.body && result.body.expiresAt, "2026-10-12T13:00:00.000Z");
  });

  it("serves the static relay when the allocate service fails", async () => {
    let calls = 0;
    const result = await sessionGatedAllocate({
      sessionPrincipal: identityPub,
      env: { ...HOP_ENV, ...STATIC_ENV },
      now: NOW,
      fetchImpl: async () => {
        calls += 1;
        throw new Error("offline");
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.status, 200);
  });

  it("stays STUN-only (503) with nothing configured", async () => {
    const result = await sessionGatedAllocate({ sessionPrincipal: identityPub, env: {} });
    assert.deepEqual(result, { status: 503, body: { error: "turn-unconfigured" } });
  });

  it("still requires a session", async () => {
    const result = await sessionGatedAllocate({ sessionPrincipal: null, env: STATIC_ENV });
    assert.equal(result.status, 401);
  });
});
