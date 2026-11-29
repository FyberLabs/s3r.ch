import { getServerGun } from "./gun-server";
import { createSquadForumMetaGraphSource, withVerifiedReadCache } from "./squad-forum-meta-graph";
import { registerSquadForumMetaSource } from "./squad-forum-meta-store";

/** Wire owner-signed squad display names into the SEA graph (not Postgres). */
export function bootstrapSquadForumMetaGraph(): void {
  if (process.env.S3RCH_AUTHORITY_BACKEND !== "acl") return;
  try {
    const gun = getServerGun();
    registerSquadForumMetaSource(withVerifiedReadCache(createSquadForumMetaGraphSource(gun)));
  } catch (error) {
    if (!(error instanceof Error) || !/already registered/.test(error.message)) throw error;
  }
}