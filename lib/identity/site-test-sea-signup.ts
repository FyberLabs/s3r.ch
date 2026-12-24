import { aclStatementConfig } from "../acl-statement-source-server";
import { createAclGraphTransport, StatementSourceConflict } from "../acl-graph-source-server";
import { matchesBrowserOrigin, matchesRequestOrigin } from "../request-origin";
import { readBoundedIdentityJson } from "./bounded-json";
import { readCookie, sessionCookieName } from "./cookies";
import { getIdentitySecret } from "./secret";
import { readSessionToken } from "./session";
import { TEST_SIGNUP_ORIGIN } from "./test-sea-signup";
import { terminalSignupHeaders, terminalWorkBinding } from "./terminal-run";
import { readSquadSignupBinding, readSquadWalletSession, squadWalletCookie } from "./test-squad-wallet-session";
import { waitForAuthorityRetry } from "./current-sea-session";

function validSignupResult(result: unknown): result is { created: boolean } {
  return !!result && Object.keys(result).join() === "created" && typeof (result as { created: unknown }).created === "boolean";
}

type SignupTransport = NonNullable<ReturnType<typeof signupTransport>>;

async function submitTestSignup(call: SignupTransport, payload: object, signal: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await call("test-signup", payload, signal);
      if (validSignupResult(result)) return result;
    } catch (error) {
      if (error instanceof StatementSourceConflict) throw error;
    }
    if (attempt === 0 && !signal.aborted) await waitForAuthorityRetry();
  }
  throw Error("Trusted statement source unavailable");
}

const origin = new URL(TEST_SIGNUP_ORIGIN);
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff" };
const reply = (status: number, value: object) => Response.json(value, { status, headers });

function signupTransport(
  env: Record<string, string | undefined>, fetcher: typeof fetch, observeStatus?: (status: number) => void,
) {
  const config = aclStatementConfig(env, fetcher);
  if (!config) return null;
  return createAclGraphTransport(config, "statements", async (url, init) => {
    const forwarded = new Headers(init?.headers);
    for (const [name, value] of Object.entries(await terminalSignupHeaders(String(url)))) forwarded.set(name, value);
    const response = await fetcher(url, { ...init, headers: forwarded });
    observeStatus?.(response.status);
    return response;
  });
}

export async function isFreshDeviceRunActor(principal: string, env: Record<string, string | undefined>, fetcher: typeof fetch) {
  const run = terminalWorkBinding();
  if (!run?.run.endsWith("-s3rch-device-transfer")) return false;
  const transport = signupTransport(env, fetcher);
  if (!transport) return false;
  try {
    const value = await transport("test-signup-actor", { principal });
    return value && Object.keys(value).join() === "admitted" && value.admitted === true;
  } catch {
    return false;
  }
}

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
  const fixture = readSquadSignupBinding(request);
  if (fixture === null) return reply(403, { error: "invalid-fixture" });
  const signup = fixture ? { fixture } : {};

  const cookie = readCookie(request.headers.get("cookie"), [fixture ? squadWalletCookie : sessionCookieName(true)]);
  if (!cookie) return reply(401, { error: "wallet-session-required" });
  let authenticatedFixture = false;
  let upstreamStatus: number | undefined;
  const unavailable = () => {
    const failure = reply(503, { error: "signup-unavailable" });
    if (authenticatedFixture && write) {
      failure.headers.set("X-S3RCH-Signup-Upstream", upstreamStatus === undefined ? "no-response" : String(upstreamStatus));
    }
    return failure;
  };
  try {
    const secret = getIdentitySecret({ ...env, NODE_ENV: "production" });
    const wallet = fixture ? await readSquadWalletSession(cookie, fixture, secret).catch(() => null) :
      await readSessionToken(cookie, secret).then(session => session.address.toLowerCase()).catch(() => null);
    if (!wallet) return reply(401, { error: "wallet-session-required" });

    authenticatedFixture = !!fixture;
    const config = aclStatementConfig(env, fetcher);
    if (!config) return unavailable();
    if (!write) return reply(200, { tenant: config.tenant, scope: config.scope, wallet, ...signup });

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]);
    const body = request.body && await readBoundedIdentityJson(new Response(request.body), 4096, signal).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).sort((left, right) => left.localeCompare(right)).join() !== "expiresAt,genesis,nonce,principal,signature") {
      return reply(400, { error: "invalid-signup" });
    }
    // Account, destination and service credential come only from verified
    // server state. ACL independently verifies the bound possession proof.
    const call = signupTransport(env, fetcher, status => { upstreamStatus = status; });
    if (!call) return unavailable();
    const result = await submitTestSignup(call, { ...body, wallet, ...signup }, signal);
    return reply(200, { created: result.created });
  } catch (error) {
    return error instanceof StatementSourceConflict ? reply(409, { error: "signup-conflict" })
      : unavailable();
  }
}
