import type { ForumAuthorityGraph } from "./forum-authority";
import { recoveryInteger } from "./forum-recovery-records";
import {
  FORUM_RECORD_SIGNOFF_PURPOSE,
  forumRecordSignoffBytes,
  parseForumRecordOwnerSignoff,
} from "./forum-record-signoff";

export type PrincipalContentEvidence = Readonly<{
  acceptance?: unknown;
  bind?: unknown;
}>;

/** Resolve the SEA/ES384 signing key that authenticates content for this principal. */
export function resolvePrincipalContentSigningKey(
  graph: Pick<ForumAuthorityGraph, "writerKey" | "signingKeyAt" | "verifyAsPrincipal">,
  principal: string,
  issuedAt: number,
  now: number,
  signedRecord: unknown,
  evidence?: PrincipalContentEvidence,
): string | null {
  if (!recoveryInteger(issuedAt) || issuedAt > now) return null;
  const current = graph.writerKey(principal, issuedAt, now);
  if (current) return current;
  const bind = typeof evidence?.bind === "string" ? evidence.bind : null;
  const signature = bind ? parseForumRecordOwnerSignoff(bind) : null;
  const payload = forumRecordSignoffBytes(signedRecord);
  if (!signature || !payload || !graph.verifyAsPrincipal || evidence?.acceptance === undefined) return null;
  return graph.verifyAsPrincipal({
    expectedPrincipal: principal,
    purpose: FORUM_RECORD_SIGNOFF_PURPOSE,
    payload,
    signature,
    issuedAt,
    now,
    acceptance: evidence.acceptance,
  });
}

/** True when a retired signing key is allowed only with an acceptance receipt. */
export function principalContentRequiresAcceptance(
  graph: Pick<ForumAuthorityGraph, "writerKey" | "signingKeyAt">,
  principal: string,
  issuedAt: number,
  now: number,
): boolean {
  if (!recoveryInteger(issuedAt) || issuedAt > now) return false;
  if (graph.writerKey(principal, issuedAt, now)) return false;
  const historical = graph.signingKeyAt(principal, issuedAt, now);
  return historical !== null;
}