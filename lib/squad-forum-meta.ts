import { parsePrincipalId } from "sociacl-ids";
import {
  ownerSignRow,
  verifyOwnerCurrentKeyRowSignOff,
  verifyOwnerSignOff,
  ownerChainContext,
} from "./identity/forum-owner-chain";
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
  /** Monotonic name revision; older verified rows never replace a newer seq. */
  seq: number;
  stated: 1;
}>;

/** Append-only meta index soul (per-seq children are authoritative). */
export function squadForumMetaSoul(forumId: string): string {
  return `s3rch/forum/${forumId}/meta`;
}

export function squadForumMetaSeqSoul(forumId: string, seq: number): string {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error("bad squad forum meta seq");
  return `${squadForumMetaSoul(forumId)}/${seq}`;
}

export function parseSquadForumMetaRecord(input: unknown): SquadForumMetaRecord | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  if (row.type !== SQUAD_FORUM_META_TYPE) return null;
  if (typeof row.forumId !== "string" || !isForumObjectId(row.forumId, "forum")) return null;
  if (typeof row.owner !== "string" || !parsePrincipalId(row.owner).ok) return null;
  if (typeof row.label !== "string" || !squadLabelWithinCap(row.label)) return null;
  if (typeof row.issuedAt !== "number" || !Number.isInteger(row.issuedAt) || row.issuedAt < 0) return null;
  if (typeof row.seq !== "number" || !Number.isSafeInteger(row.seq) || row.seq < 1) return null;
  if (row.stated !== 1) return null;
  return Object.freeze({
    type: SQUAD_FORUM_META_TYPE,
    forumId: row.forumId,
    owner: row.owner,
    label: row.label.trim(),
    issuedAt: row.issuedAt,
    seq: row.seq,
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
    seq: record.seq,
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

/** Verify OSF1 against the owner rotation chain at `at` (any non-retired key valid then). */
function ownerRotationsAt(rotations: readonly unknown[], at: number): readonly unknown[] {
  return rotations.filter(entry => {
    if (!entry || typeof entry !== "object") return false;
    const rotationIssuedAt = (entry as { issuedAt?: unknown }).issuedAt;
    return typeof rotationIssuedAt === "number" && rotationIssuedAt <= at;
  });
}

/** Verify OSF1 against the owner's current live key (same rule as squad create). */
export function verifySquadForumMetaSignOffCurrentKey(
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

/** @deprecated Historical issuedAt verification; production reads use current-key verify. */
export function verifySquadForumMetaSignOff(
  signOff: unknown,
  record: SquadForumMetaRecord,
  rotations: readonly unknown[],
  at: number,
): SquadForumMetaRecord | null {
  if (typeof signOff !== "string" || !signOff.startsWith(SQUAD_FORUM_META_SIGNOFF_PREFIX)) return null;
  const parsed = parseSquadForumMetaRecord(record);
  if (!parsed) return null;
  const signature = signOff.slice(SQUAD_FORUM_META_SIGNOFF_PREFIX.length);
  const ownerId = parsePrincipalId(parsed.owner);
  if (!ownerId.ok) return null;
  const verified = verifyOwnerSignOff(
    ownerId.value,
    ownerRotationsAt(rotations, at),
    ownerChainContext(at),
    SQUAD_FORUM_META_PURPOSE,
    squadForumMetaBytes(parsed),
    signature,
  );
  if (!verified.ok) return null;
  return parsed;
}
