import assert from "node:assert/strict";
import test from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { parseDrawerRecord, type DrawerRecord } from "./forum-drawer";
import { drawerRecordBytes, readDrawerSignature, signDrawerOwnerSignOff } from "./forum-drawer-sign";
import { forumRotationTestPub, mintOwnerForumRotation } from "./identity/forum-rotation-test-helpers";
import { seaToPrincipalKey } from "./identity/forum-check";

const time = 1700000060;
const secret = (n: number) => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = forumRotationTestPub;

test("drawer owner sign-off round trip", async () => {
  const writer = pub(2);
  const owner = pub(1);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"a".repeat(32)}`;
  const child = `update_${seaToPrincipalKey(owner)}_${"b".repeat(32)}`;
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId, agent: owner, id: child, writer,
    rev: 1, issuedAt: time - 1, stated: 1, body: "verified", state: "", target: "",
  };
  assert.ok(parseDrawerRecord(record));
  const signature = signDrawerOwnerSignOff(secret(2), record, writer);
  assert.ok(signature?.startsWith("OSF1:"));
  const verified = readDrawerSignature(signature, writer, record, [], time, writer);
  assert.deepEqual(verified, record);
  assert.ok(drawerRecordBytes(record).length > 0);
});

test("OSF1 verify uses writer account rotations not forum owner", () => {
  const ownerRotation = mintOwnerForumRotation({ principal: pub(1), owner: 1, prev: 1, next: 5, at: time - 60, seq: 1 });
  const writer = pub(2);
  const owner = pub(1);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"c".repeat(32)}`;
  const child = `update_${seaToPrincipalKey(owner)}_${"d".repeat(32)}`;
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId, agent: owner, id: child, writer,
    rev: 1, issuedAt: time - 1, stated: 1, body: "rotated", state: "", target: "",
  };
  const signature = signDrawerOwnerSignOff(secret(2), record, writer);
  assert.ok(signature);
  assert.deepEqual(readDrawerSignature(signature, writer, record, [], time, writer), record);
  assert.equal(readDrawerSignature(signature, writer, record, [ownerRotation], time, writer), null);
});

test("legacy SEA child signatures are rejected", () => {
  const writer = pub(2);
  const owner = pub(1);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"e".repeat(32)}`;
  const child = `update_${seaToPrincipalKey(owner)}_${"f".repeat(32)}`;
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId, agent: owner, id: child, writer,
    rev: 1, issuedAt: time - 1, stated: 1, body: "legacy", state: "", target: "",
  };
  const legacy = `SEA${JSON.stringify([record, writer])}`;
  assert.equal(readDrawerSignature(legacy, writer, record, [], time, writer), null);
});

test("rotated writer signs with new key and verifies at current time", () => {
  const rotation = mintOwnerForumRotation({ principal: pub(2), owner: 2, prev: 2, next: 3, at: time - 50, seq: 1 });
  const writer = pub(2);
  const current = pub(3);
  const owner = pub(1);
  const forumId = `forum_${seaToPrincipalKey(owner)}_${"9".repeat(32)}`;
  const child = `update_${seaToPrincipalKey(owner)}_${"a".repeat(32)}`;
  const record: DrawerRecord = {
    domain: "s3rch-forum-child-v1", kind: "update", forumId, agent: owner, id: child, writer,
    rev: 1, issuedAt: time - 1, stated: 1, body: "current key", state: "", target: "",
  };
  const signature = signDrawerOwnerSignOff(secret(3), record, current);
  assert.ok(signature);
  assert.deepEqual(readDrawerSignature(signature, writer, record, [rotation], time, current), record);
  assert.equal(readDrawerSignature(signature, writer, record, [rotation], time, writer), null);
});