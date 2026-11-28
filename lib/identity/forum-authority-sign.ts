import { POST_DOMAIN } from "sociacl-ids";
import { parseForumAuthority, type AuthorityKind } from "./forum-authority-records";
import { ownerSignRow } from "./forum-owner-chain";

const PURPOSE: Record<AuthorityKind, string> = {
  object: "sociacl-object-v2",
  see: "sociacl-see-grant-v2",
  post: POST_DOMAIN,
  membership: "sociacl-membership-assent-v2",
  "object-set": "sociacl-object-set-v2",
  cancel: "sociacl-cancel-v2",
};

/** Owner sign-off v1 for forum authority rows (tests and local fixtures). */
export function signForumAuthorityRow(
  kind: AuthorityKind,
  row: Record<string, unknown>,
  secret: Uint8Array,
  currentKey: string,
): string {
  const parsed = parseForumAuthority(kind, row);
  if (!parsed) throw new Error(`invalid ${kind} row`);
  const principal = kind === "object" ? String(row.owner) : parsed.signer;
  const sig = ownerSignRow(secret, principal, PURPOSE[kind], parsed.bytes, currentKey);
  if (!sig) throw new Error(`sign failed for ${kind}`);
  return sig;
}