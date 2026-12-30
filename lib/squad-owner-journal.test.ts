import assert from "node:assert/strict";
import test from "node:test";
import { p384 } from "@noble/curves/nist.js";
import { base64url } from "jose";
import { prepareSquad, verifiedOwner } from "./squad-owner-journal";

test("fresh owner verifies a separate snapshot and rejects substituted ownership", async () => {
  const secret = new Uint8Array(48).fill(17);
  const point = p384.getPublicKey(secret, false);
  const pub = base64url.encode(point.slice(1, 49)) + "." + base64url.encode(point.slice(49));
  const squad = await prepareSquad({ pub, priv: base64url.encode(secret), epub: "", epriv: "" });
  assert.match(squad.scope, /^squad_[0-9a-f]{64}_[0-9a-f]{32}$/);
  assert.ok(squad.scope.endsWith(squad.forum.slice(-32)));
  const at = squad.rotation.issuedAt;
  const result = { fence: "a".repeat(64), snapshot: { completeThrough: at,
    history: { accounts: [{ principal: pub, rotations: [squad.rotation] }] },
    rows: [{ kind: "object", soul: squad.forum, record: squad.ownership }] } };
  assert.equal(verifiedOwner(squad, at, result, at), pub);
  assert.equal(verifiedOwner(squad, at, result, at + 9), pub);
  assert.throws(() => verifiedOwner(squad, at, result, at + 10));
  assert.throws(() => verifiedOwner(squad, at, result, at - 1));
  assert.throws(() => verifiedOwner(squad, at + 1, result));
  result.snapshot.rows[0].record = { ...squad.ownership, sig: "" };
  assert.throws(() => verifiedOwner(squad, at, result));
});

test("login refresh still waits for a full authority evaluation window", async () => {
  const { authorityDelay } = await import("./identity/authority-second");
  assert.equal(authorityDelay(1000), 0);
  assert.equal(authorityDelay(1050), 0);
  assert.equal(authorityDelay(1780), 220);
  assert.equal(authorityDelay(1999), 1);
});
