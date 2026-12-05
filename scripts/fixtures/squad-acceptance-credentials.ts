import { linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { readPrivateOwnerFile } from "../../lib/private-owner-file";

type Credentials = {
  identities: { pub: string; secret: string; token: string }[];
  entropy: string;
};

export function loadSquadAcceptanceCredentials(requestedDirectory: string, create: () => Credentials) {
  const systemTemp = resolve(tmpdir());
  const root = realpathSync(systemTemp);
  const requested = resolve(requestedDirectory);
  const parent = dirname(requested);
  const name = basename(requested);
  if ((parent !== systemTemp && parent !== root) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw Error("State directory must be a named child of the system temporary directory");
  }
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) {
    throw Error("Private state directory required");
  }

  const path = resolve(directory, "credentials.json");
  try {
    const credentials = JSON.parse(readPrivateOwnerFile(path).toString("utf8")) as Credentials;
    return { directory, credentials, fresh: false };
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
  return { directory, credentials, fresh: true };
}
