import { parsePrincipalId } from "sociacl-ids";
import { ownerSignRow, verifyOwnerCurrentKeyRowSignOff, ownerChainContext } from "./identity/forum-owner-chain";
import { isForumObjectId } from "./identity/forum-check";

export const SQUAD_FORUM_META_TYPE = "s3rch-forum-meta-v1" as const;
export const SQUAD_FORUM_META_SIGNOFF_PREFIX = "OSF1:";
export const SQUAD_FORUM_META_PURPOSE = "s3rch-forum-meta-v1";
export function squadLabelWithinCap(label: string): boolean {
  const trimmed = label.trim();
  if (!trimmed || !/^[^\x00-\x1f\x7f]+$/.test(trimmed)) return false;
  return [...trimmed].length <= 80;
}

export type SquadForumMetaRecord = Readonly<{
  type: typeof SQUAD_FORUM_META_TYPE;
  forumId: string;
  owner: string;
  label: string;
  issuedAt: number;
  stated: 1;
}>;

export function squadForumMetaSoul(forumId: string): string {
  return `s3rch/forum/${forumId}/meta`;
}

export function parseSquadForumMetaRecord(input: unknown): SquadForumMetaRecord | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (row.type !== SQUAD_FORUM_META_TYPE) return null;
  if (typeof row.forumId !== "string" || !isForumObjectId(row.forumId, "forum")) return null;
  if (typeof row.owner !== "string" || !parsePrincipalId(row.owner).ok) return null;
  if (typeof row.label !== "string" || !squadLabelWithinCap(row.label)) return null;
  if (typeof row.issuedAt !== "number" || !Number.isInteger(row.issuedAt) || row.issuedAt < 0) return null;
  if (row.stated !== 1) return null;
  return Object.freeze({
    type: SQUAD_FORUM_META_TYPE,
    forumId: row.forumId,
    owner: row.owner,
    label: row.label.trim(),
    issuedAt: row.issuedAt,
    stated: 1,
  });
}

export function squadForumMetaBytes(record: SquadForumMetaRecord): Uint8Array {
  const canonical = {
    type: record.type,
    forumId: record.forumId,
    owner: record.owner,
    label: record.label,
    issuedAt: record.issuedAt,
    stated: record.stated,
  };
  return new TextEncoder().encode(JSON.stringify(canonical));
}

export function signSquadForumMetaSignOff(
  secret: Uint8Array,
  record: SquadForumMetaRecord,
  currentKey: string,
): string | null {
  const parsed = parseSquadForumMetaRecord(record);
  if (!parsed) return null;
  const sig = ownerSignRow(secret, parsed.owner, SQUAD_FORUM_META_PURPOSE, squadForumMetaBytes(parsed), currentKey);
  return sig ? `${SQUAD_FORUM_META_SIGNOFF_PREFIX}${sig}` : null;
}

export function verifySquadForumMetaSignOff(
  signOff: unknown,
  record: SquadForumMetaRecord,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
): SquadForumMetaRecord | null {
  if (typeof signOff !== "string" || !signOff.startsWith(SQUAD_FORUM_META_SIGNOFF_PREFIX)) return null;
  const parsed = parseSquadForumMetaRecord(record);
  if (!parsed) return null;
  const signature = signOff.slice(SQUAD_FORUM_META_SIGNOFF_PREFIX.length);
  const ownerId = parsePrincipalId(parsed.owner);
  const keyId = parsePrincipalId(currentKey);
  if (!ownerId.ok || !keyId.ok) return null;
  const verified = verifyOwnerCurrentKeyRowSignOff(
    ownerId.value,
    rotations,
    ownerChainContext(at),
    SQUAD_FORUM_META_PURPOSE,
    squadForumMetaBytes(parsed),
    signature,
    keyId.value,
  );
  if (!verified.ok) return null;
  return parsed;
}