import type { IdentitySession } from "./identity/session-client";
import { sessionPrincipal, sessionSigningKey } from "./identity/session-client";
import type { Principal, SigningKey } from "./identity/session-keys";

/** Room signer/admission uses the signing key; controller identity tracks the principal. */
export function roomAuthorityFromIdentity(session: IdentitySession | null | undefined): Readonly<{
  principal: Principal | null | undefined;
  signingKey: SigningKey | null;
}> {
  if (session === undefined) {
    return { principal: undefined, signingKey: null };
  }
  if (session === null) {
    return { principal: null, signingKey: null };
  }
  return {
    principal: sessionPrincipal(session),
    signingKey: sessionSigningKey(session),
  };
}