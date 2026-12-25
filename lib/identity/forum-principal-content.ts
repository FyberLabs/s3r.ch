import type { ForumAuthorityGraph } from "./forum-authority";
import { recoveryInteger } from "./forum-recovery-records";
import { readForumSignature } from "../forum-sign";
import {
  FORUM_RECORD_SIGNOFF_PURPOSE,
  forumRecordSignoffBytes,
  parseForumRecordOwnerSignoff,
} from "./forum-record-signoff";

export type PrincipalContentEvidence = Readonly<{
  acceptance?: unknown;
  bind?: string;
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
/** Decode a forum ES384 signature after resolving the principal content key. */
export async function resolvePrincipalSigningKeyForForumSignature(
  graph: Pick<ForumAuthorityGraph, "writerKey" | "signingKeyAt" | "verifyAsPrincipal">,
  principal: string,
  issuedAt: number,
  now: number,
  signature: string,
  evidence: PrincipalContentEvidence | undefined,
  read: (signature: string, key: string) => Promise<unknown> = readForumSignature,
): Promise<{ key: string; record: unknown } | null> {
  const current = graph.writerKey(principal, issuedAt, now);
  if (current) {
    try {
      const record = await read(signature, current);
      const key = resolvePrincipalContentSigningKey(graph, principal, issuedAt, now, record, evidence);
      if (key) return { key, record };
    } catch { /* fall through to historical */ }
  }
  const atIssued = graph.signingKeyAt(principal, issuedAt, now);
  if (!atIssued) return null;
  try {
    const record = await read(signature, atIssued);
    const key = resolvePrincipalContentSigningKey(graph, principal, issuedAt, now, record, evidence);
    if (!key) return null;
    if (key !== atIssued) return { key, record: await read(signature, key) };
    return { key, record };
  } catch {
    return null;
  }
}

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