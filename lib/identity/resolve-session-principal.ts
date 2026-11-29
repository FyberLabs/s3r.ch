import { getSquadForumServer } from "../squad-forum-server";
import { FORUM_AUTHORITY_CONFIG, getProductionForumAuthority } from "./forum-authority-runtime";
import { isSeaPubkey } from "./forum-check";
import type { Principal, SigningKey } from "./session-keys";
import { principalFromPubkey, signingKeyFromPubkey } from "./session-keys";

export type SessionPrincipalLookup =
  | { ok: true; principal: Principal }
  | { ok: false; reason: "unauthorized" | "unavailable" };

type CacheEntry = Readonly<{
  principal: Principal;
  completeThrough: number;
  expiresAtMs: number;
}>;

const CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 64;
const principalCache = new Map<SigningKey, CacheEntry>();

type TestResolver = (currentKey: SigningKey, at: number) => Promise<SessionPrincipalLookup | Principal | null>;
let testPrincipalResolver: TestResolver | null = null;

function sessionPrincipalResolverHook(): TestResolver | null {
  const globalHook = (globalThis as { __s3rchSessionPrincipalResolverForTests?: TestResolver })
    .__s3rchSessionPrincipalResolverForTests;
  return testPrincipalResolver ?? globalHook ?? null;
}

export function clearSessionPrincipalCacheForTests() {
  principalCache.clear();
}

export function seedSessionPrincipalCacheForTests(
  currentKey: string,
  principal: Principal,
  completeThrough: number,
  expiresAtMs = Date.now() + CACHE_TTL_MS,
) {
  const key = signingKeyFromPubkey(currentKey);
  if (!key) return;
  principalCache.set(key, { principal, completeThrough, expiresAtMs });
}

export function installTestSessionPrincipalResolver(resolver: TestResolver | null) {
  testPrincipalResolver = resolver;
}

function normalizeLookup(
  result: SessionPrincipalLookup | Principal | null,
): SessionPrincipalLookup {
  if (result === null) return { ok: false, reason: "unauthorized" };
  if (typeof result === "object" && "ok" in result) return result;
  return result ? { ok: true, principal: result } : { ok: false, reason: "unauthorized" };
}

function purgeExpiredCache(nowMs: number) {
  for (const [key, row] of principalCache) {
    if (row.expiresAtMs <= nowMs) principalCache.delete(key);
  }
  while (principalCache.size > CACHE_MAX_ENTRIES) {
    const oldest = principalCache.keys().next().value;
    if (oldest === undefined) break;
    principalCache.delete(oldest);
  }
}

function readCached(signingKey: SigningKey, at: number, nowMs: number): Principal | null {
  const row = principalCache.get(signingKey);
  if (!row || row.expiresAtMs <= nowMs || at > row.completeThrough) {
    if (row) principalCache.delete(signingKey);
    return null;
  }
  return row.principal;
}

function writeCache(signingKey: SigningKey, principal: Principal, completeThrough: number, nowMs: number) {
  purgeExpiredCache(nowMs);
  principalCache.set(signingKey, {
    principal,
    completeThrough,
    expiresAtMs: nowMs + CACHE_TTL_MS,
  });
}

/** Map the unlocked session signing key to its stable principal via the current ACL snapshot. */
export async function lookupSessionPrincipal(
  currentKey: string,
  at: number,
): Promise<SessionPrincipalLookup> {
  const signingKey = signingKeyFromPubkey(currentKey);
  if (!signingKey || !isSeaPubkey(currentKey)) {
    return { ok: false, reason: "unauthorized" };
  }

  const hook = sessionPrincipalResolverHook();
  if (hook) return normalizeLookup(await hook(signingKey, at));

  const nowMs = Date.now();
  const cached = readCached(signingKey, at, nowMs);
  if (cached) return { ok: true, principal: cached };

  const server = getSquadForumServer();
  if (!server) return { ok: false, reason: "unavailable" };

  try {
    const snapshot = await server.source.read(at, AbortSignal.timeout(2000));
    const authority = getProductionForumAuthority(FORUM_AUTHORITY_CONFIG, () => at);
    const refreshed = await authority.refresh(snapshot, at);
    if (!refreshed.ok) return { ok: false, reason: "unavailable" };
    const resolved = authority.graph.principalForKey(currentKey, at);
    const principal = resolved ? principalFromPubkey(resolved) : null;
    if (!principal) {
      principalCache.delete(signingKey);
      return { ok: false, reason: "unauthorized" };
    }
    writeCache(signingKey, principal, snapshot.completeThrough, nowMs);
    return { ok: true, principal };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export async function resolveSessionPrincipalFromAuthority(
  currentKey: string,
  at: number,
): Promise<Principal | null> {
  const result = await lookupSessionPrincipal(currentKey, at);
  return result.ok ? result.principal : null;
}