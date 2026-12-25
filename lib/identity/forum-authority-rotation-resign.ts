import { base64url } from "jose";
import {
  verifyOwnerGroupCancel,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectRecord,
  verifyOwnerObjectSetRow,
  verifyOwnerPostGrant,
  verifyOwnerSeeGrant,
} from "sociacl-ids/owner-chain";
import type { ForumAuthorityGraph, ForumAuthoritySnapshot } from "./forum-authority";

type AuthorityRow = ForumAuthoritySnapshot["rows"][number];
import {
  parseForumAuthority,
  type AuthorityKind,
  type ParsedAuthority,
} from "./forum-authority-records";
import { ownerChainContext, resolveForumOwnerAccount } from "./forum-owner-chain";
import { forumAuthorityArbitrationWins, isSuccessorSigningKey, retiredAuthoritySigner } from "./forum-grant-cancel-arbitration";
import type { AuthenticatedForumHistory } from "./forum-history-adapter";

export type ForumAuthorityResignIntent = Readonly<{
  kind: AuthorityKind;
  soul: string;
  fields: Readonly<Record<string, unknown>>;
}>;

export function authorityPrincipal(row: ParsedAuthority): string {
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

/** Same arbitration slot (ignores `stated` / `hamState`). */
function sameAuthoritySlot(left: ParsedAuthority, right: ParsedAuthority): boolean {
  return left.kind === right.kind && admitId(left) === admitId(right);
}

function sameAdmittedShape(left: ParsedAuthority, right: ParsedAuthority): boolean {
  if (!sameAuthoritySlot(left, right)) return false;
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
    if (!parsed || ignoredCancellation(parsed) || !sameAdmittedShape(parsed, row)) continue;
    const verified = verifyOwnerRow(parsed, rotations, ctx);
    if (verified.ok && verified.value.key === currentKey) return true;
  }
  return false;
}

// Match the same signer and role used by groupCancellationTarget in the graph.
// A successor grant in that slot outranks the retired cancellation by epoch.
function targetsGroupGrant(cancel: ParsedAuthority, grant: ParsedAuthority): boolean {
  if (cancel.kind !== "cancel" || cancel.soul !== grant.soul || cancel.signer !== grant.signer) return false;
  const row = cancel.row;
  if (row.kind === "object-set") return grant.kind === "object-set" && grant.row.object === row.object;
  return grant.kind === "membership" && grant.row.role === (row.signer === row.member ? "member" : "set");
}

/** A current-key row in the same slot already wins over this retired row at `at`. */
function supersededByCurrentKeyWinner(
  snapshot: ForumAuthoritySnapshot,
  row: ParsedAuthority,
  rotations: readonly unknown[],
  at: number,
  currentKey: string,
): boolean {
  const ctx = ownerChainContext(at);
  for (const envelope of snapshot.rows) {
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed || ignoredCancellation(parsed)) continue;
    const successorTarget = targetsGroupGrant(row, parsed);
    if (!successorTarget && !sameAuthoritySlot(parsed, row)) continue;
    const verified = verifyOwnerRow(parsed, rotations, ctx);
    if (!verified.ok || verified.value.key !== currentKey) continue;
    // Any current-key grant or revocation takes precedence over a retired
    // signer, even if its HAM state is smaller. Distinct cancel IDs coexist.
    if (successorTarget || row.kind !== "cancel") return true;
  }
  return false;
}

function ignoredCancellation(row: ParsedAuthority): boolean {
  return row.cancellation && row.row.issuedAt === 0;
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
  if (ignoredCancellation(parsed)) return null;
  const ctx = ownerChainContext(at);
  const verified = verifyOwnerRow(parsed, rotations, ctx);
  if (verified.ok) return verified.value.key === currentKey ? null : parsed;
  if (verified.reason !== "retired-key") return null;
  if (hasCurrentReplacement(snapshot, parsed, rotations, at, currentKey)) return null;
  if (supersededByCurrentKeyWinner(snapshot, parsed, rotations, at, currentKey)) return null;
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

function resignFields(
  row: ParsedAuthority,
  snapshot: ForumAuthoritySnapshot,
  at: number,
  hamState?: number,
): Record<string, unknown> {
  const base = { ...row.row, sig: "pending" };
  if (row.kind === "object") {
    return { ...base, issuedAt: nextObjectIssuedAt(snapshot, row.row.object, at) };
  }
  if (row.kind === "cancel") {
  // Group cancels carry no hamState; only refresh the issue time and signature.
    return { ...base, issuedAt: at };
  }
  const resolvedHam = hamState ?? nextHamState(snapshot, admitId(row));
  return { ...base, hamState: resolvedHam, issuedAt: at };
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
  const chain = resolved.history.rotations;
  const epochs = new Map(chain.map(r => [r.prevKey, r.seq]));
  const candidates: { row: ParsedAuthority; epoch: number; signer: string }[] = [];
  for (const envelope of snapshot.rows) {
    const row = rowNeedsResign(envelope, principal, rotations, at, currentKey, snapshot);
    if (!row) continue;
    const signer = retiredAuthoritySigner(row, chain);
    const epoch = signer && epochs.get(signer);
    if (!signer || !epoch) throw Error("Unverified retired signer");
    candidates.push({ row, epoch, signer });
  }
  // Reproduce graph precedence before assigning new, increasing HAM states.
  candidates.sort((a, b) => {
    if (a.epoch !== b.epoch) return a.epoch - b.epoch;
    if (a.row.kind !== b.row.kind) return a.row.kind.localeCompare(b.row.kind, "en");
    if (forumAuthorityArbitrationWins(a.row, b.row)) return 1;
    if (forumAuthorityArbitrationWins(b.row, a.row)) return -1;
    return 0;
  });
  const seen = new Set<string>();
  const lastHamBySlot = new Map<string, number>();
  const intents: ForumAuthorityResignIntent[] = [];
  for (const { row, signer } of candidates) {
    // A cancellation has no HAM state. Re-signing it in the same epoch as
    // its successor would make it effective again, regardless of ordering.
    if (row.kind === "cancel" && candidates.some(target =>
      targetsGroupGrant(row, target.row) && isSuccessorSigningKey(signer, target.signer, chain)
    )) continue;
    const id = admitId(row);
    const identity = JSON.stringify([row.kind, id, base64url.encode(row.bytes)]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    let hamState: number | undefined;
    if (row.kind !== "object" && row.kind !== "cancel") {
      const previous = lastHamBySlot.get(id);
      if (previous === Number.MAX_SAFE_INTEGER) throw Error("Forum authority hamState exhausted");
      hamState = previous === undefined ? nextHamState(snapshot, id) : previous + 1;
      lastHamBySlot.set(id, hamState);
    }
    const fields = resignFields(row, snapshot, at, hamState);
    const reparsed = parseForumAuthority(row.kind, fields);
    if (!reparsed) throw Error("Invalid forum authority replacement");
    intents.push(Object.freeze({ kind: row.kind, soul: reparsed.soul, fields: Object.freeze(fields) }));
  }
  return Object.freeze(intents);
}

/** True when a `retired-key` diagnostic is still unresolved and should block admission. */
export function forumAuthorityRetiredKeyDiagnosticUnresolved(
  index: number,
  snapshot: ForumAuthoritySnapshot,
  graph: ForumAuthorityGraph,
  at: number,
): boolean {
  const envelope = snapshot.rows[index];
  if (!envelope) return true;
  const parsed = parseForumAuthority(envelope.kind, envelope.record);
  if (!parsed) return true;
  if (ignoredCancellation(parsed)) return false;
  if (parsed.kind === "object") {
    return graph.ownerOf(parsed.row.object, at) !== parsed.row.owner;
  }
  const principal = authorityPrincipal(parsed);
  const currentKey = graph.writerKey(principal, at, at);
  if (!currentKey) return true;
  const account = snapshot.history?.accounts?.find(entry => entry.principal === principal);
  const rotations = account?.rotations ?? [];
  if (hasCurrentReplacement(snapshot, parsed, rotations, at, currentKey)) return false;
  if (supersededByCurrentKeyWinner(snapshot, parsed, rotations, at, currentKey)) return false;
  return true;
}

/** Diagnostics gate for post–re-sign snapshots (allows benign retired-key history). */
export function forumAuthorityResignDiagnosticsBlock(
  diagnostics: readonly { index: number; reason: string }[],
  snapshot: ForumAuthoritySnapshot,
  graph: ForumAuthorityGraph,
  principal: string,
  currentKey: string,
  at: number,
): boolean {
  return diagnostics.some(diagnostic => {
    if (diagnostic.reason !== "retired-key") return true;
    const envelope = snapshot.rows[diagnostic.index];
    if (!envelope) return true;
    const parsed = parseForumAuthority(envelope.kind, envelope.record);
    if (!parsed) return true;
    if (authorityPrincipal(parsed) !== principal || graph.writerKey(principal, at, at) !== currentKey) {
      return true;
    }
    return forumAuthorityRetiredKeyDiagnosticUnresolved(diagnostic.index, snapshot, graph, at);
  });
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
    return JSON.stringify([parsed.kind, parsed.soul, base64url.encode(parsed.bytes)]);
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