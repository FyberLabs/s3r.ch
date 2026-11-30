import { parseOwnerRotate } from "./forum-owner-chain";
import { resolveForumOwnerAccount } from "./forum-owner-chain";
import type { ParsedAuthority } from "./forum-authority-records";

/** Signing key that owned the principal's chain at an explicit issue second (no durable floor). */
export function signingKeyAtIssue(
  principal: string,
  issuedAt: number,
  rotations: readonly unknown[],
): string | null {
  const account = resolveForumOwnerAccount(principal, rotations, issuedAt, null);
  return account.ok ? account.currentKey : null;
}

export function rotationsAtOrBefore(rotations: readonly unknown[], bound: number): readonly unknown[] {
  return rotations.filter(entry => {
    const row = parseOwnerRotate(entry);
    return row.ok && row.value.issuedAt <= bound;
  });
}

/** True when laterKey sits on the owner rotation chain after earlierKey. */
export function isSuccessorSigningKey(
  earlierKey: string,
  laterKey: string,
  rotations: readonly unknown[],
): boolean {
  if (earlierKey === laterKey) return false;
  let cursor = earlierKey;
  const chain = [...rotations]
    .map(entry => parseOwnerRotate(entry))
    .filter((row): row is Extract<typeof row, { ok: true }> => row.ok)
    .sort((a, b) => a.value.issuedAt - b.value.issuedAt);
  for (const row of chain) {
    const { prevKey, nextKey } = row.value;
    if (cursor === prevKey) cursor = nextKey;
    if (cursor === laterKey) return true;
  }
  return false;
}

type RowWithKey = ParsedAuthority & { signingKeyAtIssue: string | null };

/** Whether a stated=0 cancellation may displace an admitted active grant on the same soul. */
export function cancellationAdmitsOverGrant(
  cancel: RowWithKey,
  grant: RowWithKey,
  rotations: readonly unknown[],
  evaluationAt: number,
): boolean {
  if (!cancel.cancellation || grant.cancellation) return false;
  if (cancel.row.issuedAt === 0) return false;
  const cancelKey = cancel.signingKeyAtIssue;
  const grantKey = grant.signingKeyAtIssue;
  if (!cancelKey || !grantKey) return false;
  if (cancelKey === grantKey) return true;
  if (isSuccessorSigningKey(cancelKey, grantKey, rotations)) return false;
  const currentAtEval = signingKeyAtIssue(cancel.signer, evaluationAt, rotations);
  if (currentAtEval && grantKey === currentAtEval) return false;
  return true;
}

/** Whether a new active grant may displace a stated=0 cancellation on the same soul. */
export function grantAdmitsOverCancellation(
  grant: RowWithKey,
  cancel: RowWithKey,
  rotations: readonly unknown[],
  evaluationAt: number,
): boolean {
  if (!cancel.cancellation || grant.cancellation) return false;
  if (cancel.row.issuedAt === 0) return false;
  return !cancellationAdmitsOverGrant(cancel, grant, rotations, evaluationAt);
}

/** Historical owner-chain context for retire-key re-check at row issue time (no live floor). */
export function issuedOwnerChainContext(issuedAt: number): { now: number; policy: { clockSkewSeconds: number } } {
  return Object.freeze({ now: issuedAt, policy: { clockSkewSeconds: 0 } });
}

/** Whether a signed `cancel` row may count toward group cancellation ids for its `rowSoul`. */
export function groupCancelAdmitsOverTarget(
  cancel: RowWithKey,
  target: RowWithKey | undefined,
  rotations: readonly unknown[],
  evaluationAt: number,
): boolean {
  if (cancel.kind !== "cancel") return false;
  if (cancel.row.issuedAt === 0) return false;
  if (!target) return true;
  if (!target.cancellation) {
    return cancellationAdmitsOverGrant(cancel, target, rotations, evaluationAt);
  }
  if (cancellationAdmitsOverGrant(cancel, target, rotations, evaluationAt)) return true;
  if (cancellationAdmitsOverGrant(target, cancel, rotations, evaluationAt)) return false;
  return cancel.row.issuedAt >= target.row.issuedAt;
}
