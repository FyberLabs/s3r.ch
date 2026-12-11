import { lookupSessionPrincipal } from "./resolve-session-principal";
import { signingKeyFromPubkey, type Principal, type SigningKey } from "./session-keys";

export const waitForAuthorityRetry = () => new Promise<void>(resolve => setTimeout(resolve, 1_000 - Date.now() % 1_000));

export type CurrentSeaSession = Readonly<{ principal: Principal; currentKey: SigningKey; expiresAt: number }>;

/** Resolve a verified proof cookie against current authority before using its principal. */
export async function resolveCurrentSeaSession(
  proof: Readonly<{ key: string; principal?: string; expiresAt: number }>,
  clock: () => number = () => Math.floor(Date.now() / 1000),
  lookup: typeof lookupSessionPrincipal = lookupSessionPrincipal,
  waitForRetry = waitForAuthorityRetry,
): Promise<{ ok: true; session: CurrentSeaSession } | { ok: false; reason: "unauthorized" | "unavailable" }> {
  const currentKey = signingKeyFromPubkey(proof.key);
  if (!currentKey || !Number.isSafeInteger(proof.expiresAt)) return { ok: false, reason: "unauthorized" };
  for (let attempt = 0; attempt < 3; attempt++) {
    const at = clock();
    if (proof.expiresAt <= at * 1000) return { ok: false, reason: "unauthorized" };
    const result = await lookup(currentKey, at).catch(() => ({ ok: false, reason: "unavailable" } as const));
    const now = clock();
    if (proof.expiresAt <= now * 1000) return { ok: false, reason: "unauthorized" };
    if (now !== at) {
      // The current second may already be mostly spent by the discarded read.
      if (attempt < 2) await waitForRetry();
      continue;
    }
    if (!result.ok) return result;
    if (proof.principal !== undefined && proof.principal !== result.principal) return { ok: false, reason: "unauthorized" };
    return { ok: true, session: { principal: result.principal, currentKey, expiresAt: proof.expiresAt } };
  }
  return { ok: false, reason: "unavailable" };
}
