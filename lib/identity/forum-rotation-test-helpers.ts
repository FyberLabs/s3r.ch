import { p256 } from "@noble/curves/nist.js";
import { parsePrincipalId } from "sociacl-ids";
import {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerRotateId,
  parseOwnerRotate,
} from "./forum-owner-chain";

const b64 = (value: string | Uint8Array) => Buffer.from(value).toString("base64url");
const secret = (n: number) => { const bytes = new Uint8Array(32); bytes[31] = n; return bytes; };
const signScalar = (msg: Uint8Array, n: number, lowS = true) =>
  b64(p256.sign(msg, secret(n), { prehash: true, lowS, format: "compact" }));

export const forumRotationTestPub = (n: number) => {
  const bytes = p256.getPublicKey(secret(n), false);
  return b64(bytes.slice(1, 33)) + "." + b64(bytes.slice(33));
};

/** SociACL owner-rotate record (prior key + new-key PoP). */
export function mintOwnerForumRotation(options: {
  owner?: number;
  prev?: number;
  next?: number;
  principal?: string;
  prevKey?: string;
  nextKey?: string;
  at?: number;
  seq?: number;
  prevId?: string;
} = {}) {
  const { owner = 1, prev = 1, next = 2, at = 120, seq = 1, principal: principalInput, prevKey: prevKeyInput, nextKey: nextKeyInput, prevId = OWNER_CHAIN_GENESIS_PREV_ID } = options;
  const principal = principalInput ?? forumRotationTestPub(owner);
  const prevKey = prevKeyInput ?? forumRotationTestPub(prev);
  const nextKey = nextKeyInput ?? forumRotationTestPub(next);
  const principalId = parsePrincipalId(principal);
  const prevKeyId = parsePrincipalId(prevKey);
  const nextKeyId = parsePrincipalId(nextKey);
  if (!principalId.ok || !prevKeyId.ok || !nextKeyId.ok) throw new Error("bad owner-rotate fixture keys");
  const body = { v: 1 as const, kind: "owner-rotate" as const, principal: principalId.value, seq, prevKey: prevKeyId.value, nextKey: nextKeyId.value, prevId, issuedAt: at };
  const bytes = ownerRotateBytes(body);
  const row = { ...body, prevSig: signScalar(bytes, prev), nextSig: signScalar(bytes, next) };
  const parsed = parseOwnerRotate(row);
  if (!parsed.ok) throw new Error(`bad owner-rotate fixture: ${parsed.reason}`);
  return row;
}

/** @deprecated Use `mintOwnerForumRotation`. Witnessed `rotate` rows are mixed-mode. */
export const mintSeaForumRotation = mintOwnerForumRotation;

export function ownerRotateChainTip(rotations: readonly ReturnType<typeof mintOwnerForumRotation>[]) {
  const last = rotations.at(-1);
  return last ? ownerRotateId(last) : OWNER_CHAIN_GENESIS_PREV_ID;
}