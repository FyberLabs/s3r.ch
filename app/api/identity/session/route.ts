import { withConfiguredTerminalHandler } from "@/lib/identity/terminal-configured-route";
import {
  identitySecretOrThrow,
  readSessionFromRequest,
  secretFailureResponse,
} from "@/lib/identity/http";
import { readSeaRequestSession } from "@/lib/identity/sea-request-session";
import { readSessionToken } from "@/lib/identity/session";
import { identitySessionFields } from "@/lib/identity/identity-session-response";
import { resolveSessionPrincipalFromAuthority } from "@/lib/identity/resolve-session-principal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `address` is the wallet that signed. `owner` is the stable Sociacl principal.
 * `currentKey` is the unlocked SEA signing key (may differ after owner rotation).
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
    const at = Math.floor(Date.now() / 1000);
    const principal = await resolveSessionPrincipalFromAuthority(sea.key, at);
    return Response.json(identitySessionFields({
      owner: principal ?? sea.key,
      currentKey: sea.key,
      address: credential?.address ?? "",
      chainId: credential?.chainId ?? 1,
      expiresAt: sea.expiresAt,
    }));
  }
  if (!token) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const session = await readSessionToken(token, secret);
    // A credential-only session may render login controls, never an owner.
    const owner = "";
    return Response.json(identitySessionFields({
      address: session.address,
      chainId: session.chainId,
      expiresAt: session.exp * 1000,
      owner,
      currentKey: "",
    }));
  } catch {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
}

export const GET = withConfiguredTerminalHandler(nativeGET);
