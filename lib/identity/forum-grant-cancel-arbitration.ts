import { parseOwnerRotate } from "./forum-owner-chain";
import type { ParsedAuthority } from "./forum-authority-records";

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

type VerifiedRow = ParsedAuthority & { verifiedKey: string };

/** A group cancellation must be signed by the target's signer at the same or a later key epoch. */
export function groupCancelAdmitsOverTarget(
  cancel: VerifiedRow,
  target: VerifiedRow | undefined,
  rotations: readonly unknown[],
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
