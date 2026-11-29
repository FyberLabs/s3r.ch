import { getSquadForumServer } from "../squad-forum-server";
import { FORUM_AUTHORITY_CONFIG, getProductionForumAuthority } from "./forum-authority-runtime";
import { isSeaPubkey } from "./forum-check";

/** Map the unlocked session signing key to its stable principal via the current ACL snapshot. */
export async function resolveSessionPrincipalFromAuthority(currentKey: string, at: number): Promise<string | null> {
  const server = getSquadForumServer();
  if (!server || !isSeaPubkey(currentKey)) return null;
  try {
    const snapshot = await server.source.read(at, AbortSignal.timeout(2000));
    const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
    const refreshed = await authority.refresh(snapshot, at);
    if (!refreshed.ok) return null;
    return authority.graph.principalForKey(currentKey, at);
  } catch {
    return null;
  }
}