import { parsePrincipalId } from "sociacl-ids";
import { ownerSignRow, verifyOwnerCurrentKeyRowSignOff, ownerChainContext } from "./identity/forum-owner-chain";
import { parseDrawerRecord, type DrawerRecord } from "./forum-drawer";

export const DRAWER_OWNER_SIGNOFF_PREFIX = "OSF1:";
export const DRAWER_SIGNOFF_PURPOSE = "s3rch-forum-child-v1";
const FIELD_ORDER = ["domain", "kind", "forumId", "agent", "id", "writer", "rev", "issuedAt", "stated", "body", "state", "target"] as const;

export function drawerRecordBytes(record: DrawerRecord): Uint8Array {
  const canonical = Object.fromEntries(FIELD_ORDER.map(key => [key, record[key]]));
  return new TextEncoder().encode(JSON.stringify(canonical));
}

/** Sign with the current key material; `record.writer` remains the stable principal. */
export function signDrawerOwnerSignOff(secret: Uint8Array, record: DrawerRecord, currentKey: string): string | null {
  const parsed = parseDrawerRecord(record);
  if (!parsed) return null;
  const sig = ownerSignRow(secret, parsed.writer, DRAWER_SIGNOFF_PURPOSE, drawerRecordBytes(parsed), currentKey);
  return sig ? `${DRAWER_OWNER_SIGNOFF_PREFIX}${sig}` : null;
}

export function readDrawerSignature(
  sig: unknown,
  principal: string,
  record: DrawerRecord,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
): DrawerRecord | null {
  if (typeof sig !== "string" || !sig.length || !sig.startsWith(DRAWER_OWNER_SIGNOFF_PREFIX)) return null;
  const signature = sig.slice(DRAWER_OWNER_SIGNOFF_PREFIX.length);
  const parsed = parseDrawerRecord(record);
  if (!parsed || parsed.writer !== principal) return null;
  const principalId = parsePrincipalId(principal);
  const keyId = parsePrincipalId(currentKey);
  if (!principalId.ok || !keyId.ok) return null;
  const verified = verifyOwnerCurrentKeyRowSignOff(
    principalId.value, rotations, ownerChainContext(at), DRAWER_SIGNOFF_PURPOSE, drawerRecordBytes(parsed), signature, keyId.value,
  );
  if (!verified.ok) return null;
  return parsed;
}