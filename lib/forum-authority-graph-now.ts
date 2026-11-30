import type { ForumAuthorityHandle } from "./identity/forum-authority";

/** Evaluation second for graph reads: never below the last successful refresh epoch. */
export function forumAuthorityGraphNow(
  authority: Pick<ForumAuthorityHandle, "evaluationEpoch"> | null | undefined,
  wall = () => Math.floor(Date.now() / 1000),
): number {
  const epoch = authority?.evaluationEpoch() ?? null;
  const tick = wall();
  if (epoch == null) return tick;
  return tick < epoch ? epoch : tick;
}