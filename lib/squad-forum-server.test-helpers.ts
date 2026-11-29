const SQUAD_SERVER_CACHE_KEY = Symbol.for("s3rch.squadForumServer.cache.harness.v1");

/** Bust cached squad forum runtime after env/fetch stub changes. */
export function resetSquadForumServerCacheForTests(): void {
  const bag = globalThis as typeof globalThis & {
    [SQUAD_SERVER_CACHE_KEY]?: { cached?: unknown };
  };
  const harness = bag[SQUAD_SERVER_CACHE_KEY];
  if (harness) harness.cached = undefined;
}