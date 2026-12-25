import type { ForumAuthorityConfig } from "./identity/forum-authority";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";
import type { LiveSquadSpec } from "./squad-view";

export type SquadForumClientConfig = Readonly<{
  origin: string;
  config: ForumAuthorityConfig;
  authorityEndpoint: string;
  statementEndpoint: string;
  squad: LiveSquadSpec | null;
}>;

export function squadForumClientConfig(
  origin: string,
  squad: LiveSquadSpec | null,
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
): SquadForumClientConfig {
  return Object.freeze({
    origin,
    config,
    authorityEndpoint: "/forums/authority",
    statementEndpoint: "/forums/statement",
    squad: squad ? Object.freeze({ ...squad }) : null,
  });
}