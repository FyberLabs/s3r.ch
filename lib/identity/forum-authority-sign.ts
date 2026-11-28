import { POST_DOMAIN, parsePrincipalId } from "sociacl-ids";
import { normalizeLowS, ownerSignOffBytes, signWithKeyring } from "sociacl-ids/records";
import { parseForumAuthority, type AuthorityKind } from "./forum-authority-records";
import { ownerChainContext, verifyOwnerRowSignOffFor } from "./forum-owner-chain";

function signOwnerRow(
  secret: Uint8Array,
  principal: string,
  purpose: string,
  payload: Uint8Array,
  currentKey: string,
): string | null {
  const p = parsePrincipalId(principal);
  if (!p.ok) return null;
  const built = ownerSignOffBytes(p.value, purpose, payload);
  if (!built.ok) return null;
  const signingKey = parsePrincipalId(currentKey);
  if (!signingKey.ok) return null;
  const signed = signWithKeyring(secret, built.value, signingKey.value);
  if (!signed.ok) return null;
  const low = normalizeLowS(signed.value);
  return low.ok ? low.value : null;
}

const PURPOSE: Record<AuthorityKind, string> = {
  object: "sociacl-object-v2",
  see: "sociacl-see-grant-v2",
  post: POST_DOMAIN,
  membership: "sociacl-membership-assent-v2",
  "object-set": "sociacl-object-set-v2",
  cancel: "sociacl-cancel-v2",
};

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
  const sig = signOwnerRow(secret, principal, PURPOSE[kind], parsed.bytes, currentKey);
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
  const principal = parsePrincipalId(kind === "object" ? String(row.owner) : parsed.signer);
  if (!principal.ok) throw new Error("bad principal");
  const built = ownerSignOffBytes(principal.value, PURPOSE[kind], parsed.bytes);
  if (!built.ok) throw new Error(built.reason);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, built.value));
  const low = normalizeLowS(bytesToBase64Url(raw));
  if (!low.ok) throw new Error(low.reason);
  void currentKey;
  return low.value;
}

export function verifyForumAuthorityRowSignature(
  kind: AuthorityKind,
  record: Record<string, unknown>,
  at: number,
  signingKey?: string,
): boolean {
  const parsed = parseForumAuthority(kind, record);
  if (!parsed || typeof record.sig !== "string") return false;
  const principal = kind === "object" ? String(record.owner) : parsed.signer;
  const verified = verifyOwnerRowSignOffFor(principal, [], ownerChainContext(at), PURPOSE[kind], parsed.bytes, record.sig);
  if (!verified.ok) return false;
  if (signingKey && verified.value.key !== signingKey) return false;
  return true;
}