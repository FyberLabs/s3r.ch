import type { IdentitySession } from "./identity/session-client";
import { sessionPrincipal, sessionSigningKey } from "./identity/session-client";

/** Room signer/admission uses the signing key; controller identity tracks the principal. */
export function roomAuthorityFromIdentity(session: IdentitySession | null | undefined) {
  return {
    principal: session ? sessionPrincipal(session) : null,
    signingKey: session ? sessionSigningKey(session) : null,
  };
}