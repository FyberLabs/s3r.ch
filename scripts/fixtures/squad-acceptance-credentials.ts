import { linkSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { readPrivateOwnerFile } from "../../lib/private-owner-file";

type Credentials = {
  identities: { pub: string; secret: string; token: string }[];
  entropy: string;
};

export function loadSquadAcceptanceCredentials(directory: string, create: () => Credentials) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw Error("Private state directory required");
  }

  const path = resolve(directory, "credentials.json");
  try {
    const credentials = JSON.parse(readPrivateOwnerFile(path).toString("utf8")) as Credentials;
    return { credentials, fresh: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  if (lstatSync(resolve(directory, "squad.sqlite"), { throwIfNoEntry: false })) {
    throw Error("Missing synthetic credentials; refusing to replace identities");
  }

  const credentials = create();
  const staging = mkdtempSync(resolve(directory, ".credentials-"));
  try {
    const staged = resolve(staging, "credentials.json");
    writeFileSync(staged, JSON.stringify(credentials), { mode: 0o600, flag: "wx" });
    // Publish the complete file atomically. A second initializer cannot replace it.
    linkSync(staged, path);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { credentials, fresh: true };
}
