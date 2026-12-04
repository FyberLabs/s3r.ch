import { createHash, randomBytes } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { parseEip55 } from "sociacl-ids";
import type { Scope } from "sea-device-link";
import { readBoundedIdentityJson } from "./bounded-json";
import { cookieOptions, readCookie, serializeCookie } from "./cookies";
import { exact, publicBinding, publicIdentity, sameScope } from "./device-public";
import { getIdentitySecret } from "./secret";
import { terminalAclHeaders, terminalWalletJournalActive } from "./terminal-run";

const cookieName = "__Host-s3rch-device-wallet";
const kind = "s3rch-device-wallet-v1";
const ttl = 120;
const randomToken = () => randomBytes(32).toString("base64url");
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const principalPattern = /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/;
const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reply = (status: number, value: unknown) => Response.json(value, { status, headers: privateHeaders });

export function deviceWalletConfiguration(origin: string, env: Readonly<Record<string, string | undefined>>) {
  const journal = terminalWalletJournalActive();
  if (journal && (origin !== "https://test.s3r.ch" || env.S3RCH_STATEMENT_SOURCE_ORIGIN !== "https://api.test.hyperme.sh")) return null;
  const raw = journal ? JSON.stringify({
    acl: `${env.S3RCH_STATEMENT_SOURCE_ORIGIN}/api/v1/acl/sociacl/device-transfer/`,
    scope: { sourceOrigin: origin, destinationOrigin: origin, application: "s3r.ch",
      tenant: env.S3RCH_STATEMENT_SOURCE_TENANT_ID, audience: "s3rch-device-transfer" },
  }) : env.S3RCH_DEVICE_WALLET_CONFIG;
  const apiKey = journal ? env.S3RCH_SERVICE_CREDENTIAL : env.S3RCH_DEVICE_WALLET_ACL_KEY;
  if (!raw || raw.length > 8192 || !apiKey || !/^[\x21-\x7e]{1,4096}$/.test(apiKey)) return null;
  const value: unknown = JSON.parse(raw);
  if (!exact(value, "acl scope") || typeof value.acl !== "string") return null;
  const acl = new URL(value.acl);
  if (acl.protocol !== "https:" || acl.username || acl.password || acl.search || acl.hash ||
      acl.href !== value.acl || !acl.pathname.endsWith("/api/v1/acl/sociacl/device-transfer/")) return null;
  const scope: Scope = value.scope;
  if (!sameScope(scope, scope) || scope.sourceOrigin !== origin || scope.destinationOrigin !== origin ||
      scope.application !== "s3r.ch" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(scope.tenant) ||
      !Object.values(scope).every(field => /^[\x21-\x7e]{1,512}$/.test(field))) return null;
  return { scope, acl: acl.href, apiKey, digest: createHash("sha256").update(raw).update("\0").update(apiKey).digest("hex") };
}

function challengeFields(value: unknown) {
  const base = "principal role session transcript wallet";
  return (exact(value, base) || (exact(value, base + " chainId") && [8453, 84532].includes(value.chainId))) &&
    typeof value.principal === "string" && principalPattern.test(value.principal) &&
    typeof value.session === "string" && tokenPattern.test(value.session) && (value.role === "sender" || value.role === "receiver") &&
    typeof value.transcript === "string" && (value.role === "sender" ? value.transcript === "" : tokenPattern.test(value.transcript)) &&
    typeof value.wallet === "string" && parseEip55(value.wallet).ok ? value : null;
}

function isChallenge(value: unknown) {
  const fields = "expiresAt issuedAt nonce role session transcript wallet";
  return exact(value, fields) || (exact(value, fields + " chainId") && [8453, 84532].includes(value.chainId));
}

export async function deviceWalletAuthority(
  request: Request, action: string, origin: string, env: Readonly<Record<string, string | undefined>>, fetcher: typeof fetch,
) {
  try {
    const config = deviceWalletConfiguration(origin, env);
    if (!config) return reply(503, { error: "unavailable" });
    if (request.method === "GET" && action === "wallet-config") return reply(200, { scope: config.scope, wallet: true });
    if (request.method !== "POST" || request.headers.get("origin") !== origin ||
        request.headers.get("content-type")?.split(";")[0] !== "application/json" || request.headers.has("content-encoding")) {
      return reply(403, { error: "unavailable" });
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    const body = await readBoundedIdentityJson(new Response(request.body, { headers: { "Content-Type": "application/json" } }),
      action === "wallet-challenge" ? 6144 : 40000, signal);
    const key = createHash("sha256").update(kind + "\0" + getIdentitySecret({ ...env, NODE_ENV: "production" })).digest();
    const now = Math.floor(Date.now() / 1000);
    if (action === "wallet-challenge") {
      const input = challengeFields(body);
      if (!input) return reply(400, { error: "unavailable" });
      const { principal, role, session, transcript, wallet, chainId } = input;
      const challenge = { role, session, transcript, wallet, chainId, nonce: randomToken(), issuedAt: now, expiresAt: now + ttl };
      const sealed = await new EncryptJWT({ principal, challenge, config: config.digest })
        .setProtectedHeader({ alg: "dir", enc: "A256GCM", typ: kind })
        .setIssuer(origin).setAudience(origin).setIssuedAt(now).setExpirationTime(now + ttl).encrypt(key);
      const response = reply(200, { challenge });
      response.headers.append("Set-Cookie", serializeCookie(cookieName, sealed, cookieOptions(true, ttl)));
      return response;
    }
    const peer = action === "wallet-peer";
    if (!peer && action !== "wallet-state" && action !== "wallet-current") return reply(404, { error: "unavailable" });
    if (!exact(body, peer ? "nonce proof request" : "nonce request signature") || typeof body.nonce !== "string") {
      return reply(400, { error: "unavailable" });
    }
    const token = readCookie(request.headers.get("cookie"), [cookieName]);
    if (!token || token.length > 3800) return reply(401, { error: "unavailable" });
    const { payload } = await jwtDecrypt(token, key, {
      issuer: origin, audience: origin, typ: kind, requiredClaims: ["iat", "exp"],
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    });
    const challenge = payload.challenge;
    if (payload.config !== config.digest || !isChallenge(challenge) ||
        challenge.nonce !== body.nonce || typeof payload.principal !== "string") return reply(401, { error: "unavailable" });
    const value = body.request;
    if (action === "wallet-state") {
      if (!exact(value, "identity scope") || !sameScope(config.scope, value.scope) ||
          !publicIdentity(value.identity) || value.identity.principal !== payload.principal) return reply(403, { error: "unavailable" });
    } else {
      if (!(exact(value, "binding") || exact(value, "binding expectedRevision")) ||
          !publicBinding(value.binding, config.scope) || value.binding.identity.principal !== payload.principal ||
          value.binding.session !== challenge.session || (challenge.role === "receiver" && value.binding.transcript !== challenge.transcript) ||
          ("expectedRevision" in value &&
            (typeof value.expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(value.expectedRevision)))) return reply(403, { error: "unavailable" });
    }
    let proof: unknown = { challenge, signature: body.signature };
    if (peer) {
      proof = body.proof;
      if (challenge.role !== "sender" || !exact(value, "binding") || !exact(proof, "challenge signature") ||
          !isChallenge(proof.challenge) || proof.challenge.role !== "receiver" ||
          proof.challenge.session !== challenge.session || proof.challenge.transcript !== value.binding.transcript) {
        return reply(403, { error: "unavailable" });
      }
    }
    if (!exact(proof, "challenge signature") || typeof proof.signature !== "string" || !/^0x(?:[0-9a-fA-F]{2}){1,16384}$/.test(proof.signature)) {
      return reply(400, { error: "unavailable" });
    }
    const target = config.acl + (peer ? "wallet-current" : action);
    const response = await fetcher(target, {
      method: "POST", headers: { ...await terminalAclHeaders(target), "X-Api-Key": config.apiKey, "X-Tenant-ID": config.scope.tenant, "Content-Type": "application/json" },
      body: JSON.stringify({ request: value, walletProof: proof }),
      credentials: "omit", cache: "no-store", redirect: "error", signal,
    });
    if (!response.ok || response.redirected || response.headers.get("content-type")?.split(";")[0] !== "application/json") {
      await response.body?.cancel();
      return reply([400, 401, 403, 409, 429].includes(response.status) ? response.status : 503, { error: "unavailable" });
    }
    if (peer) {
      await response.body?.cancel();
      return reply(200, { verified: true });
    }
    return reply(200, await readBoundedIdentityJson(response, 4 * 1024 * 1024, signal));
  } catch {
    return reply(503, { error: "unavailable" });
  }
}
