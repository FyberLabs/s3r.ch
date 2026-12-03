import { aclStatementConfig } from "../acl-statement-source-server";
import { createAclGraphTransport, StatementSourceConflict } from "../acl-graph-source-server";
import { matchesBrowserOrigin, matchesRequestOrigin } from "../request-origin";
import { readBoundedIdentityJson } from "./bounded-json";
import { readCookie, sessionCookieName } from "./cookies";
import { getIdentitySecret } from "./secret";
import { readSessionToken } from "./session";
import { TEST_SIGNUP_ORIGIN } from "./test-sea-signup";

const origin = new URL(TEST_SIGNUP_ORIGIN);
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff" };
const reply = (status: number, value: object) => Response.json(value, { status, headers });

export async function siteTestSeaSignup(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
) {
  if (!matchesRequestOrigin(request, origin)) return reply(404, { error: "not-found" });
  const write = request.method === "POST";
  if (!write && request.method !== "GET") return reply(405, { error: "method" });
  if (write && (!matchesBrowserOrigin(request, origin) ||
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")) {
    return reply(403, { error: "origin-or-type" });
  }

  const cookie = readCookie(request.headers.get("cookie"), [sessionCookieName(true)]);
  if (!cookie) return reply(401, { error: "wallet-session-required" });
  try {
    const secret = getIdentitySecret({ ...env, NODE_ENV: "production" });
    const session = await readSessionToken(cookie, secret).catch(() => null);
    if (!session) return reply(401, { error: "wallet-session-required" });

    const config = aclStatementConfig(env, fetcher);
    if (!config) return reply(503, { error: "signup-unavailable" });
    const wallet = session.address.toLowerCase();
    if (!write) return reply(200, { tenant: config.tenant, scope: config.scope, wallet });

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    const body = request.body && await readBoundedIdentityJson(new Response(request.body), 4096, signal).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).sort((left, right) => left.localeCompare(right)).join() !== "expiresAt,genesis,nonce,principal,signature") {
      return reply(400, { error: "invalid-signup" });
    }
    // Account, destination and service credential come only from verified
    // server state. ACL independently verifies the bound possession proof.
    const call = createAclGraphTransport(config, "statements", fetcher);
    const result = await call("test-signup", { ...body, wallet }, signal);
    if (!result || Object.keys(result).join() !== "created" || typeof result.created !== "boolean") {
      return reply(503, { error: "signup-unavailable" });
    }
    return reply(200, { created: result.created });
  } catch (error) {
    return error instanceof StatementSourceConflict ? reply(409, { error: "signup-conflict" })
      : reply(503, { error: "signup-unavailable" });
  }
}
