import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import { isForumObjectId } from "./identity/forum-check";

export const FORUM_SNAPSHOT_ROW_CAP = 1024;
export const FORUM_SNAPSHOT_RESPONSE_BYTE_CAP = 4 * 1024 * 1024;

export function forumSnapshotResponseBytes(forumId: string, owner: string, evaluatedAt: number, snapshot: { rows: readonly unknown[] }): number {
  return Buffer.byteLength(JSON.stringify({ version: 1, forumId, owner, evaluatedAt, snapshot }), "utf8");
}

/** Per-principal row/byte limits used by statement admission and squad create. */
export function forumOwnerQuotaLimits(enrolledPrincipals: number): { rowQuota: number; byteQuota: number } {
  const principals = Math.max(1, enrolledPrincipals);
  return {
    rowQuota: Math.min(128, Math.floor(512 / principals)),
    byteQuota: Math.min(256 * 1024, Math.floor(2 * 1024 * 1024 / principals)),
  };
}

type AuthorityEnvelope = Readonly<{ kind: AuthorityKind; soul: string; record: unknown }>;

export function ownedForumAuthorityRows(
  snapshot: { rows: readonly AuthorityEnvelope[] },
  principal: string,
): { rows: AuthorityEnvelope[]; bytes: number } {
  const owned = snapshot.rows.filter(envelope => {
    const value = parseForumAuthority(envelope.kind, envelope.record);
    return value && (value.kind === "object" || value.kind === "see" || value.kind === "post") &&
      value.row.owner === principal && (isForumObjectId(value.row.object, "room") ||
        (value.kind !== "post" && isForumObjectId(value.row.object, "stmt")) ||
        isForumObjectId(value.row.object, "forum"));
  });
  return { rows: owned, bytes: Buffer.byteLength(JSON.stringify(owned), "utf8") };
}

export function forumOwnerQuotaExceeded(
  snapshot: { rows: readonly AuthorityEnvelope[] },
  principal: string,
  enrolledPrincipals: number,
  additionalRows = 0,
): boolean {
  const { rowQuota, byteQuota } = forumOwnerQuotaLimits(enrolledPrincipals);
  const { rows, bytes } = ownedForumAuthorityRows(snapshot, principal);
  const roomObjects = new Set(
    rows.filter(row => row.kind === "object" && isForumObjectId((row.record as { object: string }).object, "room")).map(row => row.soul),
  );
  if (roomObjects.size > 32) return true;
  return rows.length + additionalRows > rowQuota || bytes > byteQuota;
}