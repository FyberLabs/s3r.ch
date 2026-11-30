import { principalFromPubkey } from "./session-keys";
import type { SessionPrincipalLookup } from "./resolve-session-principal";

export async function fixtureUnrotatedPrincipal(key: string): Promise<SessionPrincipalLookup> {
  const principal = principalFromPubkey(key);
  return principal ? { ok: true, principal } : { ok: false, reason: "unauthorized" };
}
