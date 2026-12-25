import { spanFetch } from "./spanopticon";
import { readBoundedIdentityJson } from "./identity/bounded-json";
import { isForumObjectId, isSeaPubkey } from "./identity/forum-check";

import type { VisorRosterMember } from "./visor-companion-squad";

export async function readVisorSquadRoster(forum: string, signal: AbortSignal, fetcher: typeof fetch = spanFetch):
  Promise<readonly VisorRosterMember[]> {
  if (!isForumObjectId(forum, "forum")) throw Error("Invalid Squad forum");
  const response = await fetcher(`/forums/${encodeURIComponent(forum)}/visor-roster`, {
    mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok || response.redirected ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    await response.body?.cancel();
    throw Error("Squad roster unavailable");
  }
  const value = await readBoundedIdentityJson(response, 32_768, signal);
  if (!value || typeof value !== "object" || !("forum" in value) || value.forum !== forum ||
      !("members" in value) || !Array.isArray(value.members) || value.members.length > 128) {
    throw Error("Invalid Squad roster");
  }
  const seen = new Set<string>();
  return value.members.map(row => {
    if (!row || typeof row.principal !== "string" || !isSeaPubkey(row.principal) || seen.has(row.principal) ||
        (row.role !== "companion" && row.role !== "external")) throw Error("Invalid Squad roster member");
    seen.add(row.principal);
    return { principal: row.principal, role: row.role };
  });
}
