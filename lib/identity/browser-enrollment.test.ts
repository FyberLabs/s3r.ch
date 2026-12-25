import test from "node:test";
import assert from "node:assert/strict";
import { prove } from "./browser-enrollment";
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
