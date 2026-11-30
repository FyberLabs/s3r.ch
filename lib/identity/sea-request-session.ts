import { callbackUriFor } from "./oauth";
import { requestHost, requestIsSecure } from "../request-origin";
import { getIdentitySecret } from "./secret";
import { readSeaSessionCookie } from "./squad-session-http";
import { createIdentityTokenVerifier } from "./sea-session-verifier";
import { resolveCurrentSeaSession, type CurrentSeaSession } from "./current-sea-session";
import type { lookupSessionPrincipal } from "./resolve-session-principal";

/** Only the existing SEA proof session is a principal. Linked credential and
 * legacy wallet cookies cannot be substituted for it. No issuer is constructed. */
export async function readSeaRequestSessionResult(request: Request, env: Record<string, string | undefined> = process.env,
  clock?: () => number, lookup?: typeof lookupSessionPrincipal): ReturnType<typeof resolveCurrentSeaSession> {
  try {
    const callback = callbackUriFor(requestHost(request), requestIsSecure(request));
    const token = readSeaSessionCookie(request);
    if (!callback || !token) return { ok: false, reason: "unauthorized" };
    const claims = await createIdentityTokenVerifier({ origin: new URL(callback).origin, secret: getIdentitySecret(env), clock }).claims(token, "s3rch-identity-session-v1", 300);
    return resolveCurrentSeaSession({ ...claims, expiresAt: claims.expiresAt * 1000 }, clock, lookup);
  } catch { return { ok: false, reason: "unauthorized" }; }
}

export async function readSeaRequestSession(...args: Parameters<typeof readSeaRequestSessionResult>): Promise<CurrentSeaSession | null> {
  const result = await readSeaRequestSessionResult(...args);
  return result.ok ? result.session : null;
}
