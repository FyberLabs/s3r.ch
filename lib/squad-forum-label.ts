import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { parseSquadForumMetaRecord, verifySquadForumMetaSignOff } from "./squad-forum-meta";
import { resolveSquadForumMetaSource, type SquadForumMetaSource } from "./squad-forum-meta-store";

const DEFAULT_LABEL = "Squad";

/** Display label for a forum object; verified against SociACL owner chain on every read. */
export async function squadForumLabelFromMeta(
  forumId: string,
  graph: Pick<ForumAuthorityGraph, "ownerOf" | "writerKey">,
  snapshot: ForumAuthoritySnapshot,
  at: number,
  source?: SquadForumMetaSource,
): Promise<string> {
  let row;
  try {
    row = await resolveSquadForumMetaSource(source).read(forumId);
  } catch {
    return DEFAULT_LABEL;
  }
  if (!row) return DEFAULT_LABEL;
  const record = parseSquadForumMetaRecord(row.record);
  if (!record || record.forumId !== forumId) return DEFAULT_LABEL;
  const forumOwner = graph.ownerOf(forumId);
  if (!forumOwner || record.owner !== forumOwner) return DEFAULT_LABEL;
  const account = snapshot.history?.accounts?.find(
    entry => entry && typeof entry === "object" && (entry as { principal?: string }).principal === forumOwner,
  );
  const rotations = Array.isArray((account as { rotations?: unknown } | undefined)?.rotations)
    ? (account as { rotations: readonly unknown[] }).rotations
    : [];
  const verifyAt = Number.isFinite(record.issuedAt) ? record.issuedAt : at;
  const rotationsAtIssue = rotations.filter(entry => {
    if (!entry || typeof entry !== "object") return false;
    const rotationIssuedAt = (entry as { issuedAt?: unknown }).issuedAt;
    return typeof rotationIssuedAt === "number" && rotationIssuedAt <= verifyAt;
  });
  const verified = verifySquadForumMetaSignOff(row.ownerSignOff, record, rotationsAtIssue, verifyAt);
  return verified?.label ?? DEFAULT_LABEL;
}