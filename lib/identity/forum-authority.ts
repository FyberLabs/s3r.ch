import { parsePrincipalId, type OwnerSignOffEvidence } from "sociacl-ids";
import { verifyOwnerCurrentKeyRowSignOff, verifyOwnerSignOffAt } from "sociacl-ids/owner-chain";
import { forumAcceptancePolicy, ownerAcceptanceEvidence, type ForumAcceptancePolicy } from "./forum-acceptance-receipt";
import type { SeeGraph, CheckResult } from "./check";
import { createForumKeyResolver } from "./forum-history-adapter";
import type { ForumRecoverySnapshot } from "./forum-recovery-history";
import type { ForumKeyResolver } from "./forum-object-verification";
import { recoveryObject, recoveryList, recoveryInteger } from "./forum-recovery-records";
import {
  type ForumOwnerChainFloorStore,
  type OwnerChainFloorChange,
  persistOwnerChainFloor,
  readForumOwnerChainFloor,
} from "./forum-owner-chain-floor";
import { resolveForumOwnerChainFloorStore } from "./forum-owner-chain-floor-resolve";
import {
  advanceOwnerChainFloor,
  ownerChainContext,
  parseOwnerRotate,
  type ForumOwnerChainFloor,
  resolveForumOwnerAccount,
  verifyOwnerObjectRecord,
  verifyOwnerPostGrant,
  verifyOwnerSeeGrant,
  verifyOwnerMembershipAssent,
  verifyOwnerObjectSetRow,
  verifyOwnerGroupCancel,
} from "./forum-owner-chain";
import {
  cancellationHistoryProblem,
  isSuccessorSigningKey,
  retiredCancellationSigner,
  groupCancelAdmitsOverTarget,
  rotationsAtOrBefore,
} from "./forum-grant-cancel-arbitration";

import { recoveryId } from "./forum-recovery-records";
import { parseForumAuthority, objectPrincipal, directGrantSoul, membershipRecordSoul,
  type AuthorityKind, type ParsedAuthority } from "./forum-authority-records";

/** Complete signed ACL evidence, including cancellations, from the trusted
 * source contract in #190. `soul` is the transport-observed grant address, or
 * the canonical target object ID for an ownership record. Never use a row's
 * self-declared soul as its transport address. Legacy snapshots are not input. */
export type ForumAuthoritySnapshot = Readonly<{
  completeThrough: number;
  history: ForumRecoverySnapshot;
  rows: readonly Readonly<{ kind: AuthorityKind; soul: string; record: unknown; acceptance?: unknown }>[];
}>;
export type ForumAuthorityConfig = Readonly<{ acceptance?: ForumAcceptancePolicy }>;
export const FORUM_AUTHORITY_CONFIG: ForumAuthorityConfig = Object.freeze({});
/** Fail closed when graph reads are far past the last successful refresh second. */
export const FORUM_AUTHORITY_MAX_EVAL_AGE_SEC = 86_400;
export type PrincipalContentProof = Readonly<{
  expectedPrincipal: string; purpose: string; payload: Uint8Array; signature: string;
  issuedAt: number; now: number; acceptance?: unknown;
}>;
export type ForumAuthorityGraph = SeeGraph & {
  verifyAsPrincipal?(proof: PrincipalContentProof): string | null;
  /** Key that signed content issued at `issuedAt`, whether or not it remains current. */
  signingKeyAt(principal: string, issuedAt: number, now: number): string | null;
  groupMembership(object: string, accessor: string, now: number): Readonly<{ set: string; predicate: string; soul: string; setOwner: string }> | null;
  writerKey(principal: string, issuedAt: number, now: number): string | null;
  principalForKey(key: string, now: number): string | null;
  ownedObjects(owner: string, now: number): readonly string[];
  signerRotations(principal: string, now: number): readonly unknown[] | null;
  checkDirectSee(object: string, accessor: string, now: number): CheckResult;
  checkForumSee(object: string, accessor: string, now: number): CheckResult;
  checkPost(object: string, accessor: string, now: number): CheckResult;
};
type Diagnostic = Readonly<{ index: number; reason: string }>;
const denied = (reason = "missing-authority"): CheckResult => ({ allowed: false, reason });
/** Deterministic signed HAM merge: higher state, cancellation, smaller bytes. */
function wins(next: ParsedAuthority, prev: ParsedAuthority | undefined): boolean {
  if (!prev) return true;
  if (!("hamState" in next.row) || !("hamState" in prev.row)) return next.row.issuedAt > prev.row.issuedAt;
  if (next.row.hamState !== prev.row.hamState) return next.row.hamState > prev.row.hamState;
  if (next.row.stated !== prev.row.stated) return next.row.stated === 0;
  for (let i = 0; i < Math.min(next.bytes.length, prev.bytes.length); i++) if (next.bytes[i] !== prev.bytes[i]) return next.bytes[i] < prev.bytes[i];
  return next.bytes.length < prev.bytes.length;
}

/** A separate read-only authority graph: no putObject/stateSeeGrant or legacy
 * restore API. Refresh clears old authority before awaiting proofs. Every read
 * checks the exact evaluation second; expiry, missing refresh and superseded
 * in-flight refreshes deny. Consumers must refresh from complete source data.
 */
export type ForumAuthorityHandle = ReturnType<typeof createForumAuthority>;

export function createForumAuthority(
  config: ForumAuthorityConfig = FORUM_AUTHORITY_CONFIG,
  clock: () => number = () => Math.floor(Date.now() / 1000),
  floorStore?: ForumOwnerChainFloorStore,
) {
  const accepted = config.acceptance === undefined ? undefined : forumAcceptancePolicy(config.acceptance);
  if (config.acceptance !== undefined && !accepted) throw Error("Invalid forum acceptance observer policy");
  const floor = resolveForumOwnerChainFloorStore(floorStore);
  let generation = 0;
  let state: {
    at: number;
    owners: Map<string, string>;
    rows: Map<string, ParsedAuthority>;
    cancels: Map<string, Set<string>>;
    unavailableCancellationScopes: ReadonlySet<string>;
    resolver: ForumKeyResolver;
    principalsByKey: ReadonlyMap<string, string | null>;
    accountRotations: ReadonlyMap<string, readonly unknown[]>;
    floors: ReadonlyMap<string, ForumOwnerChainFloor | null>;
  } | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const fn of listeners) fn(); };
  const current = (now: number) =>
    recoveryInteger(now) && state && now >= state.at && now <= state.at + FORUM_AUTHORITY_MAX_EVAL_AGE_SEC
      ? state
      : null;
  const ownerOf = (object: string, now: number) => current(now)?.owners.get(object);
  function direct(kind: "see" | "post", object: string, accessor: string, now: number): CheckResult {
    const s = current(now), owner = s?.owners.get(object);
    if (!s) return denied();
    if (!owner || !objectPrincipal(object)) return denied("missing-object");
    if (accessor === owner) return { allowed: true, reason: "owner" };
    const soul = directGrantSoul(kind, owner, object, accessor);
    const p = soul ? s.rows.get(soul) : undefined;
    if (!p || (p.kind !== "see" && p.kind !== "post") || p.row.owner !== owner || p.row.accessor !== accessor || p.row.object !== object ||
      p.row.stated !== 1) return denied(p ? "denied" : "missing-grant");
    if (now < p.row.from) return denied("future-from");
    if (now >= p.row.until) return denied("expired");
    return { allowed: true, reason: kind + "-grant" };
  }
  function effectiveGroup(object: string, accessor: string, now: number) {
    const read = direct("see", object, accessor, now);
    const fail = (reason = "missing-authority") => ({ reason, membership: null });
    const s = current(now), owner = s?.owners.get(object); if (!s || !owner) return fail(read.reason);
    const edge = s.rows.get("object-set:" + object);
    if (!edge || edge.kind !== "object-set" || edge.row.owner !== owner) return fail(read.reason);
    if (edge.row.stated !== 1) return fail("denied");
    const covers = (p: ParsedAuthority) => "cancels" in p.row && !s.unavailableCancellationScopes.has(p.soul) &&
      [...(s.cancels.get(p.soul) ?? [])].every(id => (p.row as { cancels: readonly string[] }).cancels.includes(id));
    if (!covers(edge)) return fail("denied");
    const setOwner = objectPrincipal(edge.row.set); if (!setOwner) return fail();
    const soul = membershipRecordSoul({ setOwner, set: edge.row.set, predicate: edge.row.predicate, member: accessor });
    const member = s.rows.get(soul + ":member"), set = s.rows.get(soul + ":set");
    if (!member || !set || member.kind !== "membership" || set.kind !== "membership" || member.row.member !== accessor || set.row.setOwner !== setOwner ||
      member.row.stated !== 1 || set.row.stated !== 1 || !covers(member) || !covers(set)) return fail(!member || !set ? "missing-grant" : "denied");
    return { reason: edge.row.predicate, membership: { set: edge.row.set, predicate: edge.row.predicate, soul, setOwner } };
  }
  const graph: ForumAuthorityGraph = Object.freeze({
    hasObject: (object: string, now: number) => !!ownerOf(object, now), ownerOf,
    ownedObjects: (owner: string, now: number) => [...(current(now)?.owners ?? [])].flatMap(([id, who]) => who === owner ? [id] : []),
    writerKey(principal: string, issuedAt: number, now: number) {
      if (!recoveryInteger(issuedAt) || issuedAt > now) return null;
      const key = current(now)?.resolver(principal, issuedAt, now);
      return key && key.keyAtIssuedAt === key.currentKey ? key.currentKey : null;
    },
    signingKeyAt(principal: string, issuedAt: number, now: number) {
      if (!recoveryInteger(issuedAt) || issuedAt > now) return null;
      return current(now)?.resolver(principal, issuedAt, now)?.keyAtIssuedAt ?? null;
    },
    verifyAsPrincipal(proof: PrincipalContentProof) {
      const { expectedPrincipal, purpose, payload, signature, issuedAt, now } = proof;
      const s = current(now);
      const principal = parsePrincipalId(expectedPrincipal);
      const rotations = s?.accountRotations.get(expectedPrincipal);
      if (!s || s.at !== now || !principal.ok || !rotations || !recoveryInteger(issuedAt) || issuedAt > now) return null;
      const ctx = ownerChainContext(now, s.floors.get(expectedPrincipal));
      const key = s.resolver(expectedPrincipal, issuedAt, now);
      if (proof.acceptance === undefined && key && key.keyAtIssuedAt === key.currentKey) {
        const verified = verifyOwnerCurrentKeyRowSignOff(principal.value, rotations, ctx, purpose, payload, signature);
        if (verified.ok) return verified.value.key;
      }
      const receipt = accepted && ownerAcceptanceEvidence(accepted, proof.acceptance);
      const acceptedAt = receipt && recoveryObject(receipt.receipt)?.acceptedAt;
      if (!receipt || !recoveryInteger(acceptedAt) || acceptedAt < issuedAt) return null;
      const verified = verifyOwnerSignOffAt(principal.value, rotations, ctx, purpose, payload, signature, receipt);
      return verified.ok ? verified.value.key : null;
    },
    principalForKey(key: string, now: number) {
      const s = current(now);
      return s?.at === now ? s.principalsByKey.get(key) ?? null : null;
    },
    signerRotations(principal: string, now: number) {
      const s = current(now);
      return s?.accountRotations.get(principal) ?? null;
    },
    // Legacy Check gets only verified DIRECT grants. Group access must never
    // accidentally confer direct child-write authority.
    seeGrants(object: string, now: number) {
      const s = current(now), owner = s?.owners.get(object);
      if (!s || !owner) return [];
      return [...s.rows.values()].flatMap(p => p.kind === "see" && p.row.object === object && p.row.owner === owner && p.row.stated === 1
        ? [Object.freeze({ claimId: object, accessor: p.row.accessor, from: p.row.from, until: p.row.until })] : []);
    },
    checkDirectSee: (object: string, accessor: string, now: number) => direct("see", object, accessor, now),
    checkPost: (object: string, accessor: string, now: number) => direct("post", object, accessor, now),
    checkForumSee(object: string, accessor: string, now: number): CheckResult {
      const read = direct("see", object, accessor, now); if (read.allowed) return read;
      const group = effectiveGroup(object, accessor, now);
      return { allowed: !!group.membership, reason: group.reason };
    },
    groupMembership: (object, accessor, now) => effectiveGroup(object, accessor, now).membership,
  });
  return Object.freeze({ graph,
    evaluationEpoch: () => state?.at ?? null,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    invalidate() { generation++; state = null; notify(); },
    async refresh(input: ForumAuthoritySnapshot, at: number) {
      const token = ++generation; state = null; notify();
      const snapshot = recoveryObject(input), rows = snapshot && recoveryList(snapshot.rows);
      await Promise.resolve();
      const diagnostics: Diagnostic[] = [];
      const fail = (reason: string) => Object.freeze({ ok: false as const, reason, diagnostics: Object.freeze(diagnostics) });
      try {
        if (!snapshot || !rows || !recoveryInteger(at) || at !== clock() || !recoveryInteger(snapshot.completeThrough) || snapshot.completeThrough < at) return fail("incomplete-authority");
        const parsed = rows.map((raw, index) => {
          const e = recoveryObject(raw);
          const p = e && parseForumAuthority(e.kind as AuthorityKind, e.record);
          if (!p || e!.soul !== p.soul) {
            if (!(accepted && (p?.cancellation || e?.kind === "cancel"))) diagnostics.push({ index, reason: "bad-record-or-soul" });
            return null;
          }
          if (p.row.issuedAt > at) {
            if (!(accepted && p.cancellation)) diagnostics.push({ index, reason: "future-record" });
            return null;
          }
          return { p, index, acceptance: e!.acceptance };
        });
        const signers = [...new Set(parsed.flatMap(entry => entry && !(accepted && entry.p.cancellation) ? [entry.p.signer] : []))];
        if (signers.length > 32) return fail("capacity");
        // Start all resolvers synchronously: each snapshots history and config
        // before its first await, so later caller mutation cannot change one.
        // Roster/chat principals may have authenticated history before they
        // own a child or appear in a grant. Resolve the bounded source accounts
        // too; absent/invalid histories still have no genesis fallback.
        const history = recoveryObject(snapshot.history), accounts = history && recoveryList(history.accounts);
        const principals = [...new Set([...signers, ...parsed.flatMap(e => e && !(accepted && e.p.cancellation) &&
          (e.p.kind === "see" || e.p.kind === "post") ? [e.p.row.accessor] : []), ...(accounts ?? []).flatMap(a => {
            const account = recoveryObject(a);
            return account && typeof account.principal === "string" ? [account.principal] : [];
          })])];
        if (principals.length > 128) return fail("capacity");
        const accountRotations = new Map<string, unknown[]>();
        for (const raw of accounts ?? []) {
          const account = recoveryObject(raw);
          if (!account || typeof account.principal !== "string") return fail("bad-input");
          if (account.rotations === null) return fail("bad-input");
          const rotations = recoveryList(account.rotations);
          if (rotations === null) return fail("bad-input");
          accountRotations.set(account.principal, rotations);
        }
        const floorByOwner = new Map<string, ForumOwnerChainFloor | null>();
        if (floor.readFreshBatch && principals.length) {
          const floors = await floor.readFreshBatch(principals);
          principals.forEach((principal, index) => floorByOwner.set(principal, floors[index]));
        } else {
          for (const principal of principals) {
            floorByOwner.set(principal, await readForumOwnerChainFloor(floor, principal));
          }
        }
        const ownerFloorAt = (owner: string) => floorByOwner.get(owner) ?? null;
        for (const signer of signers) {
          if (!accountRotations.has(signer)) return fail("missing-history");
        }
        const ownerAccounts = new Map(principals.map(owner => [
          owner,
          accountRotations.has(owner)
            ? resolveForumOwnerAccount(owner, accountRotations.get(owner) ?? [], at, ownerFloorAt(owner))
            : Object.freeze({ ok: false as const, reason: "missing-account" }),
        ]));
        if (signers.some(p => !ownerAccounts.get(p)?.ok)) return fail("missing-history");
        const verifiedRotations = (signer: string) => {
          const account = ownerAccounts.get(signer);
          return account?.ok ? account.history.rotations : [];
        };
        type AdmittedRow = ParsedAuthority & { verifiedKey: string };
        const owners = new Map<string, string>(), admitted = new Map<string, AdmittedRow>(), cancels = new Map<string, Set<string>>();
        const pendingGroupCancels: Extract<AdmittedRow, { kind: "cancel" }>[] = [];
        const unavailableCancellationScopes = new Set<string>();
        const resolver = createForumKeyResolver((owner, now) => {
          const result = ownerAccounts.get(owner);
          return result?.ok && recoveryInteger(now) && now <= at ? result.history : null;
        });
        const ctxFor = (owner: string) => ownerChainContext(at, ownerFloorAt(owner));
        const activeRows: AdmittedRow[] = [];
        const revokeRows: AdmittedRow[] = [];
        const unresolvedCancellations: AdmittedRow[] = [];
        const admitId = (row: ParsedAuthority) =>
          row.kind === "object-set" ? "object-set:" + row.row.object
          : row.kind === "membership" ? row.soul + ":" + row.row.role
          : row.soul;
        const winsWithKeyOrder = (next: AdmittedRow, prev: AdmittedRow | undefined): boolean => {
          // An acceptance receipt proves the signer. It never changes the key epoch.
          if (prev && prev.signer === next.signer && prev.verifiedKey !== next.verifiedKey) {
            const rotations = verifiedRotations(next.signer);
            if (isSuccessorSigningKey(next.verifiedKey, prev.verifiedKey, rotations)) return false;
            if (isSuccessorSigningKey(prev.verifiedKey, next.verifiedKey, rotations)) return true;
          }
          return wins(next, prev);
        };
        const pushAdmitted = (row: AdmittedRow) => {
          const id = admitId(row);
          if (winsWithKeyOrder(row, admitted.get(id))) admitted.set(id, row);
        };
        for (const entry of parsed) {
          if (!entry) continue;
          const { p, index } = entry, r = p.row;
          if (accepted && p.cancellation && !ownerAccounts.get(p.signer)?.ok) continue;
          const rotations = accountRotations.get(p.signer) ?? [];
          const ownerFloor = ownerFloorAt(p.signer);
          if (rotations.length === 0 && ownerFloor && (ownerFloor.minSeq > 0 || ownerFloor.headSeq > 0)) {
            diagnostics.push({ index, reason: "bad-proof" });
            continue;
          }
          const ctx = ctxFor(p.signer);
          const verify = (evidence?: OwnerSignOffEvidence, history: readonly unknown[] = rotations, context = ctx) => {
            switch (p.kind) {
              case "object": return verifyOwnerObjectRecord(r, history, context, undefined, evidence);
              case "see": return verifyOwnerSeeGrant(r, history, context, undefined, evidence);
              case "post": return verifyOwnerPostGrant(r, history, context, undefined, evidence);
              case "membership": return verifyOwnerMembershipAssent(r, history, context, undefined, evidence);
              case "object-set": return verifyOwnerObjectSetRow(r, history, context, undefined, evidence);
              case "cancel": return verifyOwnerGroupCancel(r, history, context, undefined, evidence);
            }
          };
          let verified = verify();
          if (!verified.ok && accepted) {
            const evidence = ownerAcceptanceEvidence(accepted, entry.acceptance);
            if (evidence) {
              const historical = verify(evidence);
              if (historical.ok) verified = historical;
            }
          }
          if (!verified.ok && verified.reason === "retired-key" && p.cancellation && r.issuedAt !== 0) {
            if (accepted) {
              // Use the chain to identify the signer. The row's issue time
              // alone does not establish the signing key or acceptance time.
              const key = retiredCancellationSigner(p, verifiedRotations(p.signer));
              if (key) unresolvedCancellations.push({ ...p, verifiedKey: key });
            } else {
              const history = rotationsAtOrBefore(rotations, r.issuedAt);
              verified = verify(undefined, history, ownerChainContext(r.issuedAt));
            }
          }
          if (!verified.ok) {
            if (!(accepted && p.cancellation)) {
              diagnostics.push({ index, reason: verified.reason === "retired-key" ? "retired-key" : "bad-proof" });
            }
            continue;
          }
          if (p.cancellation && r.issuedAt === 0) continue;
          if (p.kind === "cancel") {
            pendingGroupCancels.push({ ...p, verifiedKey: verified.value.key });
            continue;
          }
          const adorned: AdmittedRow = { ...p, verifiedKey: verified.value.key };
          if (adorned.cancellation) revokeRows.push(adorned);
          else activeRows.push(adorned);
        }
        for (const adorned of activeRows) pushAdmitted(adorned);
        for (const adorned of revokeRows) {
          const id = admitId(adorned);
          const prev = admitted.get(id);
          if (!prev || prev.cancellation) continue;
          pushAdmitted(adorned);
        }
        const historyByScope = new Map<string, Map<string, Set<string>>>();
        for (const { soul, row } of pendingGroupCancels) {
          const history = historyByScope.get(soul) ?? new Map<string, Set<string>>();
          const dependencies = history.get(row.cancelId) ?? new Set<string>();
          for (const id of row.prior) dependencies.add(id);
          history.set(row.cancelId, dependencies);
          historyByScope.set(soul, history);
        }
        const groupCancellationTarget = (entry: Extract<AdmittedRow, { kind: "cancel" }>) => {
          const { row: cancel, soul } = entry;
          const role = cancel.signer === cancel.member ? "member" : "set";
          const target = cancel.kind === "membership" ? admitted.get(soul + ":" + role) : admitted.get("object-set:" + cancel.object);
          return target?.soul === soul ? target : undefined;
        };
        for (const cancelRow of pendingGroupCancels) {
          const target = groupCancellationTarget(cancelRow);
          const rotations = verifiedRotations(cancelRow.signer);
          if (!groupCancelAdmitsOverTarget(cancelRow, target, rotations)) continue;
          const held = cancels.get(cancelRow.soul) ?? new Set<string>();
          held.add(cancelRow.row.cancelId);
          cancels.set(cancelRow.soul, held);
        }
        // A proven cancellation with incomplete predecessors can only hold its own group scope.
        for (const [scope, history] of historyByScope) {
          const problem = cancellationHistoryProblem(history);
          if (!problem) continue;
          if (!accepted) return fail(problem);
          if (cancels.has(scope)) unavailableCancellationScopes.add(scope);
        }
        for (const cancel of unresolvedCancellations) {
          if (cancel.kind === "cancel") {
            const target = groupCancellationTarget(cancel);
            if (target && groupCancelAdmitsOverTarget(cancel, target, verifiedRotations(cancel.signer))) {
              unavailableCancellationScopes.add(cancel.soul);
            }
            continue;
          }
          const id = admitId(cancel);
          const target = admitted.get(id);
          if (target?.soul === cancel.soul && !target.cancellation && winsWithKeyOrder(cancel, target)) {
            admitted.delete(id);
          }
        }
        for (const p of admitted.values()) if (p.kind === "object") owners.set(p.row.object, p.row.owner);
        const principalsByKey = new Map<string, string | null>();
        const floorChanges: OwnerChainFloorChange[] = [];
        for (const [principal, account] of ownerAccounts) {
          if (!account.ok) continue;
          const rotations = accountRotations.get(principal) ?? [];
          if (floor.advanceBatch) {
            const id = parsePrincipalId(principal);
            if (!id.ok) return fail("missing-history");
            const expectedPrev = ownerFloorAt(principal);
            const next = advanceOwnerChainFloor(expectedPrev, id.value, rotations, ownerChainContext(at, expectedPrev));
            if (!next.ok) return fail("missing-history");
            floorChanges.push({ principal, expectedPrev, next: next.value ?? expectedPrev });
          } else if (!(await persistOwnerChainFloor(floor, principal, rotations, at))) {
            return fail("missing-history");
          }
          if (generation !== token || at !== clock()) return fail("superseded");
          const key = account.currentKey;
          principalsByKey.set(key, principalsByKey.has(key) ? null : principal);
        }
        if (floor.advanceBatch && floorChanges.length && !(await floor.advanceBatch(floorChanges))) {
          return fail("missing-history");
        }
        if (generation !== token || at !== clock()) return fail("superseded");
        state = {
          at, owners, rows: admitted, cancels, unavailableCancellationScopes, resolver, principalsByKey,
          accountRotations: new Map(accountRotations), floors: floorByOwner,
        }; notify();
        return Object.freeze({ ok: true as const, diagnostics: Object.freeze(diagnostics) });
      } catch { return fail("bad-input"); }
    },
  });
}
