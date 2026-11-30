import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");

const NODE_ENV_BRANCH_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "NODE_ENV === production", pattern: /(?:process\.env|\w+)\.NODE_ENV\s*(?:===|==)\s*['"]production['"]/ },
  { label: "NODE_ENV !== production", pattern: /(?:process\.env|\w+)\.NODE_ENV\s*(?:!==|!=)\s*['"]production['"]/ },
  { label: "production !== NODE_ENV", pattern: /['"]production['"]\s*(?:!==|!=)\s*(?:process\.env|\w+)\.NODE_ENV/ },
  { label: "NODE_ENV === development", pattern: /(?:process\.env|\w+)\.NODE_ENV\s*(?:===|==)\s*['"]development['"]/ },
  { label: "NODE_ENV !== development", pattern: /(?:process\.env|\w+)\.NODE_ENV\s*(?:!==|!=)\s*['"]development['"]/ },
  { label: "development === NODE_ENV", pattern: /['"]development['"]\s*(?:===|==)\s*(?:process\.env|\w+)\.NODE_ENV/ },
  { label: "NODE_ENV dev prefix", pattern: /\.NODE_ENV\s*\.\s*startsWith\s*\(\s*['"]dev/ },
  { label: "NODE_ENV includes", pattern: /\.NODE_ENV\s*\.\s*includes\s*\(/ },
  { label: "NODE_ENV template", pattern: /`[^`]*\$\{[^}]*\.NODE_ENV[^}]*\}`/ },
  { label: "NODE_ENV newline access", pattern: /process\.env\s*\n\s*\.NODE_ENV/ },
  { label: "NODE_ENV bracket access", pattern: /process\.env\s*\[\s*['"]NODE_ENV['"]\s*\]/ },
  { label: "production includes NODE_ENV", pattern: /\[\s*['"]production['"]\s*\]\s*\.\s*includes\s*\([^)]*\.NODE_ENV/ },
];

const RESET_CLEAR_HARNESS_EXPORT_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  "lib/identity/http.ts": ["clearIdentityCookies"],
  "lib/experiment-privacy.ts": ["clearExperimentCookies"],
  "lib/identity/device-person.ts": ["personClearCookies"],
};

const EXPORTED_FN = /\bexport\s+(?:async\s+)?function\s+(\w+)\b/g;
const EXPORTED_CONST_FN = /\bexport\s+const\s+(\w+)\s*=/g;

const RESET_CLEAR_HARNESS_NAME = /reset|clear|harness/i;

const NODE_ENV_BRANCH_ALLOWLIST: Readonly<Record<string, string>> = {
  "lib/auth.ts": "legacy auth mode switch",
  "lib/identity/link.ts": "identity link store dev paths",
  "lib/identity/secret.ts": "session signing key production gate",
  "lib/identity/media-signing-secret.ts": "media signing key production gate",
  "app/views/picker-preview/page.tsx": "picker preview route",
};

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
  { label: "deleted squad forum server runtime state", pattern: /squad-forum-server-runtime-state/ },
];

const TEST_HELPER_IMPORT = /(?:import|export)\s[\s\S]*?from\s+['"][^'"]*(?:\.test-helpers|\.harness|\.test-fixture)(?:\/[^'"]*)?['"]/;
const SIDE_EFFECT_TEST_FIXTURE = /import\s+['"][^'"]*(?:\.test-fixture|\.test-helpers)(?:\/[^'"]*)?['"]/;
const GLOBALTHIS_FOR_TESTS = /(?:\bglobalThis\.__\w*ForTests\b|\(globalThis\s+as\s+any\)\.__\w*ForTests\b)/;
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

const MUTABLE_S3RCH_GLOBAL_SLOT =
  /Object\.defineProperty\(\s*globalThis[\s\S]{0,240}?Symbol\.for\(\s*['"]s3rch\.[^'"]+['"]\s*\)[\s\S]{0,240}?writable:\s*true/;

const TEST_HELPER_GLOBAL_S3RCH =
  /(?:globalThis|Object\.defineProperty\(\s*globalThis)[\s\S]{0,120}?Symbol\.for\(\s*['"]s3rch\.[^'"]+['"]/;

const ALLOWED: ReadonlyArray<{ file: RegExp; allowAllPatterns?: boolean }> = [
  { file: /forum-owner-chain-floor-resolve\.ts$/, allowAllPatterns: true },
  { file: /terminal-runtime-config\.ts$/, allowAllPatterns: true },
  { file: /terminal-configured-route\.ts$/, allowAllPatterns: true },
  { file: /terminal-run\.ts$/, allowAllPatterns: true },
  { file: /terminal-serving-router\.ts$/, allowAllPatterns: true },
  { file: /dependency-health\.ts$/, allowAllPatterns: true },
  { file: /faker-v7-compat\.ts$/, allowAllPatterns: true },
  { file: /gun-server\.ts$/, allowAllPatterns: true },
  { file: /squad-forum-server\.ts$/, allowAllPatterns: true },
  { file: /runtime-registry\.ts$/, allowAllPatterns: true },
];

function isTestHelperSource(path: string): boolean {
  return /\.(test-helpers|harness)\.(ts|tsx|js|jsx)$/.test(path);
}

function* walkTestHelpers(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) yield* walkTestHelpers(path);
    else if (isTestHelperSource(path)) yield path;
  }
}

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

function resetClearHarnessExportViolations(rel: string, source: string): string[] {
  const allowed = new Set(RESET_CLEAR_HARNESS_EXPORT_ALLOWLIST[rel] ?? []);
  const hits: string[] = [];
  for (const match of source.matchAll(EXPORTED_FN)) {
    const name = match[1] ?? "";
    if (!RESET_CLEAR_HARNESS_NAME.test(name) || allowed.has(name)) continue;
    hits.push(`export function ${name}`);
  }
  for (const match of source.matchAll(EXPORTED_CONST_FN)) {
    const name = match[1] ?? "";
    if (!RESET_CLEAR_HARNESS_NAME.test(name) || allowed.has(name)) continue;
    hits.push(`export const ${name}`);
  }
  return hits;
}

function nodeEnvBranchViolations(rel: string, source: string): string[] {
  if (NODE_ENV_BRANCH_ALLOWLIST[rel]) return [];
  const hits: string[] = [];
  for (const { label, pattern } of NODE_ENV_BRANCH_PATTERNS) {
    if (pattern.test(source)) hits.push(label);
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

test("production sources scan NODE_ENV branches with explicit allowlist", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rel = relative(ROOT, file);
      const source = readFileSync(file, "utf8");
      for (const hit of nodeEnvBranchViolations(rel, source)) {
        violations.push(`${rel}: ${hit}`);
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
      if (TEST_HELPER_IMPORT.test(source)) violations.push(relative(ROOT, file));
      if (DYNAMIC_TEST_HELPER_IMPORT.test(source)) violations.push(`${relative(ROOT, file)}: dynamic test helper import`);
      if (SIDE_EFFECT_TEST_FIXTURE.test(source)) violations.push(`${relative(ROOT, file)}: side-effect test fixture import`);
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

test("allowlisted privileged modules do not declare S3RCH bypass env reads", () => {
  const bypass = /S3RCH_[A-Z0-9_]*BYPASS[A-Z0-9_]*/;
  const violations: string[] = [];
  for (const rule of ALLOWED) {
    for (const root of ["lib", "app", "components"]) {
      for (const file of walk(join(ROOT, root))) {
        if (!rule.file.test(relative(ROOT, file))) continue;
        const source = readFileSync(file, "utf8");
        if (bypass.test(source)) violations.push(`${relative(ROOT, file)}: S3RCH bypass env`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("squad runtime modules avoid env aliases and ad hoc globalThis harness hooks", () => {
  const scoped = [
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
    if (GLOBALTHIS_FOR_TESTS.test(source)) violations.push(`${rel}: globalThis ForTests hook`);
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
      if (GLOBALTHIS_FOR_TESTS.test(source)) violations.push(`${relative(ROOT, file)}: globalThis ForTests hook`);
    }
  }
  assert.deepEqual(violations, []);
});

test("production sources do not export reset, clear or harness hooks", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rel = relative(ROOT, file);
      const rule = allowed(file);
      if (rule?.allowAllPatterns) continue;
      for (const hit of resetClearHarnessExportViolations(rel, readFileSync(file, "utf8"))) {
        violations.push(`${rel}: ${hit}`);
      }
    }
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

test("production sources do not install writable or configurable s3rch global state slots", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walk(join(ROOT, root))) {
      const rule = allowed(file);
      if (rule?.allowAllPatterns) continue;
      const source = readFileSync(file, "utf8");
      if (MUTABLE_S3RCH_GLOBAL_SLOT.test(source)) {
        violations.push(`${relative(ROOT, file)}: mutable s3rch global registry slot`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("test helpers do not write globalThis Symbol.for s3rch registry slots", () => {
  const violations: string[] = [];
  for (const root of ["lib", "app", "components"]) {
    for (const file of walkTestHelpers(join(ROOT, root))) {
      const source = readFileSync(file, "utf8");
      if (TEST_HELPER_GLOBAL_S3RCH.test(source)) {
        violations.push(relative(ROOT, file));
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("prod guard self-test catches mutable s3rch globals and test-helper global writes", () => {
  const planted = [
    'Object.defineProperty(globalThis, Symbol.for("s3rch.planted.slot.v1"), { value: {}, writable: true, configurable: true });',
    'globalThis[Symbol.for("s3rch.planted.helper.v1")] = {};',
  ].join("\n");
  assert.ok(MUTABLE_S3RCH_GLOBAL_SLOT.test(planted));
  assert.ok(TEST_HELPER_GLOBAL_S3RCH.test(planted));
});

test("prod guard self-test catches planted NODE_ENV and ForTests patterns", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-selftest-"));
  try {
    const rel = "lib/planted-guard-violation.ts";
    const absolute = join(dir, rel);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, [
      'export const probe = (globalThis as any).__plantedForTests;',
      'export function clearPlantedHarness() {}',
      'export const branch = process.env.NODE_ENV === "development";',
      "const runtimeEnv = process.env; export const alias = runtimeEnv.NODE_ENV !== 'development';",
    ].join("\n"));
    const source = readFileSync(absolute, "utf8");
    assert.ok(GLOBALTHIS_FOR_TESTS.test(source));
    assert.ok(/process\.env\.NODE_ENV\s*(?:===|==)\s*['"]development['"]/.test(source));
    assert.deepEqual(nodeEnvBranchViolations(rel, source), ["NODE_ENV === development", "NODE_ENV !== development"]);
    assert.deepEqual(resetClearHarnessExportViolations(rel, source), ["export function clearPlantedHarness"]);
    const violations: string[] = [];
    for (const file of walk(join(dir, "lib"))) {
      const s = readFileSync(file, "utf8");
      for (const forbidden of FORBIDDEN) {
        if (forbidden.pattern.test(s)) violations.push(`${relative(dir, file)}: ${forbidden.label}`);
      }
      for (const hit of nodeEnvBranchViolations(relative(dir, file), s)) {
        violations.push(`${relative(dir, file)}: ${hit}`);
      }
      for (const hit of resetClearHarnessExportViolations(relative(dir, file), s)) {
        violations.push(`${relative(dir, file)}: ${hit}`);
      }
    }
    assert.ok(violations.length >= 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});