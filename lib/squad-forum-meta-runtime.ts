import { resolveSiteOrigin } from "./site-origin";
import { createSquadForumMetaGraphSource, withVerifiedReadCache } from "./squad-forum-meta-graph";
import { squadForumMetaPeerGun } from "./squad-forum-meta-peer";
import { registerSquadForumMetaSource } from "./squad-forum-meta-store";

/** Wire owner-signed squad display names into the shared Gun peer graph (not Postgres). */
export function bootstrapSquadForumMetaGraph(): void {
  if (process.env.S3RCH_AUTHORITY_BACKEND !== "acl") return;
  const origin = resolveSiteOrigin(process.env);
  if (!origin) return;
  try {
    const gun = squadForumMetaPeerGun(origin);
    registerSquadForumMetaSource(withVerifiedReadCache(createSquadForumMetaGraphSource(gun)));
  } catch (error) {
    if (!(error instanceof Error) || !/already registered/.test(error.message)) throw error;
  }
}