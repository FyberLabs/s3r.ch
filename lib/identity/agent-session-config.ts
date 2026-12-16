import { serviceSecret } from "../service-secret";
import { aclStatementConfig } from "../acl-statement-source-server";
import type { DelegationTrust } from "./acl-delegation-source-server";

/** Delegation trust comes from owner history in SociACL, not deployment witnesses. */
const DELEGATION_TRUST: DelegationTrust = Object.freeze({
  jwks: Object.freeze({ keys: Object.freeze([]) }),
  policy: Object.freeze({ allowedDomains: Object.freeze([]), allowedUris: Object.freeze([]), allowedChainIds: Object.freeze([]), clockSkewSeconds: 0 }),
  pinnedIss: new Set<string>(),
});

/** Delegations use the Squad credential on the same tenant ACL source. */
export function agentSessionConfig(env: Readonly<Record<string, string | undefined>>, fetcher?: typeof fetch) {
  const source = aclStatementConfig(env, fetcher);
  if (!source) return undefined;
  if (source.tenant !== env.S3RCH_IDENTITY_REPLAY_TENANT_ID)
    throw Error("Agent authority and replay use different tenants");
  const apiKey = serviceSecret(env, "S3RCH_SQUAD_ROSTER_CREDENTIAL") ?? source.apiKey;
  return { source: { ...source, apiKey }, trust: structuredClone(DELEGATION_TRUST) };
}
