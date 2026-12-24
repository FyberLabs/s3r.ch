import {
  verifyOwnerGroupCancel,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectRecord,
  verifyOwnerObjectSetRow,
  verifyOwnerPostGrant,
  verifyOwnerSeeGrant,
} from "sociacl-ids/owner-chain";
import type { ForumAuthoritySnapshot } from "./forum-authority";

type AuthorityRow = ForumAuthoritySnapshot["rows"][number];
import {
  parseForumAuthority,
  type AuthorityKind,
  type ParsedAuthority,
} from "./forum-authority-records";
import { ownerChainContext, resolveForumOwnerAccount } from "./forum-owner-chain";
import { retiredAuthoritySigner } from "./forum-grant-cancel-arbitration";
import type { AuthenticatedForumHistory } from "./forum-history-adapter";

export type ForumAuthorityResignIntent = Readonly<{
  kind: AuthorityKind;
  soul: string;
  fields: Readonly<Record<string, unknown>>;
}>;

function authorityPrincipal(row: ParsedAuthority): string {
  return row.kind === "object" ? row.row.owner : row.signer;
}

function admitId(row: ParsedAuthority): string {
  if (row.kind === "object-set") return "object-set:" + row.row.object;
  if (row.kind === "membership") return row.soul + ":" + row.row.role;
  return row.soul;
}

function verifyOwnerRow(
  row: ParsedAuthority,
  rotations: readonly unknown[],
  ctx: ReturnType<typeof ownerChainContext>,
) {
  const record = row.row;
  switch (row.kind) {
    case "object":
      return verifyOwnerObjectRecord(record, rotations, ctx);
    case "see":
      return verifyOwnerSeeGrant(record, rotations, ctx);
    case "post":
      return verifyOwnerPostGrant(record, rotations, ctx);
    case "membership":
      return verifyOwnerMembershipAssent(record, rotations, ctx);
    case "object-set":
      return verifyOwnerObjectSetRow(record, rotations, ctx);
    case "cancel":
      return verifyOwnerGroupCancel(record, rotations, ctx);
  }
}

function sameAdmittedShape(left: ParsedAuthority, right: ParsedAuthority): boolean {
  if (left.kind !== right.kind || admitId(left) !== admitId(right)) return false;
  switch (left.kind) {
    case "see":
    case "post":
      return (right.kind === "see" || right.kind === "post") &&
        left.row.stated === right.row.stated && left.row.accessor === right.row.accessor &&
        left.row.object === right.row.object;
    case "membership":
      return right.kind === "membership" &&
        left.row.role === right.row.role && left.row.member === right.row.member;
    case "object-set":
      return right.kind === "object-set" && left.row.object === right.row.object;
    case "cancel":
      return right.kind === "cancel" &&
        left.row.cancelId === right.row.cancelId && left.row.rowSoul === right.row.rowSoul;
    case "object":
      return right.kind === "object" && left.row.object === right.row.object;
  }
}

function hasCurrentReplacement(
  snapshot: ForumAuthoritySnapshot,
  row: ParsedAuthority,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
): boolean {
  const ctx = ownerChainContext(at);
  for (const envelope of snapshot.rows) {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed || !sameAdmittedShape(parsed, row)) continue;
    const verified = verifyOwnerRow(parsed, rotations, ctx);
    if (verified.ok && verified.value.key === currentKey) return true;
  }
  return false;
}

function rowNeedsResign(
  envelope: ForumAuthoritySnapshot["rows"][number],
  principal: string,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
  snapshot: ForumAuthoritySnapshot,
): ParsedAuthority | null {
  const parsed = parseForumAuthority(envelope.kind, envelope.record);
  if (!parsed || authorityPrincipal(parsed) !== principal) return null;
  const ctx = ownerChainContext(at);
  const verified = verifyOwnerRow(parsed, rotations, ctx);
  if (verified.ok) return verified.value.key === currentKey ? null : parsed;
  if (verified.reason !== "retired-key") return null;
  if (hasCurrentReplacement(snapshot, parsed, rotations, at, currentKey)) return null;
  const signer = retiredAuthoritySigner(parsed, rotations as AuthenticatedForumHistory["rotations"]);
  if (!signer || signer === currentKey) return null;
  return parsed;
}

function nextHamState(snapshot: ForumAuthoritySnapshot, id: string): number {
  let max = 0;
  for (const envelope of snapshot.rows) {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed || admitId(parsed) !== id || !("hamState" in parsed.row)) continue;
    max = Math.max(max, parsed.row.hamState);
  }
  const next = max + 1;
  if (!Number.isSafeInteger(next)) throw Error("Forum authority hamState exhausted");
  return next;
}

function nextObjectIssuedAt(snapshot: ForumAuthoritySnapshot, object: string, at: number): number {
  let max = 0;
  for (const envelope of snapshot.rows) {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed || parsed.kind !== "object" || parsed.row.object !== object) continue;
    max = Math.max(max, parsed.row.issuedAt);
  }
  const issuedAt = Math.max(at, max + 1);
  if (!Number.isSafeInteger(issuedAt)) throw Error("Forum authority issuance time unavailable");
  return issuedAt;
}

function resignFields(row: ParsedAuthority, snapshot: ForumAuthoritySnapshot, at: number): Record<string, unknown> {
  const base = { ...row.row, sig: "pending" };
  if (row.kind === "object") {
    return { ...base, issuedAt: nextObjectIssuedAt(snapshot, row.row.object, at) };
  }
  if (row.kind === "cancel") {
  // Group cancels carry no hamState; only refresh the issue time and signature.
    return { ...base, issuedAt: at };
  }
  const hamState = nextHamState(snapshot, admitId(row));
  return { ...base, hamState, issuedAt: at };
}

/** Rows still signed by a retired owner key and not superseded by a current-key winner. */
export function planForumAuthorityRotationResign(
  snapshot: ForumAuthoritySnapshot,
  principal: string,
  currentKey: string,
  at: number,
): readonly ForumAuthorityResignIntent[] {
  if (!Number.isSafeInteger(at) || at < 0) return [];
  const account = snapshot.history?.accounts?.find(entry => entry.principal === principal);
  const rotations = account?.rotations;
  if (!Array.isArray(rotations)) return [];
  const resolved = resolveForumOwnerAccount(principal, rotations, at, null);
  if (!resolved.ok || resolved.currentKey !== currentKey) return [];
  const candidates = snapshot.rows.flatMap(envelope => {
    const parsed = rowNeedsResign(envelope, principal, rotations, at, currentKey, snapshot);
    return parsed ? [parsed] : [];
  });
  const seen = new Set<string>();
  const intents: ForumAuthorityResignIntent[] = [];
  for (const row of candidates) {
    const id = admitId(row);
    const identity = JSON.stringify([row.kind, id, Buffer.from(row.bytes).toString("base64")]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const fields = resignFields(row, snapshot, at);
    const reparsed = parseForumAuthority(row.kind, fields);
    if (!reparsed) continue;
    intents.push(Object.freeze({ kind: row.kind, soul: reparsed.soul, fields: Object.freeze(fields) }));
  }
  return Object.freeze(intents);
}

/** True when no retired-key owner rows remain for this principal at `at`. */
export function forumAuthorityRotationResignComplete(
  snapshot: ForumAuthoritySnapshot,
  principal: string,
  currentKey: string,
  at: number,
): boolean {
  return planForumAuthorityRotationResign(snapshot, principal, currentKey, at).length === 0;
}

/** Sign and append re-signed owner authority after rotation. Idempotent via row identity. */
export async function appendForumAuthorityRotationResign(input: {
  snapshot: ForumAuthoritySnapshot;
  fence: string;
  principal: string;
  currentKey: string;
  at: number;
  sign: (intent: ForumAuthorityResignIntent) => Promise<ForumAuthoritySnapshot["rows"][number]>;
  append: (
    fence: string,
    rows: ForumAuthoritySnapshot["rows"],
    guard: () => void,
    signal: AbortSignal,
  ) => Promise<boolean>;
  signal: AbortSignal;
  guard?: () => void;
}): Promise<"complete" | "appended" | "conflict"> {
  const intents = planForumAuthorityRotationResign(input.snapshot, input.principal, input.currentKey, input.at);
  if (intents.length === 0) return "complete";
  const guard = input.guard ?? (() => {});
  const signed: AuthorityRow[] = [];
  for (const intent of intents) {
    guard();
    signed.push(await input.sign(intent));
  }
  guard();
  const identity = (envelope: ForumAuthoritySnapshot["rows"][number]) => {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed) throw Error("Invalid authority envelope");
    return JSON.stringify([parsed.kind, parsed.soul, Buffer.from(parsed.bytes).toString("base64")]);
  };
  const seen = new Set(input.snapshot.rows.map(identity));
  const additions = signed.filter(row => {
    const key = identity(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (additions.length === 0) return "complete";
  guard();
  const ok = await input.append(input.fence, additions, guard, input.signal);
  return ok ? "appended" : "conflict";
}