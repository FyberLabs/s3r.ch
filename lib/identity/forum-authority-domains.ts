import { POST_DOMAIN } from "sociacl-ids";
import {
  GROUP_CANCEL_DOMAIN,
  MEMBERSHIP_ASSENT_DOMAIN,
  OWNER_OBJECT_SET_DOMAIN,
} from "sociacl-ids/owner-chain";
import type { AuthorityKind } from "./forum-authority-kinds";

/** See-grant domain derived from the exported post-grant constant (OBJECT/SEE are not separate public exports in 0.11.5). */
export const FORUM_SEE_GRANT_DOMAIN = POST_DOMAIN.replace("post-grant", "see-grant");
export const FORUM_OBJECT_RECORD_DOMAIN = POST_DOMAIN.replace("post-grant-v2", "object-v2");

export function forumAuthorityRowPurpose(kind: AuthorityKind): string {
  if (kind === "post") return POST_DOMAIN;
  if (kind === "see") return FORUM_SEE_GRANT_DOMAIN;
  if (kind === "object") return FORUM_OBJECT_RECORD_DOMAIN;
  if (kind === "membership") return MEMBERSHIP_ASSENT_DOMAIN;
  if (kind === "object-set") return OWNER_OBJECT_SET_DOMAIN;
  if (kind === "cancel") return GROUP_CANCEL_DOMAIN;
  return FORUM_SEE_GRANT_DOMAIN;
}