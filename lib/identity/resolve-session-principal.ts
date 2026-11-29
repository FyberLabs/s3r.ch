import { getSquadForumServer } from "../squad-forum-server";
import { FORUM_AUTHORITY_CONFIG, getProductionForumAuthority } from "./forum-authority-runtime";
import { isSeaPubkey } from "./forum-check";
import type { Principal } from "./session-keys";
import { principalFromPubkey } from "./session-keys";

type CacheEntry = Readonly<{ currentKey: string; completeThrough: number; principal: Principal }>;
let principalCache: CacheEntry | null = null;
let testPrincipalResolver: ((currentKey: string, at: number) => Promise<Principal | null>) | null = null;

export function clearSessionPrincipalCacheForTests() {
  principalCache = null;
}

export function seedSessionPrincipalCacheForTests(
  currentKey: string,
  principal: Principal,
  completeThrough: number,
) {
  principalCache = { currentKey, completeThrough, principal };
}

export function installTestSessionPrincipalResolver(
  resolver: ((currentKey: string, at: number) => Promise<Principal | null>) | null,
) {
  testPrincipalResolver = resolver;
}

/** Map the unlocked session signing key to its stable principal via the current ACL snapshot. */
export async function resolveSessionPrincipalFromAuthority(currentKey: string, at: number): Promise<Principal | null> {
  if (!isSeaPubkey(currentKey)) return null;
  if (testPrincipalResolver) return testPrincipalResolver(currentKey, at);
  if (process.env.S3RCH_TERMINAL_CI_PRINCIPAL === "1") {
    return principalFromPubkey(currentKey);
  }
  if (principalCache && principalCache.currentKey === currentKey && principalCache.completeThrough >= at) {
    return principalCache.principal;
  }
  const server = getSquadForumServer();
  if (!server) return null;
  try {
    const snapshot = await server.source.read(at, AbortSignal.timeout(2000));
    if (principalCache?.currentKey === currentKey && principalCache.completeThrough === snapshot.completeThrough) {
      return principalCache.principal;
    }
    const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
    const refreshed = await authority.refresh(snapshot, at);
    if (!refreshed.ok) return null;
    const resolved = authority.graph.principalForKey(currentKey, at);
    const principal = resolved ? principalFromPubkey(resolved) : null;
    if (principal) principalCache = { currentKey, completeThrough: snapshot.completeThrough, principal };
    return principal;
  } catch {
    return null;
  }
}