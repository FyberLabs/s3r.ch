import type { ForumAuthorityConfig } from "./identity/forum-authority";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import type { LiveSquadSpec } from "./squad-view";

export type SquadForumClientConfig = Readonly<{
  origin: string;
  config: ForumAuthorityConfig;
  sessionBase: string;
  authorityEndpoint: string;
  statementEndpoint: string;
  squad: LiveSquadSpec;
}>;

export function squadForumClientConfig(origin: string, squad: LiveSquadSpec): SquadForumClientConfig {
  return Object.freeze({
    origin,
    config: FORUM_AUTHORITY_CONFIG,
    sessionBase: "/api/identity/sea",
    authorityEndpoint: "/api/squad/authority",
    statementEndpoint: "/api/squad/statement",
    squad: Object.freeze({ ...squad }),
  });
}