import { getSquadForumServer } from "../squad-forum-server";
import { isSeaPubkey } from "./forum-check";
import type { Principal } from "./session-keys";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";

export type SessionPrincipalLookup =
  | { ok: true; principal: Principal }
  | { ok: false; reason: "unauthorized" | "unavailable" };

/** Verify configured account IDs against the shared current ACL snapshot. */
export async function lookupConfiguredPrincipals(principals: readonly string[], at: number): Promise<Set<string> | null> {
  return await getSquadForumServer()?.services.configuredPrincipals(principals, at) ?? null;
}

/** Map the unlocked session signing key to its stable principal via the current ACL snapshot. */
export async function lookupSessionPrincipal(
  currentKey: string,
  at: number,
): Promise<SessionPrincipalLookup> {
  const signingKey = signingKeyFromPubkey(currentKey);
  if (!signingKey || !isSeaPubkey(currentKey)) {
    return { ok: false, reason: "unauthorized" };
  }

  try {
    const server = getSquadForumServer();
    const resolved = await server?.services.sessionPrincipalForKey(currentKey, at);
    if (resolved === undefined) return { ok: false, reason: "unavailable" };
    const principal = resolved ? principalFromPubkey(resolved) : null;
    if (!principal) return { ok: false, reason: "unauthorized" };
    return { ok: true, principal };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Retry once after an evaluation boundary using a fresh snapshot. */
export async function lookupCurrentSessionPrincipal(
  currentKey: string,
  at: number,
): Promise<SessionPrincipalLookup> {
  const result = await lookupSessionPrincipal(currentKey, at);
  if (result.ok || result.reason !== "unavailable") return result;
  const now = Math.floor(Date.now() / 1000);
  return now > at ? lookupSessionPrincipal(currentKey, now) : result;
}

export async function resolveSessionPrincipalFromAuthority(
  currentKey: string,
  at: number,
): Promise<Principal | null> {
  const result = await lookupSessionPrincipal(currentKey, at);
  return result.ok ? result.principal : null;
}