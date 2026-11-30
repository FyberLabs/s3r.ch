import type { ForumAuthorityGraph, ForumAuthoritySnapshot } from "./identity/forum-authority";
import type { LiveSquadSpec } from "./squad-view";

const DEFAULT_SQUAD_LABEL = "Squad";

export type SquadForumSessionResolution = Readonly<
  | { status: "ready"; squad: LiveSquadSpec }
  | { status: "create"; squad: null }
  | { status: "unauthorized" | "unavailable" }
>;

export function squadForumIds(rows: ForumAuthoritySnapshot["rows"]): readonly string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row?.kind === "object" && typeof row.soul === "string" && row.soul.startsWith("forum_")) ids.add(row.soul);
  }
  return [...ids].sort((a, b) => a.localeCompare(b, "en"));
}

export function squadForForum(graph: ForumAuthorityGraph, forumId: string, principal: string, at: number): LiveSquadSpec | null {
  const owner = graph.ownerOf(forumId, at);
  if (!owner || (owner !== principal && !graph.checkForumSee(forumId, principal, at).allowed)) return null;
  return Object.freeze({ forumId, owner, label: DEFAULT_SQUAD_LABEL });
}

/** Select an owned forum first, then a forum the enrolled principal may read and post in. */
export function selectSquadForum(
  graph: ForumAuthorityGraph,
  forumIds: readonly string[],
  principal: string,
  at: number,
): LiveSquadSpec | null {
  const owned = forumIds.find(forumId => graph.ownerOf(forumId, at) === principal);
  if (owned) return Object.freeze({ forumId: owned, owner: principal, label: DEFAULT_SQUAD_LABEL });

  for (const forumId of forumIds) {
    const owner = graph.ownerOf(forumId, at);
    if (owner && graph.checkForumSee(forumId, principal, at).allowed &&
        graph.checkPost(forumId, principal, at).allowed) {
      return Object.freeze({ forumId, owner, label: DEFAULT_SQUAD_LABEL });
    }
  }
  return null;
}
