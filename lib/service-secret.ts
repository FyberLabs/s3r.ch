import { readFileSync } from "node:fs";

export function serviceSecret(paths: Record<string, string | undefined>, name: string, preserveNewline = false): string | undefined {
  const file = paths[name + "_FILE"];
  if (!file) return undefined;
  try {
    const raw = readFileSync(/* turbopackIgnore: true */ file, "utf8");
    const value = preserveNewline ? raw : raw.replace(/\r?\n$/, "");
    if (!value) throw new Error("Empty file");
    return value;
  } catch {
    throw new Error("Cannot read the mounted " + name + " file");
  }
}
