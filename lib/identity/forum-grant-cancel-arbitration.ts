import { parsePrincipalId } from "sociacl-ids";
import { ownerKeyVerify, ownerSignOffBytes } from "sociacl-ids/owner-chain";
import type { AuthenticatedForumHistory } from "./forum-history-adapter";
import { parseOwnerRotate } from "./forum-owner-chain";
import { forumAuthorityRowPurpose, type ParsedAuthority } from "./forum-authority-records";

export function rotationsAtOrBefore(rotations: readonly unknown[], bound: number): readonly unknown[] {
  return rotations.filter(entry => {
    const row = parseOwnerRotate(entry);
    return row.ok && row.value.issuedAt <= bound;
  });
}

type VerifiedRotations = AuthenticatedForumHistory["rotations"];

/** Identify which retired chain key signed a row, from authenticated history only. */
export function retiredAuthoritySigner(row: ParsedAuthority, rotations: VerifiedRotations): string | undefined {
  const principal = parsePrincipalId(row.signer);
  if (!principal.ok) return;
  const message = ownerSignOffBytes(principal.value, forumAuthorityRowPurpose(row.kind, row.bytes), row.bytes);
  if (!message.ok) return;
  return rotations.findLast(({ prevKey }) => {
    const key = parsePrincipalId(prevKey);
    return key.ok && ownerKeyVerify(key.value, row.row.sig, message.value);
  })?.prevKey;
}

/** @deprecated Use {@link retiredAuthoritySigner}. */
export const retiredCancellationSigner = retiredAuthoritySigner;

/** Compare only transitions from the authenticated owner chain. */
export function isSuccessorSigningKey(earlierKey: string, laterKey: string, rotations: VerifiedRotations): boolean {
  const first = rotations.findIndex(rotation => rotation.prevKey === earlierKey);
  return first !== -1 && rotations.some((rotation, index) => index >= first && rotation.nextKey === laterKey);
}

type VerifiedRow = ParsedAuthority & { verifiedKey: string };

/** Deterministic signed HAM merge: higher state, cancellation, smaller bytes. */
export function forumAuthorityArbitrationWins(
  next: ParsedAuthority,
  prev: ParsedAuthority | undefined,
): boolean {
  if (!prev) return true;
  if (!("hamState" in next.row) || !("hamState" in prev.row)) return next.row.issuedAt > prev.row.issuedAt;
  if (next.row.hamState !== prev.row.hamState) return next.row.hamState > prev.row.hamState;
  if (next.row.stated !== prev.row.stated) return next.row.stated === 0;
  for (let i = 0; i < Math.min(next.bytes.length, prev.bytes.length); i++) {
    if (next.bytes[i] !== prev.bytes[i]) return next.bytes[i] < prev.bytes[i];
  }
  return next.bytes.length < prev.bytes.length;
}

/** A group cancellation must be signed by the target's signer at the same or a later key epoch. */
export function groupCancelAdmitsOverTarget(
  cancel: VerifiedRow,
  target: VerifiedRow | undefined,
  rotations: VerifiedRotations,
): boolean {
  if (cancel.kind !== "cancel" || cancel.row.issuedAt === 0) return false;
  if (!target) return true;
  if (cancel.signer !== target.signer || isSuccessorSigningKey(cancel.verifiedKey, target.verifiedKey, rotations)) return false;
  return !target.cancellation || cancel.row.issuedAt >= target.row.issuedAt;
}

export function cancellationHistoryProblem(priorById: ReadonlyMap<string, ReadonlySet<string>>) {
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(id: string): "missing-cancellation-history" | "cyclic-cancellation-history" | undefined {
    if (visited.has(id)) return;
    if (visiting.has(id)) return "cyclic-cancellation-history";
    const dependencies = priorById.get(id);
    if (!dependencies) return "missing-cancellation-history";
    visiting.add(id);
    for (const prior of dependencies) {
      const problem = visit(prior);
      if (problem) return problem;
    }
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of priorById.keys()) {
    const problem = visit(id);
    if (problem) return problem;
  }
}
