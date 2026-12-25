import { base64url } from "jose";
import type { SeaPair } from "./identity/sea";
import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { DrawerRecord } from "./forum-drawer";
import { checkForumChildWrite } from "./identity/forum-child-write";
import { drawerRecordBytes, DRAWER_OWNER_SIGNOFF_PREFIX, DRAWER_SIGNOFF_PURPOSE, readDrawerSignature, signDrawerOwnerSignOff } from "./forum-drawer-sign";

export function seaPairSigningSecret(pair: SeaPair): Uint8Array | null {
  if (typeof pair.priv !== "string" || !pair.priv.length) return null;
  try {
    const secret = base64url.decode(pair.priv);
    return secret.length === 48 ? secret : null;
  } catch {
    return null;
  }
}

export function signDrawerRecordBrowser(record: DrawerRecord, pair: SeaPair, currentKey: string): string | null {
  const secret = seaPairSigningSecret(pair);
  if (!secret || pair.pub !== currentKey) return null;
  return signDrawerOwnerSignOff(secret, record, currentKey);
}

export function verifyDrawerRecordMesh(
  record: DrawerRecord,
  sig: string,
  graph: ForumAuthorityGraph,
  at: number,
  currentKey: string,
): DrawerRecord | null {
  const resolved = graph.writerKey(record.writer, record.issuedAt, at);
  if (!resolved || resolved !== currentKey) return null;
  const rotations = graph.signerRotations(record.writer, at) ?? [];
  return readDrawerSignature(sig, record.writer, record, rotations, at, currentKey);
}

/** Verify historical display only. The writer still needs current authority on this child. */
export function verifyDrawerDisplay(record: DrawerRecord, sig: string, graph: ForumAuthorityGraph, at: number, acceptance: unknown): boolean {
  if (acceptance === undefined || !sig.startsWith(DRAWER_OWNER_SIGNOFF_PREFIX) ||
      !checkForumChildWrite(graph, record.forumId, record.agent, record.id, record.writer, at).allowed) return false;
  return !!graph.verifyAsPrincipal?.({
    expectedPrincipal: record.writer, purpose: DRAWER_SIGNOFF_PURPOSE, payload: drawerRecordBytes(record),
    signature: sig.slice(DRAWER_OWNER_SIGNOFF_PREFIX.length), issuedAt: record.issuedAt, now: at, acceptance,
  });
}
