import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import {
  identitySecretOrThrow,
  readSessionFromRequest,
  secretFailureResponse,
} from "@/lib/identity/http";
import { readSeaRequestSessionResult } from "@/lib/identity/sea-request-session";
import { readSessionToken } from "@/lib/identity/session";
import { walletIdentitySessionPayload } from "@/lib/identity/identity-session-get";
import { identitySessionWire } from "@/lib/identity/identity-session-response";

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

  const result = await readSeaRequestSessionResult(request);
  if (!result.ok && result.reason === "unavailable") return Response.json({ error: "identity-unavailable" }, { status: 503 });
  const sea = result.ok ? result.session : null;
  const token = await readSessionFromRequest(request);
  if (sea) {
    const credential = token ? await readSessionToken(token, secret).catch(() => null) : null;
    return Response.json(identitySessionWire({
      ...sea,
      address: credential?.address ?? "",
      chainId: credential?.chainId ?? 1,
    }));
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