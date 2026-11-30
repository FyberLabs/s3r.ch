/** Authority row wire parse via sociacl-ids 0.11.5. No local signing-byte builders. */
import { parseSeeGrant, parsePostGrant } from "sociacl-ids";
import {
  parseOwnerMembershipAssent,
  parseOwnerObjectSet,
  parseOwnerGroupCancel,
} from "sociacl-ids/owner-chain";
import { grantSoul } from "./acl-souls";
import { seaToPrincipalKey, seaFromPrincipalKey } from "./forum-check";
import { parseForumObjectRecord } from "./forum-object-record";

export type { AuthorityKind } from "./forum-authority-kinds";
export { forumAuthorityRowPurpose, wirePurposeFromAuthorityBytes, SOCIACL_IDS_MISSING_DOMAIN_EXPORTS } from "./forum-authority-purpose";
import type { AuthorityKind } from "./forum-authority-kinds";

export type GroupPredicate = "same-group" | "named-circle";
type Proof = { issuedAt: number; sig: string; attest?: string };
export type DirectGrant = Proof & { owner: string; object: string; accessor: string; stated: 0 | 1; from: number; until: number; hamState: number };
export type Membership = Proof & { role: "member" | "set"; predicate: GroupPredicate; set: string; member: string; setOwner: string; stated: 0 | 1; hamState: number; cancels: readonly string[] };
export type ObjectSet = Proof & { owner: string; object: string; predicate: GroupPredicate; set: string; stated: 0 | 1; hamState: number; cancels: readonly string[] };
export type GroupCancel = Proof & { kind: "membership" | "object-set"; rowSoul: string; cancelId: string; prior: readonly string[]; signer: string; predicate: GroupPredicate; set: string; member: string; setOwner: string; object?: string };
export type AuthorityRecord =
  | { kind: "object"; row: NonNullable<ReturnType<typeof parseForumObjectRecord>>["record"] }
  | { kind: "see" | "post"; row: Readonly<DirectGrant> }
  | { kind: "membership"; row: Readonly<Membership> }
  | { kind: "object-set"; row: Readonly<ObjectSet> }
  | { kind: "cancel"; row: Readonly<GroupCancel> };
export type ParsedAuthority = AuthorityRecord & { soul: string; bytes: Uint8Array; signer: string; cancellation: boolean };

export function objectPrincipal(object: unknown): string | null {
  if (typeof object !== "string") return null;
  const m = /^([a-z][a-z0-9]{1,15})_(p_[0-9a-f]{128})_[0-9a-f]{32}$/.exec(object);
  return m && !["claim", "ext", "post", "member", "objset"].includes(m[1]) ? seaFromPrincipalKey(m[2]) : null;
}

export const objectRecordSoul = (object: string) => object;

export function directGrantSoul(kind: "see" | "post", owner: string, object: string, accessor: string): string | null {
  const see = grantSoul(owner, object, accessor);
  if (!see) return null;
  if (kind === "see") return see;
  if (kind !== "post") return null;
  const parts = see.split("/");
  parts.splice(3, 0, "post");
  return parts.join("/");
}

export const membershipRecordSoul = (r: Pick<Membership, "setOwner" | "predicate" | "set" | "member">) =>
  `s3rch/acl/${seaToPrincipalKey(r.setOwner)}/member/${r.predicate}/${r.set}/${seaToPrincipalKey(r.member)}`;

export const objectSetRecordSoul = (r: Pick<ObjectSet, "owner" | "object" | "predicate" | "set">) =>
  `s3rch/acl/${seaToPrincipalKey(r.owner)}/objset/${r.predicate}/${r.set}/${r.object}`;

function attestField(input: Record<string, unknown>): { attest?: string } {
  return typeof input.attest === "string" && input.attest.length && input.attest.length <= 16384
    ? { attest: input.attest }
    : {};
}

/** sociacl-ids owner-group parsers refuse a present `attest` field; strip only for parse. */
function withoutAttest(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  if (!Object.hasOwn(input, "attest")) return input;
  const { attest: _attest, ...rest } = input as Record<string, unknown>;
  return rest;
}

export function parseForumAuthority(kind: AuthorityKind, input: unknown): ParsedAuthority | null {
  if (kind === "object") {
    const p = parseForumObjectRecord(input);
    return p ? { kind, row: p.record, bytes: p.bytes, soul: objectRecordSoul(p.record.object), signer: p.record.owner, cancellation: false } : null;
  }
  if (kind === "see") {
    const p = parseSeeGrant(input);
    if (!p.ok) return null;
    const grant = p.value.grant;
    const row: Readonly<DirectGrant> = Object.freeze({
      issuedAt: grant.issuedAt,
      sig: grant.sig,
      ...attestField(input as Record<string, unknown>),
      owner: grant.owner,
      object: grant.object,
      accessor: grant.accessor,
      stated: grant.stated,
      from: grant.from,
      until: grant.until,
      hamState: grant.hamState,
    });
    const soul = directGrantSoul("see", row.owner, row.object, row.accessor);
    if (!soul) return null;
    return { kind, row, signer: row.owner, cancellation: !row.stated, soul, bytes: p.value.bytes };
  }
  if (kind === "post") {
    const p = parsePostGrant(input);
    if (!p.ok) return null;
    const grant = p.value.grant;
    const row: Readonly<DirectGrant> = Object.freeze({
      issuedAt: grant.issuedAt,
      sig: grant.sig,
      ...attestField(input as Record<string, unknown>),
      owner: grant.owner,
      object: grant.object,
      accessor: grant.accessor,
      stated: grant.stated,
      from: grant.from,
      until: grant.until,
      hamState: grant.hamState,
    });
    const soul = directGrantSoul("post", row.owner, row.object, row.accessor);
    if (!soul) return null;
    return { kind, row, signer: row.owner, cancellation: !row.stated, soul, bytes: p.value.bytes };
  }
  if (kind === "membership") {
    const p = parseOwnerMembershipAssent(withoutAttest(input));
    if (!p.ok) return null;
    const a = p.value.assent;
    const row: Readonly<Membership> = Object.freeze({
      issuedAt: a.issuedAt,
      sig: a.sig,
      ...attestField(input as Record<string, unknown>),
      role: a.role,
      predicate: a.predicate,
      set: a.set,
      member: a.member,
      setOwner: a.setOwner,
      stated: a.stated,
      hamState: a.hamState,
      cancels: a.cancels,
    });
    return {
      kind,
      row,
      signer: row.role === "member" ? row.member : row.setOwner,
      cancellation: !row.stated,
      soul: membershipRecordSoul(row),
      bytes: p.value.bytes,
    };
  }
  if (kind === "object-set") {
    const p = parseOwnerObjectSet(withoutAttest(input));
    if (!p.ok) return null;
    const a = p.value.assent;
    const row: Readonly<ObjectSet> = Object.freeze({
      issuedAt: a.issuedAt,
      sig: a.sig,
      ...attestField(input as Record<string, unknown>),
      owner: a.owner,
      object: a.object,
      predicate: a.predicate,
      set: a.set,
      stated: a.stated,
      hamState: a.hamState,
      cancels: a.cancels,
    });
    return {
      kind,
      row,
      signer: row.owner,
      cancellation: !row.stated,
      soul: objectSetRecordSoul(row),
      bytes: p.value.bytes,
    };
  }
  if (kind === "cancel") {
    const p = parseOwnerGroupCancel(withoutAttest(input));
    if (!p.ok) return null;
    const c = p.value.cancel;
    const row: Readonly<GroupCancel> = Object.freeze({
      issuedAt: c.issuedAt,
      sig: c.sig,
      ...attestField(input as Record<string, unknown>),
      kind: c.kind,
      rowSoul: c.rowSoul,
      cancelId: c.cancelId,
      prior: c.prior,
      signer: c.signer,
      predicate: c.predicate,
      set: c.set,
      member: c.member,
      setOwner: c.setOwner,
      ...(c.kind === "object-set" && c.object ? { object: c.object } : {}),
    });
    return { kind, row, signer: row.signer, cancellation: true, soul: c.rowSoul, bytes: p.value.bytes };
  }
  return null;
}