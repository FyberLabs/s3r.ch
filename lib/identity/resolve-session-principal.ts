import { getSquadForumServer } from "../squad-forum-server";
import { FORUM_AUTHORITY_CONFIG, getProductionForumAuthority } from "./forum-authority-runtime";
import { isSeaPubkey } from "./forum-check";
import type { Principal } from "./session-keys";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";

export type SessionPrincipalLookup =
  | { ok: true; principal: Principal }
  | { ok: false; reason: "unauthorized" | "unavailable" };

/** Map the unlocked session signing key to its stable principal via the current ACL snapshot. */
export async function lookupSessionPrincipal(
  currentKey: string,
  at: number,
): Promise<SessionPrincipalLookup> {
  const signingKey = signingKeyFromPubkey(currentKey);
  if (!signingKey || !isSeaPubkey(currentKey)) {
    return { ok: false, reason: "unauthorized" };
  }

  const server = getSquadForumServer();
  if (!server) return { ok: false, reason: "unavailable" };

  try {
    const snapshot = await server.source.read(at, AbortSignal.timeout(2000), () => at);
    const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
    const refreshed = await authority.refresh(snapshot, at);
    if (!refreshed.ok) return { ok: false, reason: "unavailable" };
    const resolved = authority.graph.principalForKey(currentKey, at);
    const principal = resolved ? principalFromPubkey(resolved) : null;
    if (!principal) return { ok: false, reason: "unauthorized" };
    return { ok: true, principal };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function resolveSessionPrincipalFromAuthority(
  currentKey: string,
  at: number,
): Promise<Principal | null> {
  const result = await lookupSessionPrincipal(currentKey, at);
  return result.ok ? result.principal : null;
}