import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import { requestHost, requestIsSecure } from "@/lib/request-origin";
import { completeWalletSignIn, isSyntheticMediaWallet } from "@/lib/identity/age";
import { SESSION_TTL_SECONDS } from "@/lib/identity/config";
import {
  nonceCookieName,
  sessionCookieName,
} from "@/lib/identity/cookies";
import {
  identitySecretOrThrow,
  readNonceFromRequest,
  secretFailureResponse,
  setIdentityCookie,
} from "@/lib/identity/http";
import { readNonceToken } from "@/lib/identity/nonce";
import { linkLoginPaths, ownerForWallet } from "@/lib/identity/link";
import { signSessionToken } from "@/lib/identity/session";
import { readBackupFromRequest } from "@/lib/identity/oauth";
import { verifySiweLogin } from "@/lib/identity/siwe";
import { issueSquadWalletSession, readSquadSignupBinding, squadWalletCookie,
  squadWalletSeconds } from "@/lib/identity/test-squad-wallet-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type VerifyBody = {
  message?: unknown;
  signature?: unknown;
  ageConfirmed?: unknown;
};

async function verifyWallet(request: Request, fixture?: NonNullable<ReturnType<typeof readSquadSignupBinding>>) {
  let secret: string;
  try {
    secret = identitySecretOrThrow();
  } catch (error) {
    return (
      secretFailureResponse(error) ??
      Response.json({ error: "Identity session is not configured." }, { status: 500 })
    );
  }

  let body: VerifyBody;
  try {
    body = (await request.json()) as VerifyBody;
  } catch {
    return Response.json({ error: "Expected JSON." }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message : "";
  const signature = typeof body.signature === "string" ? body.signature : "";
  if (!message || !signature) {
    return Response.json({ error: "Send message and signature." }, { status: 400 });
  }

  const nonceToken = await readNonceFromRequest(request);
  if (!nonceToken) {
    return Response.json({ error: "Missing nonce cookie." }, { status: 400 });
  }

  let expectedNonce: string;
  try {
    expectedNonce = (await readNonceToken(nonceToken, secret)).nonce;
  } catch {
    return Response.json({ error: "Nonce cookie is invalid or expired." }, { status: 400 });
  }

  const host = requestHost(request);
  const secure = requestIsSecure(request);
  const result = await verifySiweLogin({
    message,
    signature,
    expectedNonce,
    requestHost: host,
  });

  if (!result.ok) {
    const status = result.error.includes("signature") ? 401 : 400;
    return Response.json({ error: result.error }, { status });
  }

  if (fixture) {
    if (body.ageConfirmed !== true) return Response.json({ error: "age-confirmation-required" }, { status: 403 });
    const token = await issueSquadWalletSession(request, fixture, result.address, result.chainId, secret);
    if (!token) return Response.json({ error: "invalid-fixture" }, { status: 403 });
    await setIdentityCookie(squadWalletCookie, token, true, squadWalletSeconds);
    await setIdentityCookie(nonceCookieName(true), "", true, 0);
    return Response.json({
      address: result.address, chainId: result.chainId, linked: false, owner: result.address, fixtureSignup: true,
    }, { headers: { "Cache-Control": "private, no-store" } });
  }

  let backup: Awaited<ReturnType<typeof readBackupFromRequest>> = null;
  try {
    backup = await readBackupFromRequest(request);
  } catch {
    backup = null;
  }

  const synthetic = isSyntheticMediaWallet({ address: result.address, chainId: result.chainId, host, secure });
  if (synthetic && (backup || ownerForWallet(result.address) !== result.address)) {
    return Response.json({ error: "Synthetic fixture identity unavailable." }, { status: 403 });
  }
  const prepared = synthetic
    ? { ok: true as const, owner: result.address, token: await signSessionToken(result, secret) }
    : await completeWalletSignIn({
        address: result.address,
        chainId: result.chainId,
        ageConfirmed: body.ageConfirmed === true,
        secret,
        oauthSub: backup?.sub ?? null,
      });
  if (!prepared.ok) {
    return Response.json({ error: prepared.error }, { status: prepared.status });
  }

  let linked = false;
  try {
    if (backup) {
      const bound = linkLoginPaths({
        wallet: result.address,
        sub: backup.sub,
        idp: backup.idp,
      });
      linked = !("denied" in bound);
    }
  } catch {
    linked = false;
  }

  await setIdentityCookie(
    sessionCookieName(secure),
    prepared.token,
    secure,
    SESSION_TTL_SECONDS,
  );
  await setIdentityCookie(nonceCookieName(secure), "", secure, 0);

  return Response.json({
    address: result.address,
    chainId: result.chainId,
    linked,
    owner: prepared.owner,
  });
}

export const POST = withConfiguredTerminalHandler((request: Request) => verifyWallet(request));

export async function PUT(request: Request) {
  const fixture = readSquadSignupBinding(request);
  if (!fixture) return Response.json({ error: "invalid-fixture" }, { status: 403 });
  return verifyWallet(request, fixture);
}
