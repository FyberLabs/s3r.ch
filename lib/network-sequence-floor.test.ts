import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import { observeVerifiedHead } from "./network-sequence-floor";

const networkId = "net:" + "a".repeat(64);
const genesis = { networkId, seq: 0, recordId: "b".repeat(64) };
const next = { networkId, seq: 1, recordId: "c".repeat(64) };

test("only contiguous history advances and stale forks freeze across reopen", async () => {
  const db = new IDBFactory();
  assert.equal(await observeVerifiedHead(next, db), "gap");
  assert.equal(await observeVerifiedHead(genesis, db), "current");
  assert.equal(await observeVerifiedHead(next, db), "current");
  assert.equal(await observeVerifiedHead(next, db), "current");
  assert.equal(await observeVerifiedHead(genesis, db), "stale");
  assert.equal(await observeVerifiedHead({ ...genesis, recordId: "e".repeat(64) }, db), "frozen");
  assert.equal(await observeVerifiedHead(next, db), "frozen");
  assert.equal(await observeVerifiedHead({ ...genesis, networkId: "net:" + "f".repeat(64) }, db), "current");
});

test("competing tabs serialize updates and retain the freeze", async () => {
  const db = new IDBFactory();
  await observeVerifiedHead(genesis, db);
  const results = await Promise.all([next, { ...next, recordId: "d".repeat(64) }]
    .map(head => observeVerifiedHead(head, db)));
  assert.deepEqual(results.sort(), ["current", "frozen"]);
  assert.equal(await observeVerifiedHead({ ...next, seq: 2 }, db), "frozen");
});

test("invalid identifiers and unsafe sequences never enter the floor", async () => {
  const db = new IDBFactory();
  for (const change of [{ networkId: "s3r.ch" }, { seq: -1 }, { seq: 2 ** 53 }, { recordId: "" }]) {
    await assert.rejects(observeVerifiedHead({ ...genesis, ...change }, db));
  }
});
