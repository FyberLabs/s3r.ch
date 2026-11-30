const HOPS_KEY = Symbol.for("s3rch.integrationHops");

export function resetIntegrationHopsForTests(): void {
  delete (globalThis as { [HOPS_KEY]?: unknown })[HOPS_KEY];
}