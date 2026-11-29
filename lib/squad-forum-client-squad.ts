import { createForumAuthority, FORUM_AUTHORITY_CONFIG, type ForumAuthoritySnapshot } from "./identity/forum-authority";
import { getRuntimeForumOwnerChainFloorStore } from "./identity/forum-authority-runtime";
import type { ForumOwnerChainFloorStore } from "./identity/forum-owner-chain-floor";
import { parseForumAuthority } from "./identity/forum-authority-records";
import type { LiveSquadSpec } from "./squad-view";
import { squadForumLabelFromMeta } from "./squad-forum-label";
import type { SquadForumMetaSource } from "./squad-forum-meta-store";

export type SquadForumSessionResolution = Readonly<
  | { status: "ready"; squad: LiveSquadSpec }
  | { status: "create"; squad: null }
  | { status: "unavailable"; squad: null }
>;

function uniqueForumIds(snapshot: ForumAuthoritySnapshot): readonly string[] {
  const ids = new Set<string>();
  for (const row of snapshot.rows) {
    const parsed = parseForumAuthority(row.kind, row.record);
    if (parsed?.kind === "object") {
      const object = parsed.row.object;
      if (typeof object === "string" && object.startsWith("forum_")) ids.add(object);
    }
  }
  return [...ids].sort((a, b) => a.localeCompare(b, "en"));
}

/** Resolve squad scope for a session from SociACL-verified authority (owner or member). */
export async function resolveSquadForumForSession(
  sessionKey: string,
  snapshot: ForumAuthoritySnapshot,
  at: number,
  floorStore?: ForumOwnerChainFloorStore,
  metaSource?: SquadForumMetaSource,
): Promise<SquadForumSessionResolution> {
  let store: ForumOwnerChainFloorStore;
  try {
    store = floorStore ?? getRuntimeForumOwnerChainFloorStore();
  } catch {
    return { status: "unavailable", squad: null };
  }
  const authority = createForumAuthority(FORUM_AUTHORITY_CONFIG, () => at, store);
  const verified = await authority.refresh(snapshot, at);
  if (!verified.ok) return { status: "unavailable", squad: null };
  const principal = authority.graph.principalForKey(sessionKey, at);
  if (!principal) return { status: "unavailable", squad: null };

  for (const object of [...authority.graph.ownedObjects(principal, at)].sort((a, b) => a.localeCompare(b, "en"))) {
    if (!object.startsWith("forum_")) continue;
    if (authority.graph.ownerOf(object, at) === principal) {
      const label = await squadForumLabelFromMeta(object, authority.graph, snapshot, at, metaSource);
      return Object.freeze({
        status: "ready",
        squad: Object.freeze({
          forumId: object,
          owner: principal,
          label,
        }),
      });
    }
  }

  for (const forumId of uniqueForumIds(snapshot)) {
    const forumOwner = authority.graph.ownerOf(forumId, at);
    if (!forumOwner || forumOwner === principal) continue;
    if (authority.graph.checkForumSee(forumId, principal, at).allowed &&
        authority.graph.checkPost(forumId, principal, at).allowed) {
      const label = await squadForumLabelFromMeta(forumId, authority.graph, snapshot, at, metaSource);
      return Object.freeze({
        status: "ready",
        squad: Object.freeze({
          forumId,
          owner: forumOwner,
          label,
        }),
      });
    }
  }

  const enrolled = (snapshot.history?.accounts ?? []).some(
    account => account && typeof account === "object" && (account as { principal?: string }).principal === principal,
  );
  if (enrolled) return { status: "create", squad: null };
  return { status: "unavailable", squad: null };
}