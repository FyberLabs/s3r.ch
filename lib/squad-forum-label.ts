import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority-runtime";
import { parseSquadForumMetaRecord, verifySquadForumMetaSignOffCurrentKey } from "./squad-forum-meta";
import { resolveSquadForumMetaSource, type SquadForumMetaRow, type SquadForumMetaSource } from "./squad-forum-meta-store";

const DEFAULT_LABEL = "Squad";

function verifyMetaRow(
  row: SquadForumMetaRow,
  forumId: string,
  graph: Pick<ForumAuthorityGraph, "ownerOf" | "writerKey">,
  snapshot: ForumAuthoritySnapshot,
  at: number,
): string | null {
  const record = parseSquadForumMetaRecord(row.record);
  if (!record || record.forumId !== forumId) return null;
  const forumOwner = graph.ownerOf(forumId, at);
  if (!forumOwner || record.owner !== forumOwner) return null;
  const currentKey = graph.writerKey(forumOwner, at, at);
  if (!currentKey) return null;
  const account = snapshot.history?.accounts?.find(
    entry => entry && typeof entry === "object" && (entry as { principal?: string }).principal === forumOwner,
  );
  const rotations = Array.isArray((account as { rotations?: unknown } | undefined)?.rotations)
    ? (account as { rotations: readonly unknown[] }).rotations
    : [];
  const verified = verifySquadForumMetaSignOffCurrentKey(row.ownerSignOff, record, rotations, at, currentKey);
  return verified?.label ?? null;
}

/** Display label for a forum object; verified against SociACL owner chain on every read. */
export async function squadForumLabelFromMeta(
  forumId: string,
  graph: Pick<ForumAuthorityGraph, "ownerOf" | "writerKey">,
  snapshot: ForumAuthoritySnapshot,
  at: number,
  source?: SquadForumMetaSource,
): Promise<string> {
  const resolved = resolveSquadForumMetaSource(source);
  let row: SquadForumMetaRow | null;
  try {
    row = await resolved.read(forumId);
  } catch {
    return DEFAULT_LABEL;
  }
  if (!row) return DEFAULT_LABEL;
  const label = verifyMetaRow(row, forumId, graph, snapshot, at);
  return label ?? DEFAULT_LABEL;
}