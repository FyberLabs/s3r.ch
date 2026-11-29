import { isSeaPubkey } from "./forum-check";

/** Stable principal for ACL rows; falls back to the session key when authority is unavailable. */
export function identitySessionPrincipal(owner: string, currentKey: string): string {
  return isSeaPubkey(owner) ? owner : isSeaPubkey(currentKey) ? currentKey : "";
}

export function identitySessionFields(input: {
  owner: string;
  currentKey: string;
  address: string;
  chainId: number;
  expiresAt: number;
}) {
  const currentKey = isSeaPubkey(input.currentKey) ? input.currentKey : "";
  const owner = identitySessionPrincipal(input.owner, currentKey);
  return { owner, currentKey, address: input.address, chainId: input.chainId, expiresAt: input.expiresAt };
}