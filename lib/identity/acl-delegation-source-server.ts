import { historyState, linkId, parseAgentDelegation, parseAgentRevocation, parsePrincipalId,
  resolveCurrentKey, type PrincipalId, type ResolutionContext,
  type Result, type Rotate, type UnsignedRecord } from "sociacl-ids";
import { resolveOwnerChain } from "sociacl-ids/owner-chain";
import { createAclGraphSource, type AclStatementConfig } from "../acl-graph-source-server";
import type { ForumRecoverySnapshot } from "./forum-recovery-history";
import type { AgentDelegationSource } from "./sea-session";
import { sameEmbeddedPrincipal } from "./forum-check";
import { squadAgentNoncePrefix } from "../squad-agent-scope";

export type DelegationTrust = Pick<ResolutionContext, "jwks" | "policy" | "pinnedIss">;
const take = <T>(result: Result<T>): T => { if (!result.ok) throw Error("Invalid delegation history"); return result.value; };
const ownerChainAccount = (rotations: readonly unknown[]) =>
  rotations.some(row => record(row).kind === "owner-rotate");
function resolveAuthenticatedOwner(
  principal: PrincipalId,
  rotations: readonly unknown[],
  ctx: ResolutionContext,
  at: number,
  trust: DelegationTrust,
) {
  if (ownerChainAccount(rotations) || trust.jwks.keys.length === 0) {
    const chain = resolveOwnerChain(principal, rotations, {
      now: at,
      policy: { clockSkewSeconds: trust.policy.clockSkewSeconds ?? 0 },
    });
    if (!chain.ok || chain.diagnostics.length || chain.value.rotations.length !== rotations.length) {
      throw Error("Invalid owner history");
    }
    return { rotations: chain.value.rotations as unknown as readonly Rotate[], bindingEpub: null };
  }
  const resolved = resolveCurrentKey(principal, rotations, ctx);
  if (!resolved.ok || resolved.diagnostics.length || resolved.value.rotations.length !== rotations.length) {
    throw Error("Invalid owner history");
  }
  return { rotations: resolved.value.rotations, bindingEpub: resolved.value.bindingEpub ?? null };
}
const record = (input: unknown): Record<string, unknown> => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Invalid history record");
  return input as Record<string, unknown>;
};

/** Configuration supplies trust; the service supplies complete history. A service
 * snapshot cannot install witness keys or turn an omitted account into genesis. */
export function authenticatedHistoryContexts(snapshot: ForumRecoverySnapshot, trust: DelegationTrust, at: number, budget: (cost?: number) => void = () => {}) {
  if (snapshot.completeThrough !== at || !Array.isArray(snapshot.accounts) || !snapshot.accounts.length ||
      snapshot.accounts.length > 64 || !Array.isArray(snapshot.links) || snapshot.links.length > 4096) throw Error("Invalid history");
  const accounts = new Map<PrincipalId, ForumRecoverySnapshot["accounts"][number]>(snapshot.accounts.map(account => {
    budget();
    const principal = take(parsePrincipalId(account.principal));
    if (!Array.isArray(account.rotations) || !Array.isArray(account.revocations) || !Array.isArray(account.genesisEpubBindings) ||
        account.rotations.length > 1024 || account.revocations.length > 1024 || account.genesisEpubBindings.length > 1)
      throw Error("Invalid account");
    budget(account.rotations.length + account.revocations.length + 1);
    for (const row of [...account.rotations, ...account.revocations, ...account.genesisEpubBindings]) {
      const value = record(row);
      if (value.principal !== principal || !Number.isSafeInteger(value.issuedAt) || (value.issuedAt as number) > at) throw Error("Invalid account history");
    }
    return [principal, account] as const;
  }));
  if (accounts.size !== snapshot.accounts.length) throw Error("Duplicate account");
  const links = snapshot.links.map(raw => {
    budget();
    const row = record(raw);
    if (!["wallet", "oidc"].includes(String(row.kind)) || !accounts.has(take(parsePrincipalId(row.principal))) ||
        !Number.isSafeInteger(row.issuedAt) || (row.issuedAt as number) > at) throw Error("Invalid link");
    return { id: take(linkId(row as UnsignedRecord)), row };
  });
  if (new Set(links.map(link => link.id)).size !== links.length) throw Error("Duplicate link");
  const visiting = new Set<string>(), verified = new Map<string, readonly Rotate[]>();
  const contextFor = (principal: PrincipalId, now: number): ResolutionContext => {
    budget(links.length + 1);
    const account = accounts.get(principal);
    if (!account) throw Error("Missing account");
    // TODO(SociACL#237 https://github.com/FyberLabs/SociACL/issues/237): drop empty-JWKS owner-chain cast once SociACL ships genesis-free agent resolution.
    const own = links.filter(link => link.row.principal === principal);
    const wallets = new Set(own.filter(link => link.row.kind === "wallet").map(link => link.row.address));
    const selected = links.filter(link => link.row.principal === principal || (link.row.kind === "wallet" && wallets.has(link.row.address)));
    const ids = new Set(selected.map(link => link.id));
    return { ...trust, now, links: new Map(selected.map(link => [link.id, link.row])),
      genesisEpubBindings: account.genesisEpubBindings,
      revocations: [...accounts.values()].flatMap(other => other.revocations.filter(raw =>
        other.principal === principal || ids.has(String(record(raw).linkId)))),
      history: (owner, issuedAt, until) => {
        budget();
        const peer = accounts.get(owner), key = JSON.stringify([owner, until]);
        if (!peer || until > at || visiting.has(key)) return { ok: false, reason: "missing-history" };
        if (!verified.has(key)) {
          const prior = peer.rotations.filter(row => (record(row).issuedAt as number) <= until);
          visiting.add(key);
          try {
            budget(prior.length + 1);
            const result = resolveAuthenticatedOwner(owner, prior, contextFor(owner, until), until, trust);
            budget();
            if (result.rotations.length !== prior.length) return { ok: false, reason: "missing-history" };
            if (trust.jwks.keys.length > 0 && peer.genesisEpubBindings.length > 0 && !result.bindingEpub) {
              return { ok: false, reason: "missing-history" };
            }
            verified.set(key, result.rotations);
          } finally { visiting.delete(key); }
        }
        return { ok: true, value: historyState(owner, verified.get(key)!, issuedAt, until) };
      } };
  };
  return { accounts, contextFor };
}

function verifyDelegationOwnerHistory(
  owner: PrincipalId,
  accounts: Map<PrincipalId, ForumRecoverySnapshot["accounts"][number]>,
  contextFor: (principal: PrincipalId, now: number) => ResolutionContext,
  at: number,
  trust: DelegationTrust,
): { rotations: readonly Rotate[] } {
  const account = accounts.get(owner);
  if (!account) throw Error("Invalid owner history");
  const resolved = resolveAuthenticatedOwner(owner, account.rotations, contextFor(owner, at), at, trust);
  if (resolved.rotations.length !== account.rotations.length) throw Error("Invalid owner history");
  if (trust.jwks.keys.length > 0 && account.genesisEpubBindings.length === 1 && !resolved.bindingEpub) {
    throw Error("Invalid owner history");
  }
  // SociACL verifyAgentDelegation expects witnessed rotations, not raw owner-chain rows.
  return { rotations: resolved.rotations };
}

export function createAclDelegationSource(config: AclStatementConfig, audience: string, suppliedTrust: DelegationTrust,
  fetcher: typeof fetch = fetch, clock = () => Math.floor(Date.now() / 1000), forum?: string): AgentDelegationSource {
  const origin = new URL(audience);
  if (origin.protocol !== "https:" || origin.origin !== audience) throw Error("Invalid delegation audience");
  const trust = structuredClone(suppliedTrust);
  const source = createAclGraphSource(config, "delegations", fetcher, clock);
  const prefix = forum === undefined ? undefined : squadAgentNoncePrefix(forum);
  return async (id, at) => {
    if (!/^[0-9a-f]{64}$/.test(id)) return null;
    const { snapshot } = await source.read(at, AbortSignal.timeout(1500));
    if (snapshot.audience !== audience) throw Error("Wrong delegation audience");
    const { accounts, contextFor } = authenticatedHistoryContexts(snapshot.history, structuredClone(trust), at);
    const delegations = new Map<string, ReturnType<typeof parseAgentDelegation> extends Result<infer T> ? T : never>();
    const revocations: ReturnType<typeof parseAgentRevocation> extends Result<infer T> ? T[] : never = [];
    for (const raw of snapshot.rows) {
      const row = record(raw);
      if (Object.keys(row).sort().join() !== "kind,record") throw Error("Invalid delegation row");
      if (row.kind === "delegation") {
        const parsed = take(parseAgentDelegation(row.record));
        if (parsed.delegation.audience !== audience || delegations.has(parsed.id)) throw Error("Invalid delegation row");
        delegations.set(parsed.id, parsed);
      } else if (row.kind === "revocation") revocations.push(take(parseAgentRevocation(row.record)));
      else throw Error("Invalid delegation row");
    }
    const found = delegations.get(id);
    if (!found) return null;
    const owner = found.delegation.principal;
    if (forum !== undefined && (!sameEmbeddedPrincipal(owner, forum) ||
        prefix === undefined || !found.delegation.nonce.startsWith(prefix))) return null;
    if (clock() !== at) throw Error("Delegation history unavailable");
    const account = accounts.get(owner);
    if (!account) throw Error("Delegation history unavailable");
    const { rotations } = verifyDelegationOwnerHistory(owner, accounts, contextFor, at, trust);
    // SociACL 0.11.5 verifyAgentDelegation is witnessed-history only (mixed-mode on owner-rotate).
    // See https://github.com/FyberLabs/SociACL/issues/237
    if (ownerChainAccount(account.rotations)) throw Error("owner-chain-delegation-unsupported");
    return { completeThrough: at, delegation: found.delegation, rotations,
      context: contextFor(owner, at), revocations: revocations.filter(row => row.revocation.principal === owner).map(row => row.revocation) };
  };
}
