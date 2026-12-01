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
  persistOwnerChainFloor,
  readForumOwnerChainFloor,
} from "./forum-owner-chain-floor";
import { resolveForumOwnerChainFloorStore } from "./forum-owner-chain-floor-resolve";
import {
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
  cancellationAdmitsOverGrant,
  grantAdmitsOverCancellation,
  groupCancelAdmitsOverTarget,
  rotationsAtOrBefore,
  signingKeyAtIssue,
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
type PrincipalContentProof = Readonly<{
  expectedPrincipal: string; purpose: string; payload: Uint8Array; signature: string;
  issuedAt: number; now: number; acceptance?: unknown;
}>;
export type ForumAuthorityGraph = SeeGraph & {
  verifyAsPrincipal?(proof: PrincipalContentProof): string | null;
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
    const covers = (p: ParsedAuthority) => "cancels" in p.row && [...(s.cancels.get(p.soul) ?? [])].every(id => (p.row as { cancels: readonly string[] }).cancels.includes(id));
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
          if (!p || e!.soul !== p.soul) { diagnostics.push({ index, reason: "bad-record-or-soul" }); return null; }
          if (p.row.issuedAt > at) { diagnostics.push({ index, reason: "future-record" }); return null; }
          return { p, index, acceptance: e!.acceptance };
        });
        const signers = [...new Set(parsed.flatMap(r => r ? [r.p.signer] : []))];
        if (signers.length > 32) return fail("capacity");
        // Start all resolvers synchronously: each snapshots history and config
        // before its first await, so later caller mutation cannot change one.
        // Roster/chat principals may have authenticated history before they
        // own a child or appear in a grant. Resolve the bounded source accounts
        // too; absent/invalid histories still have no genesis fallback.
        const history = recoveryObject(snapshot.history), accounts = history && recoveryList(history.accounts);
        const principals = [...new Set([...signers, ...parsed.flatMap(e => e && (e.p.kind === "see" || e.p.kind === "post")
          ? [e.p.row.accessor] : []), ...(accounts ?? []).flatMap(a => {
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
        for (const principal of principals) {
          floorByOwner.set(principal, await readForumOwnerChainFloor(floor, principal));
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
        type AdmittedRow = ParsedAuthority & { signingKeyAtIssue: string | null; admittedViaAcceptance?: boolean };
        const owners = new Map<string, string>(), admitted = new Map<string, AdmittedRow>(), cancels = new Map<string, Set<string>>();
        const pendingGroupCancels: Extract<AdmittedRow, { kind: "cancel" }>[] = [];
        const unprovedCancels = new Set<string>();
        const resolver = createForumKeyResolver((owner, now) => {
          const result = ownerAccounts.get(owner);
          return result?.ok && recoveryInteger(now) && now <= at ? result.history : null;
        });
        const ctxFor = (owner: string) => ownerChainContext(at, ownerFloorAt(owner));
        const activeRows: AdmittedRow[] = [];
        const revokeRows: AdmittedRow[] = [];
        const admitId = (row: ParsedAuthority) =>
          row.kind === "object-set" ? "object-set:" + row.row.object
          : row.kind === "membership" ? row.soul + ":" + row.row.role
          : row.soul;
        const pushAdmitted = (adorned: AdmittedRow) => {
          const id = admitId(adorned);
          const prev = admitted.get(id);
          if (prev) {
            if (adorned.cancellation && !prev.cancellation) {
              const signerRotations = accountRotations.get(adorned.signer) ?? [];
              if (!cancellationAdmitsOverGrant(adorned, prev, signerRotations, at)) {
                const receiptPair = accepted && adorned.admittedViaAcceptance && prev.admittedViaAcceptance;
                if (!(receiptPair && wins(adorned, prev))) return;
              }
            } else if (!adorned.cancellation && prev.cancellation) {
              const signerRotations = accountRotations.get(adorned.signer) ?? [];
              if (grantAdmitsOverCancellation(adorned, prev, signerRotations, at)) {
                admitted.set(id, adorned);
                return;
              }
              if (!cancellationAdmitsOverGrant(prev, adorned, signerRotations, at)) {
                admitted.set(id, adorned);
                return;
              }
              return;
            } else if (adorned.cancellation && prev.cancellation) {
              const signerRotations = accountRotations.get(adorned.signer) ?? [];
              if (cancellationAdmitsOverGrant(adorned, prev, signerRotations, at)) {
                admitted.set(id, adorned);
                return;
              }
              if (cancellationAdmitsOverGrant(prev, adorned, signerRotations, at)) return;
              if (wins(adorned, prev)) admitted.set(id, adorned);
              return;
            }
          }
          if (wins(adorned, prev)) admitted.set(id, adorned);
        };
        for (const entry of parsed) {
          if (!entry) continue;
          const { p, index } = entry, r = p.row;
          const rotations = accountRotations.get(p.signer) ?? [];
          const ownerFloor = ownerFloorAt(p.signer);
          if (rotations.length === 0 && ownerFloor && (ownerFloor.minSeq > 0 || ownerFloor.headSeq > 0)) {
            diagnostics.push({ index, reason: "bad-proof" });
            continue;
          }
          const ctx = ctxFor(p.signer);
          const verify = (evidence?: OwnerSignOffEvidence) => {
            switch (p.kind) {
              case "object": return verifyOwnerObjectRecord(r, rotations, ctx, undefined, evidence);
              case "see": return verifyOwnerSeeGrant(r, rotations, ctx, undefined, evidence);
              case "post": return verifyOwnerPostGrant(r, rotations, ctx, undefined, evidence);
              case "membership": return verifyOwnerMembershipAssent(r, rotations, ctx, undefined, evidence);
              case "object-set": return verifyOwnerObjectSetRow(r, rotations, ctx, undefined, evidence);
              case "cancel": return verifyOwnerGroupCancel(r, rotations, ctx, undefined, evidence);
            }
          };
          let verified = verify();
          let admittedViaAcceptance = false;
          if (!verified?.ok) {
            const retired = verified && "reason" in verified && verified.reason === "retired-key";
            if (!verified?.ok && accepted) {
              const evidence = ownerAcceptanceEvidence(accepted, entry.acceptance);
              if (evidence) {
                const historical = verify(evidence);
                if (historical.ok) {
                  verified = historical;
                  admittedViaAcceptance = true;
                }
              }
              if (!verified.ok && p.cancellation) unprovedCancels.add(p.soul);
            }
            if (!verified?.ok && retired && p.cancellation) {
              const issuedCtx = ownerChainContext(r.issuedAt, null);
              const historical = rotationsAtOrBefore(rotations, r.issuedAt);
              const atIssued = p.kind === "object" ? verifyOwnerObjectRecord(r, historical, issuedCtx)
                : p.kind === "see" ? verifyOwnerSeeGrant(r, historical, issuedCtx)
                : p.kind === "post" ? verifyOwnerPostGrant(r, historical, issuedCtx)
                : p.kind === "membership" ? verifyOwnerMembershipAssent(r, historical, issuedCtx)
                : p.kind === "object-set" ? verifyOwnerObjectSetRow(r, historical, issuedCtx)
                : p.kind === "cancel" ? verifyOwnerGroupCancel(r, historical, issuedCtx)
                : null;
              if (atIssued?.ok) verified = atIssued;
              else if (atIssued && !atIssued.ok) verified = atIssued;
            }
            if (!verified?.ok) {
              const reason =
                verified && "reason" in verified && verified.reason === "retired-key"
                  ? "retired-key"
                  : "bad-proof";
              diagnostics.push({ index, reason });
              continue;
            }
          }
          if (p.kind === "cancel") {
            pendingGroupCancels.push({ ...p, signingKeyAtIssue: signingKeyAtIssue(p.signer, r.issuedAt, accountRotations.get(p.signer) ?? []) });
            continue;
          }
          const signerRotations = accountRotations.get(p.signer) ?? [];
          const adorned: AdmittedRow = {
            ...p,
            signingKeyAtIssue: signingKeyAtIssue(p.signer, r.issuedAt, signerRotations),
            ...(admittedViaAcceptance ? { admittedViaAcceptance: true as const } : {}),
          };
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
        for (const cancelRow of pendingGroupCancels) {
          const cancel = cancelRow.row;
          const role = cancel.signer === cancel.member ? "member" : "set";
          const candidate = cancel.kind === "membership"
            ? admitted.get(cancelRow.soul + ":" + role)
            : admitted.get("object-set:" + cancel.object);
          const target = candidate?.soul === cancelRow.soul ? candidate : undefined;
          const rotations = accountRotations.get(cancelRow.signer) ?? [];
          if (!groupCancelAdmitsOverTarget(cancelRow, target, rotations, at)) continue;
          const held = cancels.get(cancelRow.soul) ?? new Set<string>();
          held.add(cancelRow.row.cancelId);
          cancels.set(cancelRow.soul, held);
        }
        if ([...admitted.values()].some(row => !row.cancellation && unprovedCancels.has(row.soul))) {
          return fail("missing-cancellation-receipt");
        }
        // A complete source cannot omit cancellation predecessors. Verify the
        // dependency DAG independent of arrival order, rather than treating a
        // missing predecessor as permission to forget its cancellation.
        const priorById = new Map<string, Set<string>>();
        for (const p of pendingGroupCancels) {
          const key = p.soul + ":" + p.row.cancelId, prior = priorById.get(key) ?? new Set<string>();
          for (const id of p.row.prior) prior.add(p.soul + ":" + id);
          priorById.set(key, prior);
        }
        for (const dependencies of priorById.values()) {
          if ([...dependencies].some(id => !priorById.has(id))) return fail("missing-cancellation-history");
        }
        const visiting = new Set<string>(), visited = new Set<string>();
        const visit = (id: string): boolean => {
          if (visited.has(id)) return true;
          if (visiting.has(id)) return false;
          visiting.add(id);
          for (const prior of priorById.get(id) ?? []) if (!visit(prior)) return false;
          visiting.delete(id); visited.add(id); return true;
        };
        for (const id of priorById.keys()) if (!visit(id)) return fail("cyclic-cancellation-history");
        for (const p of admitted.values()) if (p.kind === "object") owners.set(p.row.object, p.row.owner);
        const principalsByKey = new Map<string, string | null>();
        for (const [principal, account] of ownerAccounts) {
          if (!account.ok) continue;
          const rotations = accountRotations.get(principal) ?? [];
          if (!(await persistOwnerChainFloor(floor, principal, rotations, at))) return fail("missing-history");
          if (generation !== token || at !== clock()) return fail("superseded");
          const key = account.currentKey;
          principalsByKey.set(key, principalsByKey.has(key) ? null : principal);
        }
        if (generation !== token || at !== clock()) return fail("superseded");
        state = {
          at, owners, rows: admitted, cancels, resolver, principalsByKey,
          accountRotations: new Map(accountRotations), floors: floorByOwner,
        }; notify();
        return Object.freeze({ ok: true as const, diagnostics: Object.freeze(diagnostics) });
      } catch { return fail("bad-input"); }
    },
  });
}
