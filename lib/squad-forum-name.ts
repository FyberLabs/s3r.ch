import { recoveryObject } from "./identity/forum-recovery-records";
import { isForumObjectId, type ForumSquadName } from "./identity/forum-check";

export function squadLabelWithinCap(label: string): boolean {
  const trimmed = label.trim();
  if (!trimmed || !/^[^\x00-\x1f\x7f]+$/.test(trimmed)) return false;
  return [...trimmed].length <= 80;
}

export function parseForumSquadName(input: unknown, forumId: string): ForumSquadName | null {
  const row = recoveryObject(input);
  if (!row || Object.keys(row).length !== 2 || row.forumId !== forumId || !isForumObjectId(forumId, "forum")) return null;
  if (typeof row.label !== "string" || !squadLabelWithinCap(row.label)) return null;
  return Object.freeze({ forumId, label: row.label.trim() });
}