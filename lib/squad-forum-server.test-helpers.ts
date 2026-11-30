/** Test-only squad server registry reset (not imported by production routes). */
const SQUAD_SERVER_BACKING = Symbol.for("s3rch.squadForumServer.backing.v1");

export function resetSquadForumServerCellForTests(): void {
  const bag = globalThis as Record<symbol, { identityDigest: string | null; server: unknown } | undefined>;
  const backing = bag[SQUAD_SERVER_BACKING];
  if (backing) {
    backing.identityDigest = null;
    backing.server = null;
  }
}