import type { Principal, SigningKey } from "./session-keys";

export type IdentitySessionWire = Readonly<{
  principal: Principal;
  currentKey: SigningKey;
  address: string;
  chainId: number;
  expiresAt: number;
}>;

export function identitySessionWire(input: IdentitySessionWire): IdentitySessionWire {
  return Object.freeze({ ...input });
}

export type WalletCredentialWire = Readonly<{
  address: string;
  chainId: number;
  expiresAt: number;
}>;

export function walletCredentialWire(input: WalletCredentialWire): WalletCredentialWire {
  return Object.freeze({ ...input });
}