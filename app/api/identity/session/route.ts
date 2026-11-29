import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import {
  identitySecretOrThrow,
  readSessionFromRequest,
  secretFailureResponse,
} from "@/lib/identity/http";
import { readSeaRequestSession } from "@/lib/identity/sea-request-session";
import { readSessionToken } from "@/lib/identity/session";
import { statementSourceEvaluationAt } from "@/lib/acl-statement-source-server";
import { seaIdentitySessionPayload, walletIdentitySessionPayload } from "@/lib/identity/identity-session-get";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `principal` is the stable Sociacl account. `currentKey` is the unlocked signing key.
 */
async function nativeGET(request: Request) {
  let secret: string;
  try {
    secret = identitySecretOrThrow();
  } catch (error) {
    return (
      secretFailureResponse(error) ??
      Response.json({ error: "Identity session is not configured." }, { status: 500 })
    );
  }

  const sea = await readSeaRequestSession(request);
  const token = await readSessionFromRequest(request);
  if (sea) {
    const credential = token ? await readSessionToken(token, secret).catch(() => null) : null;
    const at = statementSourceEvaluationAt();
    const payload = await seaIdentitySessionPayload({
      seaKey: sea.key,
      expiresAt: sea.expiresAt,
      address: credential?.address ?? "",
      chainId: credential?.chainId ?? 1,
      at,
    });
    return Response.json(payload.body, { status: payload.status });
  }
  if (!token) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const session = await readSessionToken(token, secret);
    return Response.json(walletIdentitySessionPayload({
      address: session.address,
      chainId: session.chainId,
      expiresAtMs: session.exp * 1000,
    }));
  } catch {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
}

export const GET = withConfiguredTerminalHandler(nativeGET);