import { terminalTokenClaims, verifyTerminalToken } from "./terminal-run";
import { readBoundedIdentityJson } from "./bounded-json";
import { startupCookieNames } from "./startup-login-cookies";
import { requestHost, requestIsSecure } from "../request-origin";
/**
 * Backup OAuth door. Any configured OIDC provider (see providers.ts); the
 * default is a Keycloak realm with the public PKCE client `s3rch-web`.
 *
 * The SIWE cookie stays the session subject for Gun and Check. The forum
 * owner is the sociacl checksummed address after a handle resolves. This
 * cookie is a separate backup session. It stores the Keycloak `sub` and
 * which broker was used. It does not store access tokens, refresh tokens,
 * or the id token. Nothing here is written to Gun.
 *
 * Unlinked OAuth is not an owner. A SIWE session and this cookie can bind
 * both ways onto one sociacl owner (the checksummed address). The binding
 * is not this cookie and is not written to Gun.
 * Missing or invalid provider config fails closed.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from "jose";
import { getAddress } from "viem";
import {
  OAUTH_CALLBACK_PATH,
  OAUTH_CLIENT_ID,
  OAUTH_PKCE_TTL_SECONDS,
  OAUTH_REDIRECT_URIS,
  SESSION_TTL_SECONDS,
} from "./config";
import {
  cookieOptions,
  oauthAgeCookieName,
  oauthAgeCookieNames,
  oauthPkceCookieName,
  oauthPkceCookieNames,
  oauthSessionCookieName,
  oauthSessionCookieNames,
  readCookie,
  serializeCookie,
  sessionCookieNames,
} from "./cookies";
import { identityUnavailableResponse, secretFailureResponse } from "./http";
import {
  approvedIssuerMove,
  DEFAULT_OIDC_PROVIDER_ID,
  findOidcProvider,
  oidcProviders,
  providerSubject,
  type OidcProvider,
} from "./providers";
import { getIdentitySecret, secretKey } from "./secret";
import { readSessionToken } from "./session";

export const OAUTH_IDPS = ["microsoft", "github", "google"] as const;
export type OAuthIdp = (typeof OAUTH_IDPS)[number];

const SUB_MAX = 256;
const CODE_MAX = 2048;
const STATE_MAX = 128;

const jwksByIssuer = new Map<string, JWTVerifyGetKey>();

export class OAuthFlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthFlowError";
  }
}

export type BackupSession = {
  sub: string;
  idp: OAuthIdp | null;
  /** Checksummed address from Spanopticon `GET /auth/siwe/me`. Not a key. */
  hypermeshWallet: string | null;
  iat: number;
  exp: number;
};

type PkcePending = {
  state: string;
  verifier: string;
  redirectUri: string;
  idp: OAuthIdp | null;
  /** Provider id. Absent on cookies issued before providers were configurable. */
  provider: string | null;
};

type EnvLike = Record<string, string | undefined>;

export type OAuthDeps = {
  fetchImpl?: typeof fetch;
  /** Reads `GET /auth/siwe/me`. Omitted in tests that only mock the token exchange. */
  walletFetch?: typeof fetch;
  key?: JWTVerifyGetKey | Uint8Array | CryptoKey;
  now?: number;
};

/** Issuer of the default OIDC provider, or null when none is configured. */
export function readOAuthIssuer(env: EnvLike = process.env): string | null {
  return findOidcProvider(env)?.issuer ?? null;
}

function parseProviderParam(raw: string | null): string | null | "invalid" {
  if (raw === null || raw === "") return null;
  return /^[a-z0-9][a-z0-9-]{0,31}$/.test(raw) ? raw : "invalid";
}

export function callbackUriFor(host: string, secure: boolean): string | null {
  if (!host || host.includes("/") || host.includes("@")) return null;
  const uri = `${secure ? "https" : "http"}://${host}${OAUTH_CALLBACK_PATH}`;
  if (!(OAUTH_REDIRECT_URIS as readonly string[]).includes(uri)) return null;
  return uri;
}

export function parseIdpHint(raw: string | null): OAuthIdp | null | "invalid" {
  if (raw === null || raw === "") return null;
  if ((OAUTH_IDPS as readonly string[]).includes(raw)) return raw as OAuthIdp;
  return "invalid";
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildAuthorizeUrl(input: {
  issuer: string;
  redirectUri: string;
  state: string;
  challenge: string;
  idp: OAuthIdp | null;
  clientId?: string;
  authorizationEndpoint?: string;
}): string {
  const url = new URL(input.authorizationEndpoint ?? `${input.issuer}/protocol/openid-connect/auth`);
  url.searchParams.set("client_id", input.clientId ?? OAUTH_CLIENT_ID);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (input.idp) {
    url.searchParams.set("kc_idp_hint", input.idp);
    // An explicit account choice must reach the selected broker even when
    // Keycloak already has a realm session.
    url.searchParams.set("prompt", "login");
  }
  return url.toString();
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function asIdp(value: unknown): OAuthIdp | null {
  if (typeof value !== "string" || value === "") return null;
  if ((OAUTH_IDPS as readonly string[]).includes(value)) return value as OAuthIdp;
  return null;
}

/** Raw `sub` from a provider token. Opaque; only empty, huge or control characters are refused. */
function rawProviderSub(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new OAuthFlowError("OAuth subject is missing.");
  }
  return value;
}

function assertSub(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > SUB_MAX) {
    throw new OAuthFlowError("OAuth subject is missing.");
  }
  if (/\s/.test(value) || /^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new OAuthFlowError("OAuth subject is missing.");
  }
  return value;
}

async function signPkce(pending: PkcePending, secret: string, now: number): Promise<string> {
  const iat = Math.floor(now / 1000);
  return new SignJWT({
    kind: "oauth-pkce",
    ...await terminalTokenClaims({ kind: "oauth-pkce", subject: null }),
    state: pending.state,
    verifier: pending.verifier,
    redirectUri: pending.redirectUri,
    idp: pending.idp ?? "",
    provider: pending.provider ?? "",
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject("oauth-pkce")
    .setIssuedAt(iat)
    .setExpirationTime(iat + OAUTH_PKCE_TTL_SECONDS)
    .sign(secretKey(secret));
}

async function readPkce(token: string, secret: string, now?: number): Promise<PkcePending> {
  const { payload } = await jwtVerify(token, secretKey(secret), {
    algorithms: ["HS256"],
    ...(now === undefined ? {} : { currentDate: new Date(now) }),
  });
  if (payload.kind !== "oauth-pkce") throw new OAuthFlowError("PKCE cookie is invalid.");
  if (typeof payload.state !== "string" || typeof payload.verifier !== "string") {
    throw new OAuthFlowError("PKCE cookie is invalid.");
  }
  if (typeof payload.redirectUri !== "string") throw new OAuthFlowError("PKCE cookie is invalid.");
  if (!(OAUTH_REDIRECT_URIS as readonly string[]).includes(payload.redirectUri)) {
    throw new OAuthFlowError("PKCE cookie is invalid.");
  }
  await verifyTerminalToken(payload, { kind: "oauth-pkce", subject: null });
  return {
    state: payload.state,
    verifier: payload.verifier,
    redirectUri: payload.redirectUri,
    idp: asIdp(payload.idp),
    provider: typeof payload.provider === "string" && payload.provider ? payload.provider : null,
  };
}

export async function signBackupSession(
  input: { sub: string; idp: OAuthIdp | null; hypermeshWallet?: string | null },
  secret: string,
  now = Date.now(),
): Promise<string> {
  const sub = assertSub(input.sub);
  const iat = Math.floor(now / 1000);
  const hypermeshWallet = input.hypermeshWallet ? getAddress(input.hypermeshWallet) : undefined;
  return new SignJWT({
    kind: "oauth-backup",
    ...await terminalTokenClaims({ kind: "oauth-backup", subject: sub }),
    idp: input.idp ?? "",
    ...(hypermeshWallet ? { hypermeshWallet } : {}),
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_TTL_SECONDS)
    .sign(secretKey(secret));
}

async function signAgePending(
  input: { sub: string; idp: OAuthIdp | null; hypermeshWallet?: string | null },
  secret: string,
  now = Date.now(),
): Promise<string> {
  const sub = assertSub(input.sub);
  const iat = Math.floor(now / 1000);
  const hypermeshWallet = input.hypermeshWallet ? getAddress(input.hypermeshWallet) : undefined;
  return new SignJWT({
    kind: "oauth-age",
    ...await terminalTokenClaims({ kind: "oauth-age", subject: sub }),
    idp: input.idp ?? "",
    ...(hypermeshWallet ? { hypermeshWallet } : {}),
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + OAUTH_PKCE_TTL_SECONDS)
    .sign(secretKey(secret));
}

async function readAgePending(token: string, secret: string, now?: number): Promise<BackupSession> {
  const { payload } = await jwtVerify(token, secretKey(secret), {
    algorithms: ["HS256"],
    ...(now === undefined ? {} : { currentDate: new Date(now) }),
  });
  if (payload.kind !== "oauth-age") throw new OAuthFlowError("Age confirmation is invalid.");
  if (typeof payload.iat !== "number" || typeof payload.exp !== "number") {
    throw new OAuthFlowError("Age confirmation is invalid.");
  }
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  await verifyTerminalToken(payload, { kind: String(payload.kind), subject: assertSub(sub) });
  return {
    sub: assertSub(sub),
    idp: asIdp(payload.idp),
    hypermeshWallet: checksumWallet(payload.hypermeshWallet),
    iat: payload.iat,
    exp: payload.exp,
  };
}

/** `now` (ms) overrides the clock used for the expiry check; defaults to the real clock. */
export async function readBackupSession(
  token: string,
  secret: string,
  now?: number,
): Promise<BackupSession> {
  const { payload } = await jwtVerify(token, secretKey(secret), {
    algorithms: ["HS256"],
    ...(now === undefined ? {} : { currentDate: new Date(now) }),
  });
  if (payload.kind !== "oauth-backup") throw new OAuthFlowError("Backup session is invalid.");
  if ("address" in payload || "chainId" in payload) {
    throw new OAuthFlowError("Backup session is invalid.");
  }
  if (typeof payload.iat !== "number" || typeof payload.exp !== "number") {
    throw new OAuthFlowError("Backup session is invalid.");
  }
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  await verifyTerminalToken(payload, { kind: String(payload.kind), subject: assertSub(sub) });
  return {
    sub: assertSub(sub),
    idp: asIdp(payload.idp),
    hypermeshWallet: checksumWallet(payload.hypermeshWallet),
    iat: payload.iat,
    exp: payload.exp,
  };
}

function checksumWallet(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    return getAddress(value);
  } catch {
    return null;
  }
}

/**
 * One read of the wallet the provider has bound to this account, from the
 * provider's `walletLookupUrl` (expects `{ bound, wallet_address }`). The
 * access token is not stored. No URL or any failure is no wallet.
 */
export async function lookupProviderWallet(input: {
  url: string | null;
  accessToken: string;
  fetchImpl: typeof fetch;
}): Promise<string | null> {
  const url = input.url;
  if (!url || !input.accessToken || input.accessToken.length > 8192) return null;
  try {
    const response = await input.fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as { bound?: unknown; wallet_address?: unknown };
    if (json.bound !== true) return null;
    return checksumWallet(json.wallet_address);
  } catch {
    return null;
  }
}

export async function exchangeCode(
  input: {
    issuer: string;
    code: string;
    verifier: string;
    redirectUri: string;
    clientId?: string;
    tokenEndpoint?: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{ idToken: string; accessToken: string | null }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId ?? OAUTH_CLIENT_ID,
    code_verifier: input.verifier,
  });
  const signal = AbortSignal.timeout(10_000);
  let response: Response;
  try {
    response = await fetchImpl(input.tokenEndpoint ?? `${input.issuer}/protocol/openid-connect/token`, {
      method: "POST", redirect: "error", cache: "no-store", credentials: "omit",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      signal,
    });
  } catch {
    throw new OAuthFlowError("Token exchange failed.");
  }
  if (!response.ok || response.redirected) { await response.body?.cancel(); throw new OAuthFlowError("Token exchange failed."); }
  let json: { id_token?: unknown; access_token?: unknown };
  try {
    json = (await readBoundedIdentityJson(response, 65536, signal)) as { id_token?: unknown; access_token?: unknown };
  } catch {
    throw new OAuthFlowError("Token exchange failed.");
  }
  if (typeof json.id_token !== "string" || !json.id_token) {
    throw new OAuthFlowError("Token exchange failed.");
  }
  const accessToken =
    typeof json.access_token === "string" && json.access_token ? json.access_token : null;
  return { idToken: json.id_token, accessToken };
}

export async function exchangeCodeForIdToken(
  input: {
    issuer: string;
    code: string;
    verifier: string;
    redirectUri: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  return (await exchangeCode(input, fetchImpl)).idToken;
}

function jwksFor(jwksUri: string): JWTVerifyGetKey {
  const existing = jwksByIssuer.get(jwksUri);
  if (existing) return existing;
  const created = createRemoteJWKSet(new URL(jwksUri));
  jwksByIssuer.set(jwksUri, created);
  return created;
}

export async function verifyBackupIdToken(
  idToken: string,
  input: {
    issuer: string;
    key: JWTVerifyGetKey | Uint8Array | CryptoKey;
    clientId?: string;
  },
): Promise<{ sub: string; idp: OAuthIdp | null }> {
  const { payload } = await jwtVerify(idToken, input.key, {
    issuer: input.issuer,
    audience: input.clientId ?? OAUTH_CLIENT_ID,
    algorithms: ["RS256", "PS256", "ES256", "ES384"],
  });
  await verifyTerminalToken(payload, { kind: "provider-id-token", subject: rawProviderSub(payload.sub) });
  return {
    sub: rawProviderSub(payload.sub),
    idp: asIdp(payload.idp_provider),
  };
}

