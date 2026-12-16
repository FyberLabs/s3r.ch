import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const names = new Set([
  "PANOPTICON_API_KEY",
  "S3RCH_FEED_STORAGE_API_KEY",
  "S3RCH_MEDIA_SIGNING_KEY",
  "S3RCH_MEDIA_STORAGE_API_KEY",
  "S3RCH_SERVICE_CREDENTIAL",
  "S3RCH_SESSION_SIGNING_KEY",
  "S3RCH_SQUAD_ROSTER_CREDENTIAL",
  "S3RCH_STARTUP_GITHUB_MEMBER_CONFIG",
  "S3RCH_TEST_MEDIA_ACL_API_KEY",
  "S3RCH_TEST_ORIGIN_ID",
  "S3RCH_TEST_SQUAD_SCHEDULER_JWK",
  "SEED_SECRET",
]);

const dir = mkdtempSync(join(tmpdir(), "s3rch-unit-secrets-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));

function fixtureFile(value: string) {
  const path = join(dir, randomUUID());
  writeFileSync(path, value, { mode: 0o400 });
  return path;
}

export function withSecretFiles<T extends object>(values: T): T & Record<string, string> {
  const files: Record<string, string> = {};
  for (const [name, value] of Object.entries(values)) {
    if (names.has(name) && typeof value === "string" && value) files[name + "_FILE"] = fixtureFile(value);
  }
  return { ...values, ...files };
}

// Legacy test setup can save and restore fixture values while the application receives only file paths.
export const fixtureEnvironment = new Proxy(process.env, {
  get(target, name: string) {
    if (!names.has(name)) return target[name];
    const file = target[name + "_FILE"];
    return file ? readFileSync(file, "utf8") : undefined;
  },
  set(target, name: string, value: string) {
    if (names.has(name)) target[name + "_FILE"] = fixtureFile(value);
    else target[name] = value;
    return true;
  },
  deleteProperty(target, name: string) {
    return delete target[names.has(name) ? name + "_FILE" : name];
  },
});

export function childSecretPaths(env: NodeJS.ProcessEnv) {
  const child = { ...env };
  for (const key of names) delete child[key];
  return child;
}
