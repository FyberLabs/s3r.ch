import { isSeaPubkey } from "./forum-check";
import type { Principal, SigningKey } from "./session-keys";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";

export type IdentitySession = Readonly<{
  address: string;
  principal: Principal;
  currentKey: SigningKey;
  chainId: number;
  expiresAt: number;
}>;

export function sessionPrincipal(session: IdentitySession): Principal {
  return session.principal;
}

export function sessionSigningKey(session: IdentitySession): SigningKey {
  return session.currentKey;
}

export function parseIdentitySessionPayload(payload: unknown): IdentitySession | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as Record<string, unknown>;
  const principal = principalFromPubkey(typeof row.principal === "string" ? row.principal : "");
  const currentKey = signingKeyFromPubkey(typeof row.currentKey === "string" ? row.currentKey : "");
  if (!principal || !currentKey) return null;
  if (!row.address && !isSeaPubkey(row.principal as string)) return null;
  return Object.freeze({
    address: typeof row.address === "string" ? row.address : "",
    chainId: typeof row.chainId === "number" ? row.chainId : 1,
    principal,
    currentKey,
    expiresAt: typeof row.expiresAt === "number" ? row.expiresAt : Date.now() + 60_000,
  });
}