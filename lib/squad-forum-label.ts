import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { parseSquadForumMetaRecord, verifySquadForumMetaSignOff } from "./squad-forum-meta";
import { resolveSquadForumMetaSource, type SquadForumMetaSource } from "./squad-forum-meta-store";

const DEFAULT_LABEL = "Squad";

/** Display label for a forum object; verified against SociACL owner chain on every read. */
export async function squadForumLabelFromMeta(
  forumId: string,
  graph: Pick<ForumAuthorityGraph, "writerKey">,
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
  const account = snapshot.history?.accounts?.find(
    entry => entry && typeof entry === "object" && (entry as { principal?: string }).principal === record.owner,
  );
  const rotations = Array.isArray((account as { rotations?: unknown } | undefined)?.rotations)
    ? (account as { rotations: readonly unknown[] }).rotations
    : [];
  const writerKey = graph.writerKey(record.owner, at, at);
  if (!writerKey) return DEFAULT_LABEL;
  const verified = verifySquadForumMetaSignOff(row.ownerSignOff, record, rotations, at, writerKey);
  return verified?.label ?? DEFAULT_LABEL;
}