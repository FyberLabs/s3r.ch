import { isForumObjectId, isSeaPubkey, sameEmbeddedPrincipal, seaToPrincipalKey } from "./identity/forum-check";

export function mintSquadForumId(owner: string, entropy = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")): string {
  if (!isSeaPubkey(owner)) throw Error("Owner SEA pubkey required");
  const id = `forum_${seaToPrincipalKey(owner)}_${entropy}`;
  if (!isForumObjectId(id, "forum") || !sameEmbeddedPrincipal(owner, id)) throw Error("Invalid squad forum id");
  return id;
}