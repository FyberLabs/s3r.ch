import { getSquadForumMetaStore } from "./squad-forum-meta-store";

/** Display label for a forum object; stored as owner-signed metadata outside SociACL rows. */
export async function squadForumLabelFromMeta(forumId: string): Promise<string> {
  const meta = await getSquadForumMetaStore().get(forumId);
  return meta?.label?.trim() || "Squad";
}