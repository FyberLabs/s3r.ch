import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const FORBIDDEN: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "TEST_CLOCK env", pattern: /TEST_CLOCK/ },
  { label: "S3RCH_TERMINAL_CI", pattern: /S3RCH_TERMINAL_CI/ },
  { label: "terminal test global symbol", pattern: /Symbol\.for\(\s*['"]s3rch\.terminal\.test/ },
];

function isProductionSource(path: string): boolean {
  if (!/\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test-helpers\.(ts|tsx|js|jsx)$/.test(path)) return false;
  return true;
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* walk(path);
    else if (isProductionSource(path)) yield path;
  }
}

test("production app and lib sources omit test-only env names and global test symbols", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app"]) {
    for (const file of walk(root)) {
      const source = readFileSync(file, "utf8");
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(source)) violations.push(`${file}: ${rule.label}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});