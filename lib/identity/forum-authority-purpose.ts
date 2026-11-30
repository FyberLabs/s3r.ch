/** Domain/purpose for owner sign-off comes from SociACL wire bytes, not local string constants. */
import type { AuthorityKind } from "./forum-authority-kinds";

/** sociacl-ids 0.11.6 should add typed signOwnerObjectRecord, signOwnerSeeGrant, and signOwnerPostGrant signers. */
export const SOCIACL_IDS_MISSING_DOMAIN_EXPORTS =
  "sociacl-ids 0.11.6 should export signOwnerObjectRecord, signOwnerSeeGrant, and signOwnerPostGrant (typed row signers)";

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

/** Owner sign-off purpose for a parsed row; uses SociACL wire bytes only. */
export function forumAuthorityRowPurpose(kind: AuthorityKind, bytes: Uint8Array): string {
  const fromWire = wirePurposeFromAuthorityBytes(bytes);
  if (fromWire) return fromWire;
  throw new Error(`${SOCIACL_IDS_MISSING_DOMAIN_EXPORTS}; cannot sign ${kind} without parsed bytes`);
}