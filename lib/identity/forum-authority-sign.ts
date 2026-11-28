import { parsePrincipalId } from "sociacl-ids";
import { normalizeLowS, ownerSignOffBytes, signWithKeyring } from "./sociacl-owner-chain-imports";
import { parseForumAuthority, type AuthorityKind } from "./forum-authority-records";
import { FORUM_OWNER_ROW_PURPOSE } from "./forum-authority-domains";
import { ownerSignOffBytes as ownerSignOffBytesLocal, normalizeLowS as normalizeLowSLocal } from "./forum-owner-chain";
import { type ForumRowEdgeContext, verifyForumAuthorityRowAtEdge } from "./forum-edge-verify";

function signOwnerRow(
  secret: Uint8Array,
  principal: string,
  purpose: string,
  payload: Uint8Array,
  currentKey: string,
): string | null {
  const p = parsePrincipalId(principal);
  if (!p.ok) return null;
  const writer = parsePrincipalId(currentKey);
  if (!writer.ok) return null;
  const built = ownerSignOffBytes(p.value, purpose, payload);
  if (!built.ok) return null;
  const signed = signWithKeyring(secret, built.value, writer.value);
  if (!signed.ok) return null;
  const low = normalizeLowS(signed.value);
  return low.ok ? low.value : null;
}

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
  const sig = signOwnerRow(secret, principal, FORUM_OWNER_ROW_PURPOSE[kind], parsed.bytes, currentKey);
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
  const built = ownerSignOffBytesLocal(principal.value, FORUM_OWNER_ROW_PURPOSE[kind], parsed.bytes);
  if (!built.ok) throw new Error(built.reason);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, built.value));
  const low = normalizeLowSLocal(bytesToBase64Url(raw));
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