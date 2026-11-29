import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");

const ALLOWED: ReadonlyArray<{ file: RegExp; reason: string }> = [
  { file: /forum-owner-chain-floor-resolve\.ts$/, reason: "production floor registry symbol" },
  { file: /terminal-runtime-config\.ts$/, reason: "terminal runtime config symbol" },
  { file: /terminal-configured-route\.ts$/, reason: "terminal router singleton" },
  { file: /terminal-run\.ts$/, reason: "terminal admission ALS symbols" },
  { file: /terminal-serving-router\.ts$/, reason: "terminal serving router" },
  { file: /dependency-health\.ts$/, reason: "integration hop diagnostics symbol" },
  { file: /faker-v7-compat\.ts$/, reason: "faker compatibility shim" },
  { file: /gun-server\.ts$/, reason: "Azure test-origin deployment hook" },
];

const FORBIDDEN: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "TEST env read", pattern: /process\.env\.[A-Z0-9_]*TEST[A-Z0-9_]*/ },
  { label: "_FOR_TESTS env read", pattern: /process\.env\.[A-Z0-9_]*_FOR_TESTS\b/ },
  { label: "CI_ env read", pattern: /process\.env\.CI_[A-Z0-9_]*/ },
  { label: "test global s3rch symbol", pattern: /Symbol\.for\(\s*['"]s3rch\.[^'"]*test/i },
];

function isProductionSource(path: string): boolean {
  if (!/\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test-helpers\.(ts|tsx|js|jsx)$/.test(path)) return false;
  return true;
}

function allowed(path: string): boolean {
  const rel = relative(ROOT, path);
  return ALLOWED.some(rule => rule.file.test(rel));
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* walk(path);
    else if (isProductionSource(path)) yield path;
  }
}

test("production app and lib sources omit test-only env reads and test global symbols", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app"]) {
    for (const file of walk(join(ROOT, root))) {
      if (allowed(file)) continue;
      const source = readFileSync(file, "utf8");
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(source)) violations.push(`${relative(ROOT, file)}: ${rule.label}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});