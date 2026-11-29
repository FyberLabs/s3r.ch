import { createForumAuthority, FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import { createMemoryForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import type { LiveSquadSpec } from "./squad-view";

/** Resolve the session owner's squad forum from a complete authority snapshot. */
export async function squadForumForSession(
  sessionKey: string,
  snapshot: ForumAuthoritySnapshot,
  at: number,
): Promise<LiveSquadSpec | null> {
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => at, createMemoryForumOwnerChainFloorStore());
  const verified = await authority.refresh(snapshot, at);
  if (!verified.ok) return null;
  const principal = authority.graph.principalForKey(sessionKey, at);
  if (!principal) return null;
  for (const object of authority.graph.ownedObjects(principal)) {
    if (!object.startsWith("forum_")) continue;
    if (authority.graph.ownerOf(object) !== principal) continue;
    return Object.freeze({ forumId: object, owner: principal, label: "Squad" });
  }
  return null;
}