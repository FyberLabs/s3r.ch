const META_SOURCE_KEY = Symbol.for("s3rch.squadForumMetaSource.harness.v1");

export function clearSquadForumMetaSourceHarness(): void {
  const bag = globalThis as typeof globalThis & {
    [META_SOURCE_KEY]?: { source: unknown };
  };
  const cell = bag[META_SOURCE_KEY];
  if (cell) cell.source = null;
}