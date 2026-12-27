import { authoritySecond } from "./authority-second";
import { OAUTH_CLIENT_ID as clientId, pkceRedirect } from "./pkce-redirect";
import { base64url, createRemoteJWKSet, jwtVerify } from "jose";
import { parseIdentitySessionPayload, type IdentitySession } from "./session-client";

const pendingKey = "s3rch.pkce";
let active: { session: IdentitySession; token: string } | undefined;
let completing: Promise<IdentitySession | null> | undefined;
let generation = 0;
let enrollmentFailure = "";
export function enrollmentMessage() { return enrollmentFailure; }

function issuer() {
  const value = new URL(process.env.NEXT_PUBLIC_OIDC_ISSUER ?? "");
  if (value.protocol !== "https:" || value.username || value.password || value.search || value.hash) {
    throw Error("Invalid identity issuer");
  }
  return value.href.replace(/\/$/, "");
}

function random() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function startLogin() {
  const verifier = random();
  const state = random();
  const nonce = random();
  const returnUrl = new URL(location.href);
  const redirect = pkceRedirect(returnUrl);
  const challenge = base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const url = new URL(issuer() + "/protocol/openid-connect/auth");
  url.search = new URLSearchParams({
    client_id: clientId, response_type: "code", scope: "openid", redirect_uri: redirect,
    code_challenge_method: "S256", code_challenge: challenge, state, nonce,
  }).toString();
  if (location.href !== returnUrl.href) throw Error("Sign-in page changed");
  for (const key of ["code", "state", "session_state", "iss", "error", "error_description"]) {
    returnUrl.searchParams.delete(key);
  }
  sessionStorage.setItem(pendingKey, JSON.stringify({
    state, verifier, nonce, redirect, returnUrl: returnUrl.href, created: Date.now(),
  }));
  location.assign(url);
}

async function completeLogin(code: string, state: string | null) {
  const attempt = ++generation;
  active = undefined;
  const raw = sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const redirect = pkceRedirect(location);
  history.replaceState(null, "", redirect);
  if (!raw || !state || !code) throw Error("Missing sign-in transaction");
  const pending = JSON.parse(raw);
  if (pending.state !== state || pending.redirect !== redirect ||
      !Number.isFinite(pending.created) || Math.abs(Date.now() - pending.created) > 300000) {
    throw Error("Invalid sign-in transaction");
  }
  const base = issuer() + "/protocol/openid-connect";
  const destination = new URL(pending.returnUrl ?? pending.redirect);
  if (destination.origin !== location.origin || destination.pathname !== location.pathname ||
      destination.username || destination.password) throw Error("Invalid login destination");
  const response = await fetch(base + "/token", {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      client_id: clientId, grant_type: "authorization_code", code, redirect_uri: redirect,
      code_verifier: pending.verifier,
    }),
  });
  if (!response.ok) throw Error("Sign-in denied");
  const result = await response.json();
  const { payload } = await jwtVerify(result.id_token, createRemoteJWKSet(new URL(base + "/certs")), {
    algorithms: ["RS256"], issuer: issuer(), audience: clientId,
    requiredClaims: ["sub", "exp", "iat", "nonce"], maxTokenAge: "5m",
  });
  if (typeof pending.nonce !== "string" || payload.nonce !== pending.nonce ||
      (payload.azp !== undefined && payload.azp !== clientId) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId) ||
      typeof result.access_token !== "string" || !result.access_token ||
      !Number.isSafeInteger(result.expires_in) || result.expires_in <= 0 || result.token_type?.toLowerCase() !== "bearer") {
    throw Error("Invalid login response");
  }
  const expiresAt = Math.min(payload.exp! * 1000, Date.now() + result.expires_in * 1000);
  enrollmentFailure = "";
  let session = parseIdentitySessionPayload({ ...payload, expiresAt });
  if (session && payload.sub) {
    const { restoreKey } = await import("./browser-enrollment");
    const { rememberUnlockedMeshPair } = await import("./unlocked-mesh");
    const held = await restoreKey(issuer(), payload.sub, session.currentKey);
    if (held && attempt === generation && expiresAt > Date.now()) rememberUnlockedMeshPair(held.account, held.pair);
  }
  if (!session && payload.principal === undefined && payload.currentKey === undefined) {
    const { enroll } = await import("./browser-enrollment");
    const { rememberUnlockedMeshPair } = await import("./unlocked-mesh");
    const current = () => attempt === generation && expiresAt > Date.now();
    try {
      const { pair, account } = await enroll(result.access_token, current, issuer(), payload.sub!);
      if (!current()) throw Error("Login ended");
      session = parseIdentitySessionPayload({ principal: pair.pub, currentKey: pair.pub, expiresAt });
      if (session) rememberUnlockedMeshPair(account, pair);
    } catch (error) {
      if (current()) enrollmentFailure = error instanceof Error && error.message === "Original device required"
        ? "Signed in. Use the device that holds your signing key."
        : "Signed in. Could not verify your browser key. Please sign in again.";
      throw error;
    }
  }
  if (!session || attempt !== generation) throw Error("No active SEA principal");
  if (process.env.NEXT_PUBLIC_SQUAD_STATEMENTS_URL && payload.principal === undefined &&
      typeof result.refresh_token === "string" && result.refresh_token) {
    // Registration changes the issuer projection after the original code exchange.
    // Never persist a refresh token or extend the lifetime of the local session.
    try {
      await authoritySecond();
      if (attempt !== generation || expiresAt <= Date.now()) throw Error("Login ended");
      const refreshed = await fetch(base + "/token", {
        method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({ client_id: clientId, grant_type: "refresh_token",
          refresh_token: result.refresh_token }),
      });
      if (refreshed.ok) {
        const { access_token } = await refreshed.json();
        const { payload: claims } = await jwtVerify(access_token, createRemoteJWKSet(new URL(base + "/certs")), {
          algorithms: ["RS256"], issuer: issuer(), audience: clientId, requiredClaims: ["sub", "exp", "iat"],
        });
        if (claims.sub === payload.sub && claims.azp === clientId && claims.typ === "Bearer" &&
            claims.principal === session.principal && claims.currentKey === session.currentKey) {
          result.access_token = access_token;
        }
      }
    } catch {
      // Enrollment remains usable. Edge will deny statements without verified claims.
    }
    if (attempt !== generation || expiresAt <= Date.now()) throw Error("Login ended");
  }
  history.replaceState(null, "", destination.href);
  active = { session, token: result.access_token };
  return session;
}

export function currentSession() {
  if (active && active.session.expiresAt <= Date.now()) active = undefined;
  return active?.session ?? null;
}

export function readLogin() {
  if (completing) return completing;
  const params = new URLSearchParams(location.search);
  if (!params.has("code") && !params.has("error")) return Promise.resolve(currentSession());
  completing = completeLogin(params.get("code") ?? "", params.get("state")).finally(() => { completing = undefined; });
  return completing;
}

function clearLogin() {
  enrollmentFailure = "";
  generation++;
  active = undefined;
  try { sessionStorage.removeItem(pendingKey); } catch { /* No pending storage. */ }
}

const logoutKey = "s3rch-logout";
if (typeof window !== "undefined") {
  window.addEventListener?.("storage", event => {
    if (event.key !== logoutKey || !event.newValue) return;
    clearLogin();
    window.dispatchEvent(new Event(logoutKey));
  });
}

export function signOut() {
  clearLogin();
  try { localStorage.setItem(logoutKey, crypto.randomUUID()); } catch { /* Local sign-out still completes. */ }
}

export function accessToken() {
  if (!currentSession() || !active) throw Error("Sign in required");
  return active.token;
}

export function mediaSession() {
  const session = currentSession();
  if (!session) return null;
  return { enabled: true, principal: session.principal, currentKey: session.currentKey,
    expiresAt: Math.min(session.expiresAt, Date.now() + 300000) };
}

export function serviceRequest(base: string | undefined, operation: string, init: RequestInit = {}) {
  if (!base) throw Error("Service unavailable");
  const endpoint = new URL(base);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search ||
      endpoint.hash || endpoint.origin === location.origin || !/^[a-z0-9-]+$/i.test(operation)) {
    throw Error("Invalid service endpoint");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/$/, "") + "/" + operation;
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + accessToken());
  return fetch(endpoint, { ...init, headers, credentials: "omit", mode: "cors", cache: "no-store", redirect: "error" });
}

export function deviceRequest(operation: string, init: RequestInit) {
  return serviceRequest(process.env.NEXT_PUBLIC_DEVICE_URL, operation, init);
}
