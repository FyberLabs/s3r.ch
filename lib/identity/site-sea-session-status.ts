import { isSeaPubkey } from "./forum-check";

type Active = Readonly<{ principal: string; currentKey: string; expiresAt: number }>;
export type SiteSeaSessionStatus =
  | Readonly<{ enabled: false; principal: null; currentKey: null; expiresAt: null }>
  | Readonly<{ enabled: true; principal: null; currentKey: null; expiresAt: null }>
  | (Readonly<{ enabled: true }> & Active);

export function siteSeaSessionStatus(enabled: boolean, session?: Active): SiteSeaSessionStatus {
  if (!enabled) return { enabled: false, principal: null, currentKey: null, expiresAt: null };
  return session ? { enabled: true, ...session } : { enabled: true, principal: null, currentKey: null, expiresAt: null };
}

export function parseSiteSeaSessionStatus(value: unknown, now: number): SiteSeaSessionStatus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { enabled, principal, currentKey, expiresAt } = value as Record<string, unknown>;
  if (typeof enabled !== "boolean") return null;
  if (principal === null && currentKey === null && expiresAt === null) return siteSeaSessionStatus(enabled);
  if (!enabled || typeof principal !== "string" || !isSeaPubkey(principal) ||
      typeof currentKey !== "string" || !isSeaPubkey(currentKey) || typeof expiresAt !== "number" ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 300000) return null;
  return siteSeaSessionStatus(true, { principal, currentKey, expiresAt });
}
