import { verifyTerminalToken } from "./terminal-run";
import { jwtVerify, type JWTVerifyGetKey } from "jose";
import type { KeyObject } from "node:crypto";
import { verifyForumSiwe } from "./forum-siwe";
import { parseLinkedCredential, resolveOwnerCredential, type LinkedCredential,
  type OwnerCredentialSnapshot } from "./owner-credential-resolution";
export { parseLinkedCredential, type LinkedCredential } from "./owner-credential-resolution";

/** ACL adapter supplies the complete credential candidate set, revocations and
 * checkpointed owner-chain evidence through at.
 */
export type LinkedSessionSource = Readonly<{
  read(credential: LinkedCredential, at: number, signal: AbortSignal): Promise<OwnerCredentialSnapshot | null>;
}>;
export type LinkedOidcProvider = Readonly<{ issuer: string; clientId: string; tenant: string;
  tenantClaim: string; key: CryptoKey | KeyObject | JWTVerifyGetKey }>;
export type LinkedProofChallenge = Readonly<{ token: string; id: string; issuedAt: number; expiresAt: number }>;
export type LinkedSessionAdmission = ReturnType<typeof createLinkedSessionAdmission>;

/** Verification only. Session signing and challenge consumption remain in the
 * single identity issuer. No enrollment, key generation, rotation or writes. */
export function createLinkedSessionAdmission(input: { source: LinkedSessionSource | null;
  origin: string; walletChainIds: readonly string[]; oidc: readonly LinkedOidcProvider[] }) {
  const origin = new URL(input.origin);
  if (origin.origin !== input.origin || origin.protocol !== "https:") throw Error("Canonical HTTPS origin required");
  const providers = input.oidc.map(row => Object.freeze({ ...row }));
  const walletPolicy = { allowedDomains: [origin.host], allowedUris: [origin.origin + "/api/identity/sea/linked-exchange"],
    allowedChainIds: [...input.walletChainIds], clockSkewSeconds: 0 };
  const walletLinkPolicy = { ...walletPolicy, allowedUris: [origin.origin + "/identity/link"] };
  const source = input.source;
  return Object.freeze({
    origin: origin.origin,
    supportsOidc(issuer: string, tenant: string, clientId: string) {
      return providers.filter(p => p.issuer === issuer && p.tenant === tenant && p.clientId === clientId).length === 1;
    },
    async resolve(credential: LinkedCredential, at: number): Promise<Readonly<{ key: string; linkId: string }> | null> {
      if (!source || !parseLinkedCredential(credential) || !Number.isSafeInteger(at) || at < 0) return null;
      const signal = AbortSignal.timeout(5000);
      try {
        const snapshot = await Promise.race([source.read(credential, at, signal), new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("Source unavailable")), { once: true }))]);
        if (!snapshot) return null;
        const resolution = await resolveOwnerCredential(credential, snapshot, at, walletLinkPolicy, signal);
        signal.throwIfAborted();
        if (!resolution.ok) return null;
        const { key, linkId } = resolution.value;
        return { key, linkId };
      } catch { return null; }
    },
    async verify(credential: LinkedCredential, proof: unknown, challenge: LinkedProofChallenge, now: number): Promise<boolean> {
      try {
        if (!proof || typeof proof !== "object" || Array.isArray(proof) || now < challenge.issuedAt || now >= challenge.expiresAt) return false;
        const row = proof as Record<string, unknown>;
        if (credential.kind === "wallet") {
          if (Object.keys(row).sort().join() !== "message,signature" || typeof row.message !== "string" || typeof row.signature !== "string") return false;
          return verifyForumSiwe(credential.address, row.message, row.signature, new TextEncoder().encode(challenge.token),
            challenge.issuedAt, now, walletPolicy, challenge.id);
        }
        if (Object.keys(row).join() !== "idToken" || typeof row.idToken !== "string" || row.idToken.length > 16384) return false;
        const matches = providers.filter(provider => provider.issuer === credential.iss && provider.tenant === credential.tenant);
        if (matches.length !== 1) return false;
        const provider = matches[0];
        if (!provider.clientId || !provider.tenantClaim) return false;
        const { payload } = await jwtVerify(row.idToken, provider.key as JWTVerifyGetKey, {
          algorithms: ["RS256", "PS256", "ES256"], issuer: provider.issuer, audience: provider.clientId,
          currentDate: new Date(now * 1000), requiredClaims: ["sub", "iat", "exp", "nonce", "auth_time"],
        });
        await verifyTerminalToken(payload, { kind: "provider-id-token", subject: typeof payload.sub === "string" ? payload.sub : null });
        return (payload.aud === provider.clientId || (Array.isArray(payload.aud) && payload.aud.length === 1 && payload.aud[0] === provider.clientId)) &&
          payload.sub === credential.sub && payload[provider.tenantClaim] === credential.tenant && payload.nonce === challenge.id &&
          (payload.azp === undefined || payload.azp === provider.clientId) &&
          Number.isSafeInteger(payload.iat) && payload.iat! >= challenge.issuedAt && payload.iat! <= now &&
          Number.isSafeInteger(payload.exp) && payload.exp! > now &&
          Number.isSafeInteger(payload.auth_time) && (payload.auth_time as number) >= challenge.issuedAt && (payload.auth_time as number) <= now;
      } catch { return false; }
    },
  });
}
