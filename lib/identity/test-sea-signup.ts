import { lengthPrefixed, linkId, parsePrincipalId, signWithKeyring } from "sociacl-ids";
import type { SeaPair } from "./sea";

export const TEST_SIGNUP_ORIGIN = "https://test.s3r.ch";
export const TEST_SIGNUP_ROUTE = "/api/identity/sea-signup";

type Scope = { tenant: string; scope: string; wallet: string };

export function parseTestSignupScope(value: unknown): Scope | null {
  if (!value || typeof value !== "object" || Object.keys(value).sort((left, right) => left.localeCompare(right)).join() !== "scope,tenant,wallet") return null;
  const { tenant, scope, wallet } = value as Scope;
  if (typeof tenant !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tenant) ||
      typeof scope !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(scope) ||
      typeof wallet !== "string" || !/^0x[a-f0-9]{40}$/.test(wallet)) return null;
  return { tenant, scope, wallet };
}

function take<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw Error("Invalid TEST signup proof");
  return result.value;
}

/** The browser's private scalar stays inside this function. */
export function signTestSeaSignup(pair: SeaPair, context: Scope, now: number, issuedAt = now) {
  const principal = take(parsePrincipalId(pair.pub));
  const epub = take(parsePrincipalId(pair.epub));
  const secret = Uint8Array.from(atob(pair.priv.replace(/-/g, "+").replace(/_/g, "/")), byte => byte.charCodeAt(0));
  try {
    const sign = (bytes: Uint8Array) => take(signWithKeyring(secret, bytes, principal));
    const genesis = { v: 1 as const, kind: "genesis-epub" as const, principal, epub, issuedAt,
      keySig: sign(take(lengthPrefixed(["sociacl-genesis-epub-v1", principal, epub, String(issuedAt)]))) };
    const id = take(linkId(genesis));
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    const expiresAt = now + 45;
    const authority = `s3rch-test-signup-v1:${TEST_SIGNUP_ORIGIN}:${context.tenant}:${context.scope}:${context.wallet}`;
    const signature = sign(take(lengthPrefixed(["acl-service-history-enrollment-v1", authority,
      principal, nonce, String(expiresAt), id])));
    return { principal, genesis, nonce, expiresAt, signature };
  } finally {
    secret.fill(0);
  }
}
