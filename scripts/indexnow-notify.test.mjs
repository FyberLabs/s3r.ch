import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("indexnow notify dry-run reads key and sitemap", () => {
  const result = spawnSync(process.execPath, ["scripts/indexnow-notify.mjs", "--dry-run"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /dry-run/);
});