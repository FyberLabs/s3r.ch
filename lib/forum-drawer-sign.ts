import { parsePrincipalId } from "sociacl-ids";
import { ownerSignRow, verifyOwnerCurrentKeyRowSignOff, ownerChainContext } from "./identity/forum-owner-chain";
import { parseDrawerRecord, type DrawerRecord } from "./forum-drawer";
import { readForumSignature } from "./forum-sign";

export const DRAWER_OWNER_SIGNOFF_PREFIX = "OSF1:";
const DRAWER_SIGNOFF_PURPOSE = "s3rch-forum-child-v1";
const FIELD_ORDER = ["domain", "kind", "forumId", "agent", "id", "writer", "rev", "issuedAt", "stated", "body", "state", "target"] as const;

export function drawerRecordBytes(record: DrawerRecord): Uint8Array {
  const canonical = Object.fromEntries(FIELD_ORDER.map(key => [key, record[key]]));
  return new TextEncoder().encode(JSON.stringify(canonical));
}

export function signDrawerOwnerSignOff(secret: Uint8Array, record: DrawerRecord): string | null {
  const parsed = parseDrawerRecord(record);
  if (!parsed) return null;
  const sig = ownerSignRow(secret, parsed.writer, DRAWER_SIGNOFF_PURPOSE, drawerRecordBytes(parsed), parsed.writer);
  return sig ? `${DRAWER_OWNER_SIGNOFF_PREFIX}${sig}` : null;
}

export async function readDrawerSignature(
  sig: unknown,
  writer: string,
  record: DrawerRecord,
  rotations: readonly unknown[],
  at: number,
): Promise<DrawerRecord | null> {
  if (typeof sig !== "string" || !sig.length) return null;
  if (sig.startsWith(DRAWER_OWNER_SIGNOFF_PREFIX)) {
    const signature = sig.slice(DRAWER_OWNER_SIGNOFF_PREFIX.length);
    const parsed = parseDrawerRecord(record);
    if (!parsed || parsed.writer !== writer) return null;
    const writerId = parsePrincipalId(writer);
    if (!writerId.ok) return null;
    const verified = verifyOwnerCurrentKeyRowSignOff(
      writerId.value, rotations, ownerChainContext(at), DRAWER_SIGNOFF_PURPOSE, drawerRecordBytes(parsed), signature, writerId.value,
    );
    if (!verified.ok) return null;
    return parsed;
  }
  const payload = await readForumSignature(sig, writer);
  const verified = parseDrawerRecord(payload);
  if (!verified || JSON.stringify(verified) !== JSON.stringify(record)) return null;
  return verified;
}