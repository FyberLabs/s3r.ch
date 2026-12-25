import { parseForumAuthority, type AuthorityKind } from "./identity/forum-authority-records";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { resolveForumOwnerAccount } from "./identity/forum-owner-chain";
import { retiredAuthoritySigner } from "./identity/forum-grant-cancel-arbitration";
import { forumRowEdgeContext, verifyForumAuthorityRowAtEdge } from "./identity/forum-edge-verify";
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

// Discount only authenticated retired rows with a verified current-key
// replacement in the same slot. Same-key edits still consume quota. All
// history remains subject to the source-wide snapshot limits.
function chargeableRows(snapshot: ForumAuthoritySnapshot, principal: string, rows: AuthorityEnvelope[]) {
  const at = snapshot.completeThrough;
  const rotations = snapshot.history.accounts.find(a => a.principal === principal)?.rotations;
  if (!rotations?.length) return rows;
  const account = resolveForumOwnerAccount(principal, rotations, at, null);
  if (!account.ok) return rows;
  const edge = forumRowEdgeContext(snapshot, principal, at, account.currentKey);
  const current = new Set<string>();
  const retired = new Set<AuthorityEnvelope>();
  for (const row of rows) {
    const parsed = parseForumAuthority(row.kind, row.record);
    if (!parsed || row.soul !== parsed.soul || (parsed.cancellation && !parsed.row.issuedAt)) continue;
    if (retiredAuthoritySigner(parsed, account.history.rotations)) retired.add(row);
    else if (verifyForumAuthorityRowAtEdge(parsed.kind, parsed.row, edge)) current.add(parsed.soul);
  }
  return rows.filter(row => !retired.has(row) || !current.has(row.soul));
}

export function forumOwnerQuotaExceeded(
  snapshot: ForumAuthoritySnapshot,
  principal: string,
  enrolledPrincipals: number,
): boolean {
  const { rowQuota, byteQuota } = forumOwnerQuotaLimits(enrolledPrincipals);
  const { rows, bytes } = ownedForumAuthorityRows(snapshot, principal);
  const roomObjects = new Set(
    rows.filter(row => row.kind === "object" && isForumObjectId((row.record as { object: string }).object, "room")).map(row => row.soul),
  );
  if (roomObjects.size > 32) return true;
  if (rows.length <= rowQuota && bytes <= byteQuota) return false;
  // The owner quotas allocate half the snapshot. Reserve at most the
  // same share for replaced history, including across interrupted rotations.
  if (rows.length > 2 * rowQuota || bytes > 2 * byteQuota) return true;
  const charged = chargeableRows(snapshot, principal, rows);
  if (charged.length > rowQuota || Buffer.byteLength(JSON.stringify(charged), "utf8") > byteQuota) return true;
  const active = new Set(charged);
  const retained = rows.filter(row => !active.has(row));
  return retained.length > rowQuota || Buffer.byteLength(JSON.stringify(retained), "utf8") > byteQuota;
}