import type { IdentitySession } from "./identity/session-client";
import { sessionPrincipal } from "./identity/session-client";
import type { Principal } from "./identity/session-keys";

/** Stable principal used for presence rows and ACL — never the wallet address or raw signing key alone. */
export function roomPresencePrincipal(session: IdentitySession | null | undefined): Principal | null {
  return session ? sessionPrincipal(session) : null;
}