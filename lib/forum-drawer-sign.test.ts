import assert from "node:assert/strict";
import test from "node:test";
import { p256 } from "@noble/curves/nist.js";
import { parseDrawerRecord, type DrawerRecord } from "./forum-drawer";
import { drawerRecordBytes, readDrawerSignature, signDrawerOwnerSignOff } from "./forum-drawer-sign";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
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
  const signature = signDrawerOwnerSignOff(secret(2), record);
  assert.ok(signature?.startsWith("OSF1:"));
  const verified = await readDrawerSignature(signature, writer, record, [], time);
  assert.deepEqual(verified, record);
  assert.ok(drawerRecordBytes(record).length > 0);
});