/** Test-only squad forum server registry reset (not imported by production routes). */
import { readRegistryCell } from "./runtime-registry";

const SQUAD_SERVER_REGISTRY = Symbol.for("s3rch.squadForumServer.runtime.v1");

type SquadServerRegistryCell = {
  identityDigest: string | null;
  server: unknown;
};

export function resetSquadForumServerForTests(): void {
  if (process.env.NODE_ENV === "production") return;
  const cell = readRegistryCell<SquadServerRegistryCell>(SQUAD_SERVER_REGISTRY);
  if (!cell || Object.isFrozen(cell)) return;
  cell.identityDigest = null;
  cell.server = null;
}