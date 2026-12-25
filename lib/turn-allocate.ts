import { serviceSecret } from "./service-secret";
import { withoutTrailingSlashes } from "./url-path";
/**
 * Server hop: s3r.ch SEA proof session → Spanopticon TURN allocate.
 *
 * Contract: FyberLabs/spanopticon `products/turn/docs/turn-allocate-v0.md`.
 * `POST /api/v1/turn/allocate` → `{ iceServers, expiresAt }`.
 *
 * Env (server-only, empty = STUN-only):
 *   SPANOPTICON_TURN_BASE   origin or origin+/api/v1[/turn]
 *   SPANOPTICON_TENANT_ID   marketplace tenant UUID (`X-Tenant-ID`)
 *   SPANOPTICON_API_KEY     product API key (`X-Api-Key`). Never NEXT_PUBLIC_*.
 *
 * Optional static fallback (server-only), used when the hop above is not
 * configured or fails:
 *   S3RCH_TURN_URLS         comma-separated turn:/turns:/stun: URLs
 *   S3RCH_TURN_SECRET_FILE  mounted shared secret of the relay (coturn
 *                           `use-auth-secret` / `static-auth-secret`); required
 *                           when a turn: URL is listed
 *   S3RCH_TURN_TTL_SEC      credential lifetime, default 3600 (60..86400)
 *
 * Each request gets a short-lived credential in the TURN REST format:
 * username `<expiry unix ts>:<random id>`, credential
 * base64(HMAC-SHA1(secret, username)). The secret never leaves the server.
 *
 * Insecure, off by default: S3RCH_TURN_INSECURE_STATIC_CREDENTIAL=1 with
 * S3RCH_TURN_USERNAME / S3RCH_TURN_CREDENTIAL hands that fixed credential to
 * every signed-in browser. Only for relays without REST auth.
 *
 * Never Gun. Never localStorage. Never the long-lived TURN secret of the
 * allocate service.
 * Fail soft: nothing configured / 401 / 503 / network / bad JSON → caller keeps STUN.
 */

import { isSeaPubkey } from "./identity/forum-check";
import { createHmac, randomBytes } from "node:crypto";
import { admitIceServer, parseAllocateResponse, type TurnAllocateOk, type TurnIceServer } from "./turn-allocation-contract";

export { iceServerHasTurn, isPublicIceUrl, parseAllocateResponse } from "./turn-allocation-contract";
export type { TurnAllocateOk, TurnIceServer } from "./turn-allocation-contract";
import { recordIntegrationHop } from "./dependency-health";

export const SPANOPTICON_ALLOCATE_PATH = "/api/v1/turn/allocate";
export const DEFAULT_ALLOCATE_TTL_SEC = 300;
export const DEFAULT_CLIENT_HINT = "s3rch-peer";
export const ALLOCATE_FETCH_MS = 8_000;
export const ALLOCATE_USER_AGENT = "s3r.ch-turn-allocate/0.1 (Fyber Labs)";

export const ENV_TURN_BASE = "SPANOPTICON_TURN_BASE";
export const ENV_TENANT_ID = "SPANOPTICON_TENANT_ID";
export const ENV_API_KEY = "SPANOPTICON_API_KEY";
export const ENV_STATIC_TURN_URLS = "S3RCH_TURN_URLS";
export const ENV_STATIC_TURN_USERNAME = "S3RCH_TURN_USERNAME";
export const ENV_STATIC_TURN_CREDENTIAL = "S3RCH_TURN_CREDENTIAL";
export const ENV_STATIC_TURN_SECRET = "S3RCH_TURN_SECRET";
export const ENV_STATIC_TURN_TTL = "S3RCH_TURN_TTL_SEC";
export const ENV_STATIC_TURN_INSECURE = "S3RCH_TURN_INSECURE_STATIC_CREDENTIAL";
export const DEFAULT_STATIC_TURN_TTL_SEC = 3600;

export type EnvLike = Record<string, string | undefined>;

export type TurnAllocateEnv = {
  base: string;
  tenantId: string;
  apiKey: string;
};

export type AllocateRouteResult =
  | { status: 200; body: TurnAllocateOk }
  | { status: 401; body: { error: string } }
  | { status: 503; body: { error: string } };

export function trimEnv(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * All three must be non-empty. Base must be http(s). Localhost is allowed
 * so a lab Spanopticon on :8012 works. Empty / invalid = not configured.
 */
export function readTurnAllocateEnv(env: EnvLike = process.env): TurnAllocateEnv | null {
  const tenantId = trimEnv(env[ENV_TENANT_ID]);
  const apiKey = trimEnv(serviceSecret(env, ENV_API_KEY));
  const rawBase = trimEnv(env[ENV_TURN_BASE]);
  if (!tenantId || !apiKey || !rawBase) return null;
  const base = normalizeTurnBase(rawBase);
  if (!base) return null;
  return { base, tenantId, apiKey };
}

export function normalizeTurnBase(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return withoutTrailingSlashes(url.toString());
  } catch {
    return null;
  }
}

/** Join operator base to the fixed allocate path. */
export function spanopticonAllocateUrl(base: string): string {
  const trimmed = withoutTrailingSlashes(base);
  if (trimmed.endsWith(SPANOPTICON_ALLOCATE_PATH)) return trimmed;
  if (trimmed.endsWith("/api/v1/turn")) return `${trimmed}/allocate`;
  if (trimmed.endsWith("/api/v1")) return `${trimmed}/turn/allocate`;
  return `${trimmed}${SPANOPTICON_ALLOCATE_PATH}`;
}

export function allocateHopHeaders(cfg: TurnAllocateEnv): Record<string, string> {
  return {
    "X-Tenant-ID": cfg.tenantId,
    "X-Api-Key": cfg.apiKey,
    accept: "application/json",
    "content-type": "application/json",
    "user-agent": ALLOCATE_USER_AGENT,
  };
}

/** Spanopticon username id: `[A-Za-z0-9._-]`, max 64. */
export function sanitizeClientHint(raw: string | undefined): string {
  const cleaned = (raw ?? "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64);
  return cleaned || DEFAULT_CLIENT_HINT;
}

export function allocateRequestBody(clientHint?: string): {
  ttlSec: number;
  clientHint: string;
} {
  return {
    ttlSec: DEFAULT_ALLOCATE_TTL_SEC,
    clientHint: sanitizeClientHint(clientHint),
  };
}

export async function hopSpanopticonAllocate(input: {
  cfg: TurnAllocateEnv;
  clientHint?: string;
  fetchImpl?: typeof fetch;
}): Promise<TurnAllocateOk | null> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = spanopticonAllocateUrl(input.cfg.base);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: allocateHopHeaders(input.cfg),
      body: JSON.stringify(allocateRequestBody(input.clientHint)),
      signal: AbortSignal.timeout(ALLOCATE_FETCH_MS),
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return null;
    return parseAllocateResponse(await response.json());
  } catch {
    return null;
  }
}

function staticTurnUrls(env: EnvLike): string[] {
  return trimEnv(env[ENV_STATIC_TURN_URLS])
    .split(",")
    // ICE URI schemes are case-insensitive; the TURN credential check is not.
    .map((url) => url.trim().replace(/^[A-Za-z]+:/, (scheme) => scheme.toLowerCase()))
    .filter(Boolean);
}

export function staticTurnTtlSec(env: EnvLike = process.env): number {
  const raw = trimEnv(env[ENV_STATIC_TURN_TTL]);
  if (!/^\d+$/.test(raw)) return DEFAULT_STATIC_TURN_TTL_SEC;
  const ttl = Number(raw);
  return ttl >= 60 && ttl <= 86_400 ? ttl : DEFAULT_STATIC_TURN_TTL_SEC;
}

function insecureStaticEnabled(env: EnvLike): boolean {
  return /^(1|true|yes)$/i.test(trimEnv(env[ENV_STATIC_TURN_INSECURE]));
}

/**
 * TURN REST credential (coturn `use-auth-secret` / `static-auth-secret`).
 * coturn derives its temporary password as
 * base64(HMAC-SHA1(secret, username)); the relay must compute the same value.
 */
export function turnRestCredential(
  secret: string,
  expiresAtSec: number,
  sessionId: string,
): { username: string; credential: string } {
  const username = `${expiresAtSec}:${sessionId}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return { username, credential };
}

function staticTurnSecret(env: EnvLike): string | undefined {
  try {
    return serviceSecret(env, ENV_STATIC_TURN_SECRET);
  } catch {
    // The static relay is optional. A failed mount leaves STUN available.
    return undefined;
  }
}

/**
 * Static relay from S3RCH_TURN_*, with a freshly minted credential. Null when
 * unset, when any URL is not a public stun:/turn: URL, or when a turn: URL is
 * listed without S3RCH_TURN_SECRET (or the explicit insecure fixed credential).
 */
export function readStaticTurnServer(
  env: EnvLike = process.env,
  now: number = Date.now(),
  sessionId: string = randomBytes(16).toString("base64url"),
): TurnIceServer | null {
  return staticRelay(env, now, sessionId, staticTurnSecret(env));
}

function staticRelay(env: EnvLike, now: number, sessionId: string, secret: string | undefined): TurnIceServer | null {
  const urls = staticTurnUrls(env);
  if (urls.length === 0) return null;
  if (secret) {
    const expires = Math.floor(now / 1000) + staticTurnTtlSec(env);
    return admitIceServer({ urls, ...turnRestCredential(secret, expires, sessionId) });
  }
  if (insecureStaticEnabled(env)) {
    return admitIceServer({
      urls,
      username: trimEnv(env[ENV_STATIC_TURN_USERNAME]) || undefined,
      credential: trimEnv(env[ENV_STATIC_TURN_CREDENTIAL]) || undefined,
    });
  }
  // STUN-only lists need no credential.
  return admitIceServer({ urls });
}

function staticAllocation(env: EnvLike = process.env, now: number): TurnAllocateOk | null {
  const secret = staticTurnSecret(env);
  const server = staticRelay(env, now, randomBytes(16).toString("base64url"), secret);
  if (!server) return null;
  // Minted credentials: refresh when they expire. Otherwise the allocation
  // lifetime, so the browser asks again and picks up rotation.
  const ttlSec = secret ? staticTurnTtlSec(env) : DEFAULT_ALLOCATE_TTL_SEC;
  return {
    iceServers: [server],
    expiresAt: new Date(now + ttlSec * 1000).toISOString(),
  };
}

/**
 * Next-route body. Unsigned → 401. Allocate hop first, then the static relay.
 * Neither available → 503 and the browser stays STUN-only.
 * Never returns the product API key.
 */
export async function sessionGatedAllocate(input: {
  sessionPrincipal: string | null;
  env?: EnvLike;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<AllocateRouteResult> {
  if (!input.sessionPrincipal || !isSeaPubkey(input.sessionPrincipal)) {
    return { status: 401, body: { error: "unauthorized" } };
  }
  const env = input.env ?? process.env;
  const now = input.now ?? Date.now();
  const cfg = readTurnAllocateEnv(env);
  if (!cfg) {
    const fallback = staticAllocation(env, now);
    if (fallback) return { status: 200, body: fallback };
    return { status: 503, body: { error: "turn-unconfigured" } };
  }
  const allocated = await hopSpanopticonAllocate({
    cfg,
    clientHint: DEFAULT_CLIENT_HINT,
    fetchImpl: input.fetchImpl,
  });
  recordIntegrationHop("turn", allocated !== null);
  if (!allocated) {
    const fallback = staticAllocation(env, now);
    if (fallback) return { status: 200, body: fallback };
    return { status: 503, body: { error: "turn-unavailable" } };
  }
  return { status: 200, body: allocated };
}
