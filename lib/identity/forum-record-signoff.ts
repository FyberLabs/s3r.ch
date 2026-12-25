import { parsePrincipalId } from "sociacl-ids";
import { ownerSignRow, verifyOwnerCurrentKeyRowSignOff, ownerChainContext } from "./forum-owner-chain";
import { uniqueJson } from "./forum-witness-json";

export const FORUM_RECORD_OWNER_PREFIX = "OSF1:";
export const FORUM_RECORD_SIGNOFF_PURPOSE = "s3rch-forum-record-v1";

/** Canonical owner-sign-off payload for a forum ES384 record (pre-signature JSON). */
export function forumRecordSignoffBytes(record: unknown): Uint8Array | null {
  try {
    const payload = JSON.stringify(record);
    if (!payload || payload.length > 1024 * 1024 || uniqueJson(payload) === null) return null;
    return new TextEncoder().encode(JSON.stringify(["s3rch-forum-record-binding-v1", payload]));
  } catch {
    return null;
  }
}

export function signForumRecordOwnerSignoff(
  secret: Uint8Array,
  record: unknown,
  principal: string,
  currentKey: string,
): string | null {
  const bytes = forumRecordSignoffBytes(record);
  if (!bytes) return null;
  const sig = ownerSignRow(secret, principal, FORUM_RECORD_SIGNOFF_PURPOSE, bytes, currentKey);
  return sig ? `${FORUM_RECORD_OWNER_PREFIX}${sig}` : null;
}

export function parseForumRecordOwnerSignoff(bind: unknown): string | null {
  if (typeof bind !== "string" || !bind.startsWith(FORUM_RECORD_OWNER_PREFIX) || bind.length <= FORUM_RECORD_OWNER_PREFIX.length) {
    return null;
  }
  const signature = bind.slice(FORUM_RECORD_OWNER_PREFIX.length);
  return signature.length === 128 ? signature : null;
}

export function verifyForumRecordOwnerSignoffCurrent(
  record: unknown,
  principal: string,
  bind: string,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
): boolean {
  const signature = parseForumRecordOwnerSignoff(bind);
  const bytes = forumRecordSignoffBytes(record);
  const principalId = parsePrincipalId(principal);
  const keyId = parsePrincipalId(currentKey);
  if (!signature || !bytes || !principalId.ok || !keyId.ok) return false;
  const verified = verifyOwnerCurrentKeyRowSignOff(
    principalId.value, rotations, ownerChainContext(at), FORUM_RECORD_SIGNOFF_PURPOSE, bytes, signature, keyId.value,
  );
  return verified.ok;
}