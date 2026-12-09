import { configuredLinkedOidcFlow } from "./linked-oidc-config-server";
import { configuredLinkedAdmission } from "./linked-admission-config-server";
import type { LinkedSessionAdmission } from "./linked-session-admission";
import { OAUTH_REDIRECT_URIS } from "./config";
import { requestHost, requestIsSecure } from "../request-origin";
import { getIdentitySecret } from "./secret";
import { configuredIdentityReplay } from "./spanopticon-replay-server";
import { identitySessionNamespace } from "./replay-namespace";
import { createIdentitySessions } from "./sea-session";
import { createIdentityTokenVerifier } from "./sea-session-verifier";
import { resolveCurrentSeaSession } from "./current-sea-session";
import { siteSeaSessionStatus } from "./site-sea-session-status";
import { lookupSessionPrincipal } from "./resolve-session-principal";
import { createSeaSessionHandlers, readSeaSessionCookie } from "./sea-session-http";

const origins = new Set(OAUTH_REDIRECT_URIS.map(uri => new URL(uri).origin).filter(origin => origin.startsWith("https://")));
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff" };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers });
const waitForAuthorityRetry = () => new Promise<void>(resolve => setTimeout(resolve, 1_000 - Date.now() % 1_000));

/** Shared SEA proof routes and authority-resolved session status. */
export async function siteSeaSession(request: Request, action: string, env: Readonly<Record<string, string | undefined>> = process.env,
  fetcher: typeof fetch = fetch, clock = () => Math.floor(Date.now() / 1000),
  linkedAdmission?: LinkedSessionAdmission, lookup = lookupSessionPrincipal) {
  if (!((request.method === "GET" && action === "session") ||
      (request.method === "POST" && ["challenge", "exchange", "linked-challenge", "linked-exchange", "linked-oidc-start", "linked-oidc-callback", "linked-oidc-finish", "linked-oidc-cancel", "logout"].includes(action)))) return reply(404, { error: "not-found" });
  try {
    const origin = "https://" + requestHost(request);
    if (!requestIsSecure(request) || !origins.has(origin)) return reply(403, { error: "origin" });
    if (action.startsWith("linked-oidc-")) {
      const flow = await configuredLinkedOidcFlow(origin, { ...env }, fetcher, clock);
      return flow ? flow(request, action.slice("linked-oidc-".length)) : reply(503, { error: "linked-identity-unavailable" });
    }
    if (action.startsWith("linked-") && !linkedAdmission) linkedAdmission = await configuredLinkedAdmission(origin, env, fetcher, clock);
    // Private trust and a complete owning source are required; no request or
    // owner-only export can assert login uniqueness.
    if (action.startsWith("linked-") && !linkedAdmission) return reply(503, { error: "linked-identity-unavailable" });
    const replay = configuredIdentityReplay(identitySessionNamespace(origin), env, fetcher, clock);
    if (!replay) return request.method === "GET" ? reply(200, siteSeaSessionStatus(false)) : reply(503, { error: "identity-unavailable" });
    const secret = getIdentitySecret({ ...env, NODE_ENV: "production" });
    if (request.method === "GET") {
      const token = readSeaSessionCookie(request);
      if (!token) return reply(200, siteSeaSessionStatus(true));
      const claims = await createIdentityTokenVerifier({ origin, secret, clock }).claims(token, "s3rch-identity-session-v1", 300).catch(() => null);
      if (!claims) return reply(200, siteSeaSessionStatus(true));
      const resolved = await resolveCurrentSeaSession({ ...claims, expiresAt: claims.expiresAt * 1000 }, clock, lookup, waitForAuthorityRetry);
      if (!resolved.ok) return resolved.reason === "unavailable"
        ? reply(503, { error: "identity-unavailable" }) : reply(200, siteSeaSessionStatus(true));
      return reply(200, siteSeaSessionStatus(true, resolved.session));
    }
    const sessions = createIdentitySessions({
      origin, secret, clock, consume: replay.consume, claimReplay: replay.claim,
      challengeDomain: replay.challengeDomain, linkedAdmission, principalAuthority: lookup,
      waitForAuthorityRetry,
    });
    const handlers = createSeaSessionHandlers({ origin, sessions });
    return handlers[action as "challenge" | "exchange" | "linked-challenge" | "linked-exchange" | "logout"](request);
  } catch { return reply(503, { error: "identity-unavailable" }); }
}
