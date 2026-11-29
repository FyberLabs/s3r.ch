import type { SeaPair } from "./identity/sea";
import type { ForumAuthorityGraph } from "./identity/forum-authority";
import type { DrawerRecord } from "./forum-drawer";
import { readDrawerSignature, signDrawerOwnerSignOff } from "./forum-drawer-sign";

export function seaPairP256Secret(pair: SeaPair): Uint8Array | null {
  if (typeof pair.priv !== "string" || !pair.priv.length) return null;
  try {
    const secret = Buffer.from(pair.priv, "base64url");
    return secret.length === 32 ? secret : null;
  } catch {
    return null;
  }
}

export function signDrawerRecordBrowser(record: DrawerRecord, pair: SeaPair, currentKey: string): string | null {
  const secret = seaPairP256Secret(pair);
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