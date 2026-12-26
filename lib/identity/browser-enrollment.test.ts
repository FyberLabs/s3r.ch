import test from "node:test";
import assert from "node:assert/strict";
import { prove, restoreKey } from "./browser-enrollment";
import { createSeaPair } from "./sea";

test("SEA enrollment signs only a fresh account challenge and never sends private fields", async () => {
  const pair = await createSeaPair();
  const start = { account: "a".repeat(64), challenge: "c".repeat(43), principal: null };
  const proof = await prove(start, pair);
  assert.deepEqual(Object.keys(proof).sort(), ["challenge", "principal", "signature"]);
  const [x,y] = pair.pub.split(".");
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-384", x, y },
    {name: "ECDSA", namedCurve: "P-384"}, false, ["verify"]);
  const message = ["s3rch-sea-v1", start.account, start.challenge, pair.pub].join("\n");
  assert.ok(await crypto.subtle.verify({name:"ECDSA", hash:"SHA-384"}, key,
    Buffer.from(proof.signature, "base64url"), new TextEncoder().encode(message)));
  await assert.rejects(prove({...start, principal: "another"}, pair), /Original device/);
});

test("optional key restoration stays locked when IndexedDB denies opening", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const tenant = process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
  let attempted = false;
  try {
    process.env.NEXT_PUBLIC_MEDIA_TENANT_ID = "d0947494-3974-46c4-926a-e5d3d7483d5d";
    Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
      open() { attempted = true; throw new Error("Storage denied"); }
    } });
    assert.equal(await restoreKey("https://issuer.example", "subject", "key"), undefined);
    assert.ok(attempted);
  } finally {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else Reflect.deleteProperty(globalThis, "indexedDB");
    if (tenant === undefined) delete process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
    else process.env.NEXT_PUBLIC_MEDIA_TENANT_ID = tenant;
  }
});

test("history signatures bind both the signed-in subject and the challenge", async () => {
  const { historyProof } = await import("./browser-enrollment");
  const { createHash } = await import("node:crypto");
  const pair = await createSeaPair();
  const tenant = "afee9b29-1706-5590-bbbf-e58df8945ac0";
  const previous = process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
  process.env.NEXT_PUBLIC_MEDIA_TENANT_ID = tenant;
  try {
    const iss = "https://issuer.test", sub = "alice";
    const account = createHash("sha256").update(JSON.stringify(["s3rch-sea-v1", tenant, iss, "s3rch-web", sub])).digest("hex");
    const start = { account, principal: null, history: { iss, tenant, sub, issuedAt: 100 }, challenge: "a".repeat(43) };
    const first = await historyProof(start, pair, iss, sub);
    const second = await historyProof({ ...start, challenge: "b".repeat(43) }, pair, iss, sub);
    assert.equal(first.history?.epub, pair.epub);
    assert.notEqual(first.history?.linkSig, second.history?.linkSig);
    await assert.rejects(historyProof(start, pair, iss, "bob"));
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
    else process.env.NEXT_PUBLIC_MEDIA_TENANT_ID = previous;
  }
});
