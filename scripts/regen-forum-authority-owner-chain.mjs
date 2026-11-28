#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { p256 } from "@noble/curves/nist.js";
import {
  OWNER_CHAIN_GENESIS_PREV_ID,
  ownerRotateBytes,
  ownerSignOffBytes,
  signWithKeyring,
  normalizeLowS,
} from "sociacl-ids";

const require = createRequire(import.meta.url);
const { parseForumAuthority } = require("../lib/identity/forum-authority-records.ts");

const path = new URL("../lib/identity/vectors/forum-authority.json", import.meta.url);
const vectors = JSON.parse(readFileSync(path, "utf8"));
const secret = n => { const b = new Uint8Array(32); b[31] = n; return b; };
const pub = n => {
  const bytes = p256.getPublicKey(secret(n), false);
  return b64(bytes.slice(1, 33)) + "." + b64(bytes.slice(33));
};
const b64 = x => Buffer.from(x).toString("base64url");
const atRotate = 1700000030;

function ownerSign(scalar, principal, purpose, bytes) {
  const built = ownerSignOffBytes(principal, purpose, bytes);
  if (!built.ok) throw Error(built.reason);
  const signed = signWithKeyring(secret(scalar), built.value, pub(scalar));
  if (!signed.ok) throw Error(signed.reason);
  const low = normalizeLowS(signed.value);
  if (!low.ok) throw Error(low.reason);
  return low.value;
}

const p1 = vectors.context.authenticatedAccounts[0];
const p2 = vectors.context.authenticatedAccounts[1];
const rotateBody = { v: 1, kind: "owner-rotate", principal: p1, seq: 1, prevKey: p1, nextKey: p2, prevId: OWNER_CHAIN_GENESIS_PREV_ID, issuedAt: atRotate };
const rotateMsg = ownerRotateBytes(rotateBody);
vectors.context.rotationSets.rotated = [{
  ...rotateBody,
  prevSig: b64(p256.sign(rotateMsg, secret(1), { prehash: true, format: "compact" })),
  nextSig: b64(p256.sign(rotateMsg, secret(2), { prehash: true, format: "compact" })),
}];

const opKind = { put: "object", admit: "see", "admit-member": "membership", "admit-object-set": "object-set", "admit-cancel": "cancel" };
const purpose = {
  object: "sociacl-object-v2",
  see: "sociacl-see-grant-v2",
  post: "sociacl-post-grant-v2",
  membership: "sociacl-membership-assent-v2",
  "object-set": "sociacl-object-set-v2",
  cancel: "sociacl-cancel-v2",
};

for (const c of vectors.cases) {
  for (const step of c.steps) {
    const kind = opKind[step.op];
    if (!kind) continue;
    const row = step.record ?? step.row;
    if (!row || typeof row !== "object") continue;
    const parsed = parseForumAuthority(kind, row);
    if (!parsed) throw Error(`bad ${c.name} ${step.op}`);
    const rotated = step.rotations === "rotated";
    const signingScalar = kind === "membership"
      ? (row.role === "member" ? 2 : 1)
      : rotated || row.issuedAt >= atRotate ? 2 : 1;
    const principal = parsed.signer;
    row.sig = ownerSign(signingScalar, principal, purpose[kind], parsed.bytes);
  }
}

writeFileSync(path, JSON.stringify(vectors, null, 2) + "\n");
console.log("regenerated", path.pathname);