import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");

const ALLOWED: ReadonlyArray<{ file: RegExp; reason: string; allowAllPatterns?: boolean }> = [
  { file: /forum-owner-chain-floor-resolve\.ts$/, reason: "production floor registry symbol" },
  { file: /forum-owner-chain-floor-resolve\.test-helpers\.ts$/, reason: "floor registry test teardown" },
  { file: /terminal-runtime-config\.ts$/, reason: "terminal runtime config symbol" },
  { file: /terminal-configured-route\.ts$/, reason: "terminal router singleton" },
  { file: /terminal-run\.ts$/, reason: "terminal admission ALS symbols" },
  { file: /terminal-serving-router\.ts$/, reason: "terminal serving router" },
  { file: /dependency-health\.ts$/, reason: "integration hop diagnostics symbol" },
  { file: /faker-v7-compat\.ts$/, reason: "faker compatibility shim" },
  { file: /gun-server\.ts$/, reason: "Azure test-origin deployment hook", allowAllPatterns: true },
  { file: /squad-forum-server\.ts$/, reason: "squad forum runtime registry symbol" },
  { file: /squad-forum-meta-store\.ts$/, reason: "squad forum meta runtime registry symbol" },
  { file: /runtime-registry\.ts$/, reason: "shared globalThis registry installers" },
];

const FORBIDDEN: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "TEST env read", pattern: /process\.env\.[A-Z0-9_]*TEST[A-Z0-9_]*/ },
  { label: "_FOR_TESTS env read", pattern: /process\.env\.[A-Z0-9_]*_FOR_TESTS\b/ },
  { label: "CI_ env read", pattern: /process\.env\.CI_[A-Z0-9_]*/ },
  { label: "S3RCH_SKIP_ACL", pattern: /S3RCH_SKIP_ACL/ },
  { label: "terminal test floor hook", pattern: /s3rch\.terminal\.testFloorStore/i },
  { label: "NODE_ENV test branch", pattern: /process\.env\.NODE_ENV\s*(?:===|==|!==|!=)\s*['"]test['"]/ },
  { label: "indirect env index read", pattern: /process\.env\s*\[/ },
  { label: "env destructuring", pattern: /(?:const|let)\s*\{[^}]+\}\s*=\s*process\.env/ },
  { label: "test global s3rch symbol", pattern: /Symbol\.for\(\s*['"]s3rch\.[^'"]*test/i },
];

const TEST_HELPER_IMPORT = /(?:import|export)\s[\s\S]*?from\s+['"][^'"]*(?:\.test-helpers|\.harness|\.test-fixture)(?:\/[^'"]*)?['"]/;
const SIDE_EFFECT_TEST_FIXTURE = /import\s+['"][^'"]*(?:\.test-fixture|\.test-helpers)(?:\/[^'"]*)?['"]/;
const GLOBALTHIS_FOR_TESTS = /globalThis\.__\w*ForTests\b/;
const NODE_ENV_NON_PRODUCTION = /process\.env\.NODE_ENV\s*!==\s*['"]production['"]/;
const NODE_ENV_PRODUCTION_BRANCH = /process\.env\.NODE_ENV\s*(?:===|==)\s*['"]production['"]/;
const NODE_ENV_PRODUCTION_NOT_EQUAL = NODE_ENV_NON_PRODUCTION;

/** Pre-existing master NODE_ENV branches; this PR must not add new ones. */
const NODE_ENV_BRANCH_ALLOWLIST: Readonly<Record<string, string>> = {
  "lib/auth.ts": "legacy auth mode switch",
  "lib/identity/link.ts": "identity link store dev paths",
  "lib/identity/confirm.ts": "confirm fixture gate",
  "lib/identity/config.ts": "identity config staging defaults",
  "app/views/picker-preview": "picker preview route",
};
const DYNAMIC_TEST_HELPER_IMPORT =
  /(?:import|require)\s*\(\s*['"][^'"]*(?:\.test-helpers|\.harness|\.test-fixture)[^'"]*['"]\s*\)/;
const FOR_TESTS_CONST = /\bexport\s+const\s+\w*ForTests\b/;
const ENV_ALIAS = /\b(?:const|let)\s+env\s*=\s*process\.env\b/;
const FOR_TESTS_EXPORT = /\bexport\s+(?:async\s+)?function\s+\w*ForTests\b/;
const SYMBOL_FOR = /Symbol\.for\(\s*['"]([^'"]+)['"]\s*\)/g;
const HARNESS_TEST_IN_NAME = /(?:^|[.])(?:.*\.)?(?:harness|test)(?:\.|$)|(?:harness|test)/i;
const GLOBAL_THIS_KEY =
  /(?:globalThis|Object\.defineProperty\(\s*globalThis)[\s\S]{0,120}?['"]([^'"]+)['"]/g;
const GLOBAL_THIS_HOOK = /\bglobalThis\.[A-Za-z_$]/;

function isProductionSource(path: string): boolean {
  if (!/\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test-helpers\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.harness\.(ts|tsx|js|jsx)$/.test(path)) return false;
  if (/\.test-fixture\.(ts|tsx|js|jsx)$/.test(path)) return false;
  return true;
}

function allowed(path: string): { allowAllPatterns?: boolean } | undefined {
  const rel = relative(ROOT, path);
  return ALLOWED.find(rule => rule.file.test(rel));
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* walk(path);
    else if (isProductionSource(path)) yield path;
  }
}

function symbolViolations(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(SYMBOL_FOR)) {
    const key = match[1] ?? "";
    if (HARNESS_TEST_IN_NAME.test(key)) hits.push(`Symbol.for("${key}")`);
  }
  return hits;
}

function globalThisKeyViolations(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(GLOBAL_THIS_KEY)) {
    const key = match[1] ?? "";
    if (HARNESS_TEST_IN_NAME.test(key)) hits.push(`globalThis key "${key}"`);
  }
  return hits;
}

test("production app, lib and components omit test-only env reads and test global symbols", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rule = allowed(file);
      if (rule?.allowAllPatterns) continue;
      const source = readFileSync(file, "utf8");
      for (const forbidden of FORBIDDEN) {
        if (rule) continue;
        if (forbidden.pattern.test(source)) violations.push(`${relative(ROOT, file)}: ${forbidden.label}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("production sources do not import test helpers or harness modules", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const source = readFileSync(file, "utf8");
      if (TEST_HELPER_IMPORT.test(source)) {
        violations.push(relative(ROOT, file));
      }
      if (DYNAMIC_TEST_HELPER_IMPORT.test(source)) {
        violations.push(`${relative(ROOT, file)}: dynamic test helper import`);
      }
      if (SIDE_EFFECT_TEST_FIXTURE.test(source)) {
        violations.push(`${relative(ROOT, file)}: side-effect test fixture import`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("production sources do not export ForTests reset hooks", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const source = readFileSync(file, "utf8");
      if (FOR_TESTS_EXPORT.test(source)) violations.push(`${relative(ROOT, file)}: ${source.match(FOR_TESTS_EXPORT)?.[0]}`);
      if (FOR_TESTS_CONST.test(source)) violations.push(`${relative(ROOT, file)}: ${source.match(FOR_TESTS_CONST)?.[0]}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("squad runtime modules avoid env aliases and ad hoc globalThis harness hooks", () => {
  const scoped = [
    "lib/squad-forum-meta-runtime.ts",
    "lib/squad-forum-meta-store.ts",
    "lib/squad-forum-server.ts",
    "lib/identity/forum-owner-chain-floor-resolve.ts",
    "lib/runtime-registry.ts",
  ];
  const violations: string[] = [];
  for (const rel of scoped) {
    const source = readFileSync(join(ROOT, rel), "utf8");
    if (ENV_ALIAS.test(source)) violations.push(`${rel}: process.env alias`);
    if (/\bglobalThis\.[A-Za-z_$]/.test(source) && !/Object\.defineProperty\(\s*globalThis/.test(source)) {
      violations.push(`${rel}: unquoted globalThis hook`);
    }
    if (NODE_ENV_NON_PRODUCTION.test(source)) {
      violations.push(`${rel}: NODE_ENV non-production branch`);
    }
    if (GLOBALTHIS_FOR_TESTS.test(source)) {
      violations.push(`${rel}: globalThis __ForTests hook`);
    }
  }
  assert.deepEqual(violations, []);
});

test("production sources omit unquoted globalThis __ForTests hooks", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rule = allowed(file);
      if (rule?.allowAllPatterns) continue;
      const source = readFileSync(file, "utf8");
      if (GLOBALTHIS_FOR_TESTS.test(source)) violations.push(`${relative(ROOT, file)}: globalThis __ForTests hook`);
    }
  }
  assert.deepEqual(violations, []);
});

function gitMergeBase(): string {
  const bases = [
    process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null,
    "origin/master",
    "master",
    "HEAD~1",
  ].filter((ref): ref is string => Boolean(ref));
  for (const ref of bases) {
    try {
      return execFileSync("git", ["merge-base", ref, "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    } catch {
      try {
        return execFileSync("git", ["rev-parse", ref], { cwd: ROOT, encoding: "utf8" }).trim();
      } catch {
        // Try next ref.
      }
    }
  }
  throw new Error("No git base ref for PR-touched source scan");
}

function prTouchedProductionSources(): string[] {
  const base = gitMergeBase();
  const listed = execFileSync(
    "git",
    ["diff", "--name-only", `${base}...HEAD`, "--", "lib", "app", "components"],
    { cwd: ROOT, encoding: "utf8" },
  ).trim();
  if (!listed) return [];
  return listed.split("\n").filter(path => {
    const absolute = join(ROOT, path);
    return existsSync(absolute) && isProductionSource(absolute);
  });
}

test("PR-touched production sources omit new NODE_ENV branches", () => {
  const violations: string[] = [];
  const patterns = [NODE_ENV_PRODUCTION_BRANCH, NODE_ENV_PRODUCTION_NOT_EQUAL];
  for (const rel of prTouchedProductionSources()) {
    const reason = NODE_ENV_BRANCH_ALLOWLIST[rel];
    const source = readFileSync(join(ROOT, rel), "utf8");
    const hits = patterns.some(pattern => pattern.test(source));
    if (!hits) continue;
    if (reason) continue;
    if (/\bNODE_ENV:\s*['"]/.test(source) && !/process\.env\.NODE_ENV\s*(?:===|!==)/.test(source)) continue;
    violations.push(`${rel}: NODE_ENV branch`);
  }
  assert.deepEqual(violations, []);
});

test("production sources omit harness or test in Symbol.for keys and globalThis properties", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rule = allowed(file);
      if (rule?.allowAllPatterns) continue;
      const source = readFileSync(file, "utf8");
      for (const hit of symbolViolations(source)) {
        if (rule) continue;
        violations.push(`${relative(ROOT, file)}: ${hit}`);
      }
      for (const hit of globalThisKeyViolations(source)) {
        if (rule) continue;
        violations.push(`${relative(ROOT, file)}: ${hit}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});