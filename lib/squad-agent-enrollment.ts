import { agentDelegationBytes, agentRevocationBytes, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import type { SeaPair } from "./identity/sea";

export const SQUAD_AGENT_SCOPE = "forum:read";
export const SQUAD_ARTIFACT_WRITE_SCOPE = "squad:artifact:write";
export const VISOR_COMPANION_AGENT_SCOPE = "squad:visor-companion:resolve";
export const LOCAL_SQUAD_ARTIFACT_SCOPES = [SQUAD_AGENT_SCOPE, SQUAD_ARTIFACT_WRITE_SCOPE] as const;

export function squadEnrollmentScopes(visorNest: boolean, localArtifacts: boolean) {
  const scopes: string[] = localArtifacts ? [...LOCAL_SQUAD_ARTIFACT_SCOPES] : [SQUAD_AGENT_SCOPE];
  if (visorNest) scopes.push(VISOR_COMPANION_AGENT_SCOPE);
  return scopes;
}
export const SQUAD_AGENT_GRANT_SECONDS = 86_400;

export type SquadAgentGrant = {
  id: string;
  agent: string;
  expiresAt: number;
  status: "active" | "expired" | "revoked";
};

export type SquadAgentEnrollment = {
  owner: string;
  evaluatedAt: number;
  noncePrefix: string;
  grants: SquadAgentGrant[];
};

type Signer = SeaPair | { pub: string; secret: Uint8Array };

function signature(pair: Signer, bytes: Uint8Array) {
  const key = parsePrincipalId(pair.pub);
  if (!key.ok) throw Error("Invalid Squad signer");
  if ("secret" in pair) {
    const signed = signWithKeyring(pair.secret, bytes, key.value);
    if (!signed.ok) throw Error("Could not sign Squad enrollment");
    return signed.value;
  }
  if (!/^[A-Za-z0-9_-]{64}$/.test(pair.priv)) throw Error("Unlock the Squad owner identity");
  const scalar = Uint8Array.from(atob(pair.priv.replace(/-/g, "+").replace(/_/g, "/")), value => value.charCodeAt(0));
  try {
    const signed = signWithKeyring(scalar, bytes, key.value);
    if (!signed.ok) throw Error("Could not sign Squad enrollment");
    return signed.value;
  } finally { scalar.fill(0); }
}

export function approveSquadAgent(pair: Signer, state: SquadAgentEnrollment, origin: string, agentKey: string,
  visorNest = false, localArtifacts = false) {
  const principal = parsePrincipalId(state.owner), agent = parsePrincipalId(agentKey);
  if (!principal.ok || !agent.ok || agent.value === principal.value || !/^[a-f0-9]{32}$/.test(state.noncePrefix))
    throw Error("Choose a Squad agent");
  const entropy = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const nonce = state.noncePrefix + entropy;
  const record = { v: 1 as const, principal: principal.value, agent: agent.value, audience: origin,
    scopes: squadEnrollmentScopes(visorNest, localArtifacts), nonce, issuedAt: state.evaluatedAt, expiresAt: state.evaluatedAt + SQUAD_AGENT_GRANT_SECONDS };
  return { ...record, sig: signature(pair, agentDelegationBytes(record)) };
}

export function revokeSquadAgent(pair: Signer, state: SquadAgentEnrollment, delegationId: string) {
  const owner = parsePrincipalId(state.owner);
  if (!owner.ok || !state.grants.some(grant => grant.id === delegationId && grant.status === "active"))
    throw Error("Choose an active Squad enrollment");
  const record = { v: 1 as const, principal: owner.value, delegationId, issuedAt: state.evaluatedAt };
  return { ...record, sig: signature(pair, agentRevocationBytes(record)) };
}
