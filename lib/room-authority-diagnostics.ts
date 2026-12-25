import type { ForumAuthorityGraph, ForumAuthoritySnapshot } from "./identity/forum-authority";
import { forumAuthorityRetiredKeyDiagnosticUnresolved } from "./identity/forum-authority-rotation-resign";
import { parseForumAuthority } from "./identity/forum-authority-records";

/** Call only after successful refresh of complete authenticated history.
 * An old ownership signature is harmless only when current ownership of that
 * target is already admitted; unrelated old objects remain non-authoritative
 * history. Callers independently verify current parent and target ownership.
 * Grants and cancels require a verified replacement or superseding winner. */
export function roomAuthorityDiagnosticsBlock(diagnostics: readonly { index: number; reason: string }[],
  snapshot: ForumAuthoritySnapshot, graph: ForumAuthorityGraph, target?: string, at = snapshot.completeThrough): boolean {
  return diagnostics.some(diagnostic => {
    const envelope = snapshot.rows[diagnostic.index];
    if (diagnostic.reason !== "retired-key") return true;
    if (envelope?.kind !== "object")
      return forumAuthorityRetiredKeyDiagnosticUnresolved(diagnostic.index, snapshot, graph, at);
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    return !parsed || parsed.kind !== "object" ||
      ((target === undefined || parsed.row.object === target) && graph.ownerOf(parsed.row.object, at) !== parsed.row.owner);
  });
}

/** A protected read may return old ownership as non-authoritative history.
 * The caller must separately require current parent ownership and reader access.
 * Unlike write admission, this does not certify any child ownership. */
export function roomAuthorityReadDiagnosticsBlock(diagnostics: readonly { index: number; reason: string }[],
  snapshot: ForumAuthoritySnapshot, graph: ForumAuthorityGraph, at = snapshot.completeThrough): boolean {
  return diagnostics.some(diagnostic => {
    if (diagnostic.reason !== "retired-key") return true;
    const kind = snapshot.rows[diagnostic.index]?.kind;
    if (kind === "object") return false;
    return forumAuthorityRetiredKeyDiagnosticUnresolved(diagnostic.index, snapshot, graph, at);
  });
}
