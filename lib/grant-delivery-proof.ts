import { ownerKeyVerify, ownerSignOffBytes } from "sociacl-ids/owner-chain";
import { parsePrincipalId } from "sociacl-ids";
import type { GrantDeliveryKind, GunGrantDeliveryNode, GunGrantTombstone } from "./grant-delivery";
import type { ForumAuthorityGraph } from "./identity/forum-authority";
import { objectPrincipal } from "./identity/forum-authority-records";
import { ownerSignRow } from "./identity/forum-owner-chain";
import type { SeaPair } from "./identity/sea";

export type GrantProofGraph = Pick<ForumAuthorityGraph, "writerKey">;
type Delivery = GunGrantDeliveryNode | GunGrantTombstone;
const purpose = "s3rch-grant-inbox-v2";
const encoder = new TextEncoder();

export function scopedGrantClaim(principal: string, claim: string) {
  return "s3rch:grant-claim:" + principal + ":" + encodeURIComponent(claim);
}

export function grantClaimName(object: string, principal: string): string | null {
  const prefix = "s3rch:grant-claim:" + principal + ":";
  if (!object.startsWith(prefix)) return null;
  try {
    const claim = decodeURIComponent(object.slice(prefix.length));
    return claim && scopedGrantClaim(principal, claim) === object ? claim : null;
  } catch { return null; }
}

export function expectedGrantPrincipal(kind: GrantDeliveryKind, id: string) {
  if (kind === "room" && id.startsWith("room_")) return objectPrincipal(id);
  const segment = kind === "item" ? "post" : kind === "room" ? "room" : "grant-claim";
  const prefix = "s3rch:" + segment + ":";
  if (!id.startsWith(prefix)) return null;
  const principal = parsePrincipalId(id.slice(prefix.length).split(":", 1)[0]);
  return principal.ok ? principal.value : null;
}

function proofBytes(node: Delivery) {
  return encoder.encode(JSON.stringify([
    node.kind, node.objectId, node.owner, node.accessor, node.ts, node.retracted === 1 ? 1 : 0,
    ...(node.retracted === 1 ? [] : [node.from, node.until, node.payload]),
  ]));
}

export function authenticateGrantNode(node: Delivery, sig: unknown, graph: GrantProofGraph, now: number) {
  const expected = expectedGrantPrincipal(node.kind, node.objectId);
  if (!expected || expected !== node.owner || typeof sig !== "string" || !Number.isSafeInteger(node.ts) ||
      node.ts < 0 || node.ts > now) return false;
  const key = parsePrincipalId(graph.writerKey(expected, node.ts, now));
  const principal = parsePrincipalId(expected);
  if (!key.ok || !principal.ok || (!node.retracted && node.payload.length > 128 * 1024)) return false;
  const signed = ownerSignOffBytes(principal.value, purpose, proofBytes(node));
  return signed.ok && ownerKeyVerify(key.value, sig, signed.value);
}

export function signGrantNode(node: Delivery, pair: SeaPair, graph: GrantProofGraph, now: number) {
  const principal = expectedGrantPrincipal(node.kind, node.objectId);
  if (!principal || principal !== node.owner || graph.writerKey(principal, node.ts, now) !== pair.pub) return null;
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(pair.priv)) return null;
    const scalar = Uint8Array.from(atob(pair.priv.replaceAll("-", "+").replaceAll("_", "/") + "="), c => c.charCodeAt(0));
    try { return ownerSignRow(scalar, principal, purpose, proofBytes(node), pair.pub); }
    finally { scalar.fill(0); }
  } catch { return null; }
}
