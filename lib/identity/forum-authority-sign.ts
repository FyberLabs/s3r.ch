import { parsePrincipalId } from "sociacl-ids";
import { normalizeLowS, ownerSignOffBytes, ownerSignRow } from "./forum-owner-chain";
import { parseForumAuthority, type AuthorityKind, forumAuthorityRowPurpose } from "./forum-authority-records";
import { type ForumRowEdgeContext, verifyForumAuthorityRowAtEdge } from "./forum-edge-verify";

/** Owner sign-off v1 for forum authority rows (tests and local fixtures). */
export function signForumAuthorityRow(
  kind: AuthorityKind,
  row: Record<string, unknown>,
  secret: Uint8Array,
  currentKey: string,
): string {
  const parsed = parseForumAuthority(kind, row);
  if (!parsed) throw new Error(`invalid ${kind} row`);
  const principal = kind === "object" ? String(row.owner) : parsed.signer;
  const sig = ownerSignRow(secret, principal, forumAuthorityRowPurpose(kind), parsed.bytes, currentKey);
  if (!sig) throw new Error(`sign failed for ${kind}`);
  return sig;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** Browser WebCrypto: owner sign-off v1 over row bytes with low-S normalization. */
export async function signForumAuthorityRowWebCrypto(
  kind: AuthorityKind,
  row: Record<string, unknown>,
  key: CryptoKey,
  currentKey: string,
): Promise<string> {
  const parsed = parseForumAuthority(kind, row);
  if (!parsed) throw new Error(`invalid ${kind} row`);
  const writer = parsePrincipalId(currentKey);
  if (!writer.ok) throw new Error("bad writer key");
  const principal = parsePrincipalId(kind === "object" ? String(row.owner) : parsed.signer);
  if (!principal.ok) throw new Error("bad principal");
  const built = ownerSignOffBytes(principal.value, forumAuthorityRowPurpose(kind), parsed.bytes);
  if (!built.ok) throw new Error(built.reason);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, built.value));
  const low = normalizeLowS(bytesToBase64Url(raw));
  if (!low.ok) throw new Error(low.reason);
  return low.value;
}

export type { ForumRowEdgeContext };
export { verifyForumAuthorityRowAtEdge };

export function verifyForumAuthorityRowSignature(
  kind: AuthorityKind,
  record: Record<string, unknown>,
  ctx: ForumRowEdgeContext,
): boolean {
  return verifyForumAuthorityRowAtEdge(kind, record, ctx);
}