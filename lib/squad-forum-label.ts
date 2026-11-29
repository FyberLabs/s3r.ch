import { createHash } from "node:crypto";
import { parseForumAuthority } from "./identity/forum-authority-records";
import type { ForumAuthoritySnapshot } from "./identity/forum-authority";
import { seaToPrincipalKey } from "./identity/forum-check";

/** Object-set metadata row that stores the squad display name on the forum object. */
export const SQUAD_FORUM_LABEL_PREDICATE = "named-circle" as const;

const LABEL_CHUNK_BYTES = 32;

export function mintSquadForumLabelSetId(owner: string, label: string): string {
  const trimmed = label.trim();
  if (!trimmed) throw Error("Squad label required");
  const tail = createHash("sha256").update(`s3rch:squad:label:${seaToPrincipalKey(owner)}:${trimmed}`).digest("hex");
  return `set_${seaToPrincipalKey(owner)}_${tail.slice(0, 32)}`;
}

export function squadForumLabelChunks(label: string): readonly string[] {
  const bytes = Buffer.from(label.trim(), "utf8");
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += LABEL_CHUNK_BYTES) {
    const slice = bytes.subarray(offset, offset + LABEL_CHUNK_BYTES);
    const padded = Buffer.alloc(LABEL_CHUNK_BYTES);
    slice.copy(padded);
    chunks.push(padded.toString("hex"));
  }
  return chunks.length ? chunks : [Buffer.alloc(LABEL_CHUNK_BYTES).toString("hex")];
}

export function squadForumLabelFromChunks(cancels: readonly string[]): string | null {
  if (!cancels.length) return null;
  const parts: Buffer[] = [];
  for (const hex of cancels) {
    if (!/^[0-9a-f]{64}$/.test(hex)) return null;
    parts.push(Buffer.from(hex, "hex"));
  }
  const joined = Buffer.concat(parts);
  const trimmed = joined.toString("utf8").replace(/\0+$/g, "").trim();
  return trimmed || null;
}

export function squadForumLabelFromSnapshot(
  snapshot: ForumAuthoritySnapshot,
  forumId: string,
  owner: string,
): string {
  for (const row of snapshot.rows) {
    const parsed = parseForumAuthority(row.kind, row.record);
    if (parsed?.kind !== "object-set") continue;
    if (parsed.row.object !== forumId || parsed.row.owner !== owner || parsed.row.stated !== 1) continue;
    if (parsed.row.predicate !== SQUAD_FORUM_LABEL_PREDICATE) continue;
    const label = squadForumLabelFromChunks(parsed.row.cancels);
    if (label) return label;
  }
  return "Squad";
}