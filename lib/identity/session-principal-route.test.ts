import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const harness = path.join(path.dirname(fileURLToPath(import.meta.url)), "session-principal-route.harness.ts");

test("real session and outbound routes honor rotated A→B principal", () => {
  const tsx = require.resolve("tsx");
  const result = spawnSync(process.execPath, ["--import", tsx, harness], {
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "test" },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});