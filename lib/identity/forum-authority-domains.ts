import { POST_DOMAIN } from "sociacl-ids";
import type { AuthorityKind } from "./forum-authority-records";

/** Canonical owner sign-off purpose kinds (SociACL row bytes). Single definition for verify/sign. */
export const FORUM_OWNER_ROW_PURPOSE: Readonly<Record<AuthorityKind, string>> = Object.freeze({
  object: "sociacl-object-v2",
  see: "sociacl-see-grant-v2",
  post: POST_DOMAIN,
  membership: "sociacl-membership-assent-v2",
  "object-set": "sociacl-object-set-v2",
  cancel: "sociacl-cancel-v2",
});