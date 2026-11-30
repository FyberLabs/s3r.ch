import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Run a TypeScript harness in a fresh Node process (separate module graph). */
export function runTsxHarness(relativeHarness: string, ...args: string[]): void {
  const tsx = createRequire(import.meta.url).resolve("tsx");
  const harness = join(dirname(fileURLToPath(import.meta.url)), relativeHarness);
  const result = spawnSync(process.execPath, ["--import", tsx, harness, ...args], {
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "test" },
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `Harness failed: ${relativeHarness}`);
  }
}