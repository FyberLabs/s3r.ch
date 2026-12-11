import { isSeaPubkey } from "./forum-check";

declare const principalBrand: unique symbol;
declare const signingKeyBrand: unique symbol;

/** Stable Sociacl account identity for ACL ownership and grants. */
export type Principal = string & { readonly [principalBrand]: true };
/** Unlocked P-384 key material used to sign rows at the current epoch. */
export type SigningKey = string & { readonly [signingKeyBrand]: true };

export function principalFromPubkey(value: string): Principal | null {
  return isSeaPubkey(value) ? (value as Principal) : null;
}

export function signingKeyFromPubkey(value: string): SigningKey | null {
  return isSeaPubkey(value) ? (value as SigningKey) : null;
}