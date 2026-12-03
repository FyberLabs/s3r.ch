import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readPrivateOwnerFile } from "./private-owner-file";

test("reads only a bounded, regular owner-private file", { skip: !process.getuid }, (t) => {
  const directory = mkdtempSync(join(tmpdir(), "private-owner-file-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const path = join(directory, "config");
  writeFileSync(path, "data", { mode: 0o600 });
  assert.equal(readPrivateOwnerFile(path, 4).toString(), "data");
  assert.throws(() => readPrivateOwnerFile(path, 3));
  assert.throws(() => readPrivateOwnerFile(directory));

  const link = join(directory, "link");
  symlinkSync(path, link);
  assert.throws(() => readPrivateOwnerFile(link));

  chmodSync(path, 0o640);
  assert.throws(() => readPrivateOwnerFile(path));
});
