import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyForumKeySignature } from "./forum-key-signature";
import { parseForumObjectRecord } from "./forum-object-record";
import vectors from "./vectors/forum-object-record.json";
import { signForumBytes, isForumSigningKey, forumPrincipalKey } from "sociacl-ids/forum-signatures";
import { createSeaPair } from "./sea";
import { isSeaEncryptionKey } from "./encryption-key";
import { objectPrincipal } from "./forum-authority-records";

for (const [index, vector] of vectors.accept.entries()) {
  test(`object signature matches upstream key verification ${index}`, () => {
    const parsed = parseForumObjectRecord(vector.record)!;
    assert.equal(verifyForumKeySignature(vector.record.owner, vector.record.sig, parsed.bytes), isForumSigningKey(vector.record.owner) && vector.signatureValidUnderOwner);
  });
}
const vector = vectors.accept.find(row => row.signatureValidUnderOwner)!;
const bytes = new Uint8Array(Buffer.from(vector.hex, "hex"));
const fresh = createSeaPair().then(pair => ({pair, owner: pair.pub, sig: signForumBytes(bytes, pair)!}));

test("fresh signing and encryption keys have independent curve checks", async () => {
  const {pair, owner} = await fresh;
  assert.ok(isForumSigningKey(owner));
  assert.equal(isSeaEncryptionKey(owner), false);
  assert.ok(isSeaEncryptionKey(pair.epub));
  assert.equal(isForumSigningKey(pair.epub), false);
  assert.equal(isSeaEncryptionKey("A".repeat(43) + "." + "A".repeat(43)), false);
});

test("minted forum authority IDs extract the P-384 owner and reject legacy points", async () => {
  const {owner} = await fresh;
  const nonce = "a".repeat(32);
  assert.equal(objectPrincipal("forum_" + forumPrincipalKey(owner) + "_" + nonce), owner);
  assert.equal(objectPrincipal("forum_p_" + "0".repeat(192) + "_" + nonce), null);
  assert.equal(objectPrincipal("forum_p_" + "0".repeat(128) + "_" + nonce), null);
  assert.equal(objectPrincipal("claim_" + forumPrincipalKey(owner) + "_" + nonce), null);
});

test("key, signing domain, timestamp and object substitutions fail", async () => {
  const {pair, owner, sig} = await fresh;
  assert.equal(verifyForumKeySignature(pair.epub, sig, bytes), false);
  const changed = bytes.slice(); changed[4] ^= 1;
  assert.equal(verifyForumKeySignature(owner, sig, changed), false);
  for (const patch of [{ issuedAt: vector.record.issuedAt + 1 }, { object: vector.record.object.slice(0, -1) + '2' }]) {
    const parsed = parseForumObjectRecord({ ...vector.record, ...patch })!;
    assert.ok(parsed);
    assert.equal(verifyForumKeySignature(owner, sig, parsed.bytes), false);
  }
  assert.equal(verifyForumKeySignature(owner, sig, bytes), true);
});

test("ES384 requires the canonical low-S signature", async () => {
  const {owner, sig} = await fresh;
  const raw = Buffer.from(sig, "base64url");
  const order = BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973");
  const s = BigInt("0x" + raw.subarray(48).toString("hex"));
  const alternate = Buffer.concat([raw.subarray(0,48), Buffer.from((order-s).toString(16).padStart(96,"0"), "hex")]);
  assert.equal(verifyForumKeySignature(owner, sig, bytes), true);
  assert.equal(verifyForumKeySignature(owner, alternate.toString("base64url"), bytes), false);
});

test("malformed signatures, keys and byte inputs fail closed", async () => {
  const {owner, sig} = await fresh;
  for (const invalid of [undefined, null, {}, '', sig + '=', sig.slice(1), 'A'.repeat(86), 'SEA' + sig, sig.replace(/./, '+')]) {
    assert.equal(verifyForumKeySignature(owner, invalid, bytes), false);
  }
  for (const invalid of [undefined, null, {}, 'wallet', 'A'.repeat(43) + '.' + 'A'.repeat(43)]) {
    assert.equal(verifyForumKeySignature(invalid, sig, bytes), false);
  }
  const revoked = Proxy.revocable({}, {}); revoked.revoke();
  for (const invalid of [undefined, null, {}, [], bytes.buffer, revoked.proxy]) {
    assert.equal(verifyForumKeySignature(owner, sig, invalid), false);
  }
});
