import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readWalletJournalKey } from "./wallet-journal-key";

test("wallet verification uses only the mounted file and observes rotation", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "wallet-verifier-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "key");
  const signal = new AbortController().signal;
  assert.equal(await readWalletJournalKey(undefined, signal), undefined);
  assert.equal(await readWalletJournalKey(file, signal), undefined);
  for (const key of ["first-test-key", "rotated-test-key"]) {
    await writeFile(file, key + "\n");
    assert.equal(await readWalletJournalKey(file, signal), key);
  }
  await writeFile(file, "invalid key");
  assert.equal(await readWalletJournalKey(file, signal), undefined);
});
