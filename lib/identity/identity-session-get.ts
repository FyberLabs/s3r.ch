import type { Principal, SigningKey } from "./session-keys";
import { signingKeyFromPubkey } from "./session-keys";
import { identitySessionWire, walletCredentialWire } from "./identity-session-response";
import { lookupCurrentSessionPrincipal } from "./resolve-session-principal";

export async function seaIdentitySessionPayload(input: {
  seaKey: string;
  expiresAt: number;
  address: string;
  chainId: number;
  at: number;
}): Promise<
  | { status: 200; body: ReturnType<typeof identitySessionWire> }
  | { status: 401; body: { error: string } }
  | { status: 503; body: { error: string } }
> {
  const lookup = await lookupCurrentSessionPrincipal(input.seaKey, input.at);
  const currentKey = signingKeyFromPubkey(input.seaKey);
  if (!lookup.ok) {
    return lookup.reason === "unavailable"
      ? { status: 503, body: { error: "Identity authority unavailable." } }
      : { status: 401, body: { error: "unauthorized" } };
  }
  if (!currentKey) {
    return { status: 401, body: { error: "unauthorized" } };
  }
  return {
    status: 200,
    body: identitySessionWire({
      principal: lookup.principal,
      currentKey,
      address: input.address,
      chainId: input.chainId,
      expiresAt: input.expiresAt,
    }),
  };
}

export function walletIdentitySessionPayload(input: {
  address: string;
  chainId: number;
  expiresAtMs: number;
}) {
  return walletCredentialWire({
    address: input.address,
    chainId: input.chainId,
    expiresAt: input.expiresAtMs,
  });
}

export type IdentitySessionWirePrincipal = Principal;
export type IdentitySessionWireSigningKey = SigningKey;