import { linkId, parseEip55, parseOidcCredential, parsePrincipalId, resolveOwnerChain,
  signingBytes, verifyOwnerSignOff, type PrincipalId, type UnsignedRecord } from "sociacl-ids-owner-chain";
import { verifyForumSiwe, type ForumSiwePolicy } from "./forum-siwe";

export type LinkedCredential = Readonly<{ kind: "wallet"; address: string }> |
  Readonly<{ kind: "oidc"; iss: string; tenant: string; sub: string }>;

export function parseLinkedCredential(value: unknown): LinkedCredential | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind === "wallet" && Object.keys(row).sort().join() === "address,kind" && parseEip55(row.address).ok)
    return { kind: "wallet", address: row.address as string };
  if (row.kind === "oidc" && Object.keys(row).sort().join() === "iss,kind,sub,tenant") {
    const parsed = parseOidcCredential({ iss: row.iss, tenant: row.tenant, sub: row.sub });
    if (parsed.ok) return { kind: "oidc", ...parsed.value };
  }
  return null;
}

export type OwnerCredentialSnapshot = Readonly<{
  completeThrough: number;
  links: readonly unknown[];
  accounts: readonly unknown[];
}>;

export const credentialLinkPurpose = "linked-credential";
export const credentialRevocationPurpose = "linked-credential-revoke";

type Link = { principal: PrincipalId; key: PrincipalId; linkId: string; issuedAt: number };
type Failure = "invalid-evidence" | "missing-history" | "no-account" | "multiple-accounts" | "stale";
const deny = (reason: Failure) => ({ ok: false as const, reason });
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);

function fields(value: unknown, names: string): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.keys(value).sort().join() === names ? value as Record<string, unknown> : null;
}

/** The ACL source supplies all candidates, revocations and independent chain
 * checkpoints at the same instant. Signing and chain verification live in SociACL. */
export async function resolveOwnerCredential(credential: LinkedCredential, snapshot: OwnerCredentialSnapshot,
  now: number, walletPolicy: ForumSiwePolicy, signal: AbortSignal): Promise<
    { ok: true; value: Link } | { ok: false; reason: Failure }> {
  if (snapshot.completeThrough !== now) return deny("stale");
  if (!Array.isArray(snapshot.links) || snapshot.links.length > 128 ||
      !Array.isArray(snapshot.accounts) || snapshot.accounts.length > 64) return deny("invalid-evidence");
  const deadline = performance.now() + 5000;
  let work = 0;
  const budget = (rotations: readonly unknown[]) => {
    signal.throwIfAborted();
    work += 1 + rotations.length;
    return work <= 4096 && performance.now() < deadline;
  };
  const accounts = new Map<PrincipalId, {
    rotations: readonly unknown[]; context: { now: number; minSeq: number; headId: string }; revoked: Map<string, number>;
  }>();
  let revocations = 0;
  for (const raw of snapshot.accounts) {
    const row = fields(raw, "headId,minSeq,principal,revocations,rotations");
    if (!row || !isTime(row.minSeq) || typeof row.headId !== "string" || !Array.isArray(row.rotations) ||
        row.rotations.length > 32 || !Array.isArray(row.revocations) || row.revocations.length > 32)
      return deny("missing-history");
    const principal = parsePrincipalId(row.principal);
    if (!principal.ok || accounts.has(principal.value)) return deny("missing-history");
    const context = { now, minSeq: row.minSeq, headId: row.headId };
    if (!budget(row.rotations)) return deny("invalid-evidence");
    const chain = resolveOwnerChain(principal.value, row.rotations, context);
    if (!chain.ok) return deny("missing-history");
    revocations += row.revocations.length;
    if (revocations > 1024) return deny("invalid-evidence");
    const revoked = new Map<string, number>();
    for (const rawRevoke of row.revocations) {
      const revoke = fields(rawRevoke, "issuedAt,kind,linkId,ownerSig,principal,v");
      if (!revoke || revoke.v !== 1 || revoke.kind !== "revoke" || revoke.principal !== principal.value ||
          typeof revoke.linkId !== "string" || typeof revoke.ownerSig !== "string" ||
          !isTime(revoke.issuedAt) || revoke.issuedAt > now) return deny("invalid-evidence");
      const issuedAt = revoke.issuedAt;
      const bytes = signingBytes({ v: 1, kind: "revoke", principal: principal.value, linkId: revoke.linkId, issuedAt });
      // The full chain was checked against its current checkpoint above. Keep
      // revocations signed before a rotation effective under the verified prefix.
      const atRevocation = chain.value.rotations.filter(rotation => rotation.issuedAt <= issuedAt);
      if (!bytes.ok || !budget(atRevocation) || !verifyOwnerSignOff(principal.value, atRevocation,
        { now: issuedAt }, credentialRevocationPurpose, bytes.value, revoke.ownerSig).ok)
        return deny("invalid-evidence");
      revoked.set(revoke.linkId, Math.max(issuedAt, revoked.get(revoke.linkId) ?? 0));
    }
    accounts.set(principal.value, { rotations: row.rotations, context, revoked });
  }

  const candidates = new Map<string, Link>();
  for (const raw of snapshot.links) {
    const row = fields(raw, credential.kind === "wallet" ? "address,issuedAt,kind,nonce,ownerSig,principal,siwe,v" :
      "cred,issuedAt,kind,nonce,ownerSig,principal,v");
    if (!row || row.v !== 1 || row.kind !== credential.kind || !isTime(row.issuedAt) || row.issuedAt > now ||
        typeof row.nonce !== "string" || typeof row.ownerSig !== "string") return deny("invalid-evidence");
    const principal = parsePrincipalId(row.principal);
    if (!principal.ok) return deny("invalid-evidence");
    const account = accounts.get(principal.value);
    if (!account) return deny("missing-history");
    const base = { v: 1 as const, principal: principal.value, issuedAt: row.issuedAt, nonce: row.nonce };
    let record: UnsignedRecord;
    if (credential.kind === "wallet") {
      const address = parseEip55(row.address);
      if (!address.ok || address.value !== credential.address) return deny("invalid-evidence");
      record = { ...base, kind: "wallet", address: address.value };
    } else {
      const cred = parseOidcCredential(row.cred);
      if (!cred.ok || cred.value.iss !== credential.iss || cred.value.tenant !== credential.tenant ||
          cred.value.sub !== credential.sub) return deny("invalid-evidence");
      record = { ...base, kind: "oidc", cred: cred.value };
    }
    const bytes = signingBytes(record), id = linkId(record);
    if (!bytes.ok || !id.ok || !budget(account.rotations)) return deny("invalid-evidence");
    const signed = verifyOwnerSignOff(principal.value, account.rotations, account.context,
      credentialLinkPurpose, bytes.value, row.ownerSig);
    if (!signed.ok) {
      if (signed.reason === "retired-key") continue;
      return deny("invalid-evidence");
    }
    if (credential.kind === "wallet") {
      const proof = fields(row.siwe, "message,signature");
      if (!proof || typeof proof.message !== "string" || typeof proof.signature !== "string" ||
          !await verifyForumSiwe(credential.address, proof.message, proof.signature, bytes.value,
            base.issuedAt, base.issuedAt, walletPolicy, base.nonce)) return deny("invalid-evidence");
    }
    candidates.set(id.value, { principal: principal.value, key: signed.value.key, linkId: id.value, issuedAt: base.issuedAt });
  }
  if (!budget([])) return deny("invalid-evidence");

  const newest = new Map<PrincipalId, Link>();
  for (const candidate of [...candidates.values()].sort((a, b) => b.issuedAt - a.issuedAt)) {
    const first = newest.get(candidate.principal);
    if (!first) newest.set(candidate.principal, candidate);
    else if (first.issuedAt === candidate.issuedAt) return deny("multiple-accounts");
  }
  const eligible = [...newest.values()].filter(link =>
    (accounts.get(link.principal)?.revoked.get(link.linkId) ?? -1) < link.issuedAt);
  if (eligible.length === 0) return deny("no-account");
  if (eligible.length !== 1) return deny("multiple-accounts");
  return { ok: true, value: eligible[0] };
}
