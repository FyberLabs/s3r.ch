/** Domain/purpose for owner sign-off comes from SociACL wire bytes, not local string constants. */
import { POST_DOMAIN } from "sociacl-ids";
import {
  GROUP_CANCEL_DOMAIN,
  MEMBERSHIP_ASSENT_DOMAIN,
  OWNER_OBJECT_SET_DOMAIN,
} from "sociacl-ids/owner-chain";
import type { AuthorityKind } from "./forum-authority-kinds";

/** sociacl-ids 0.11.5 does not export SEE_DOMAIN / OBJECT_DOMAIN (only POST_DOMAIN and owner-chain domains). */
export const SOCIACL_IDS_MISSING_DOMAIN_EXPORTS =
  "sociacl-ids 0.11.6 should export SEE_DOMAIN and OBJECT_DOMAIN (see records.js) like POST_DOMAIN";

/** Read the length-prefixed purpose/domain from SociACL signing bytes (first lp field). */
export function wirePurposeFromAuthorityBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = view.getUint32(0, true);
  if (!Number.isSafeInteger(len) || len < 0 || len > bytes.length - 4) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(4, 4 + len));
  } catch {
    return null;
  }
}

/** Owner sign-off purpose for a parsed row; prefers wire bytes over kind mapping. */
export function forumAuthorityRowPurpose(kind: AuthorityKind, bytes: Uint8Array): string {
  const fromWire = wirePurposeFromAuthorityBytes(bytes);
  if (fromWire) return fromWire;
  if (kind === "post") return POST_DOMAIN;
  if (kind === "membership") return MEMBERSHIP_ASSENT_DOMAIN;
  if (kind === "object-set") return OWNER_OBJECT_SET_DOMAIN;
  if (kind === "cancel") return GROUP_CANCEL_DOMAIN;
  throw new Error(`${SOCIACL_IDS_MISSING_DOMAIN_EXPORTS}; cannot sign ${kind} without parsed bytes`);
}