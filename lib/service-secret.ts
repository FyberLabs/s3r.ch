import { readFileSync } from "node:fs";

export function serviceSecret(paths: Record<string, string | undefined>, name: string): string | undefined {
  const file = paths[name + "_FILE"];
  if (!file) return undefined;
  try {
    return readFileSync(/* turbopackIgnore: true */ file, "utf8").replace(/\r?\n$/, "") || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Cannot read the mounted " + name + " file");
  }
}
