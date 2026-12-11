import { parsePrincipalId, principalFromSec1 } from "sociacl-ids";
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
  const sig = ownerSignRow(secret, principal, forumAuthorityRowPurpose(kind, parsed.bytes), parsed.bytes, currentKey);
  if (!sig) throw new Error(`sign failed for ${kind}`);
  return sig;
}

function base64UrlToBytes(value: string): Uint8Array {
  const pad = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replaceAll("=", "");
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
  const [pubX, pubY] = currentKey.split(".");
  if (!pubX || !pubY) throw new Error("bad writer key");
  const x = base64UrlToBytes(pubX);
  const y = base64UrlToBytes(pubY);
  const sec1 = new Uint8Array(97);
  sec1[0] = 0x04;
  sec1.set(x, 1);
  sec1.set(y, 49);
  const derived = principalFromSec1(sec1);
  if (!derived.ok || derived.value !== writer.value) throw new Error("signing key does not match currentKey");
  const built = ownerSignOffBytes(principal.value, forumAuthorityRowPurpose(kind, parsed.bytes), parsed.bytes);
  if (!built.ok) throw new Error(built.reason);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-384" }, key, built.value));
  const pubKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-384", x: pubX, y: pubY },
    { name: "ECDSA", namedCurve: "P-384" },
    false,
    ["verify"],
  );
  if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-384" }, pubKey, raw, built.value)) {
    throw new Error("signing key does not match currentKey");
  }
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