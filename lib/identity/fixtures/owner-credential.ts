import { createHash } from "node:crypto";
import { p256 } from "@noble/curves/nist.js";
import * as ids from "sociacl-ids-owner-chain";
import { credentialLinkPurpose, credentialRevocationPurpose } from "../owner-credential-resolution";

// 0.11.3 ships these runtime exports, including owner-chain-core.d.ts, but the
// package entry declaration only surfaces the owner-chain verification methods.
const { ownerRotateBytes, ownerRotateId, ownerSignOffBytes, OWNER_CHAIN_GENESIS_PREV_ID } = ids as typeof ids & {
  ownerRotateBytes(row: ids.OwnerRotate): Uint8Array;
  ownerRotateId(row: ids.OwnerRotate): string;
  ownerSignOffBytes(principal: ids.PrincipalId, purpose: string, payload: Uint8Array): ids.Result<Uint8Array>;
  OWNER_CHAIN_GENESIS_PREV_ID: string;
};

const scalar = (n: number) => Uint8Array.from({ length: 32 }, (_, i) => i === 31 ? n : 0);

export function ownerKey(n: number): ids.PrincipalId {
  const pub = p256.getPublicKey(scalar(n), false);
  const parsed = ids.principalFromSec1(pub);
  if (!parsed.ok) throw Error("Invalid fixture key");
  return parsed.value;
}

function signature(bytes: Uint8Array, signer: number) {
  const signed = ids.signWithKeyring(scalar(signer), bytes, ownerKey(signer));
  if (!signed.ok) throw Error("Fixture signing failed");
  return signed.value;
}

export function ownerCredentialBytes(row: ids.UnsignedRecord) {
  const bytes = ids.signingBytes(row);
  if (!bytes.ok) throw Error("Invalid fixture record");
  return bytes.value;
}

export function ownerCredentialId(row: ids.UnsignedRecord) {
  return createHash("sha256").update(ownerCredentialBytes(row)).digest("hex");
}

export function signOwnerCredential(row: ids.UnsignedRecord, signer: number) {
  const purpose = row.kind === "revoke" ? credentialRevocationPurpose : credentialLinkPurpose;
  const bytes = ownerSignOffBytes(row.principal, purpose, ownerCredentialBytes(row));
  if (!bytes.ok) throw Error("Invalid fixture sign-off");
  return signature(bytes.value, signer);
}

export function ownerAccount(genesis: number, rotation?: { signer: number; at: number }) {
  const principal = ownerKey(genesis);
  if (!rotation) return { principal, minSeq: 0, headId: OWNER_CHAIN_GENESIS_PREV_ID,
    rotations: [] as ids.OwnerRotate[], revocations: [] as unknown[] };
  const row: ids.OwnerRotate = { v: 1, kind: "owner-rotate", principal, seq: 1, prevKey: principal,
    nextKey: ownerKey(rotation.signer), prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt: rotation.at, prevSig: "", nextSig: "" };
  const bytes = ownerRotateBytes(row);
  const signed = { ...row, prevSig: signature(bytes, genesis), nextSig: signature(bytes, rotation.signer) };
  return { principal, minSeq: 1, headId: ownerRotateId(signed), rotations: [signed], revocations: [] as unknown[] };
}
